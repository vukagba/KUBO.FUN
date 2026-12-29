import { NextRequest, NextResponse } from "next/server";
import { Account, RpcProvider, hash } from "starknet";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";

export const maxDuration = 60;

const FACTORY =
  process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ||
  process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS;

const POSITIONS = KUBO_CHAIN_CONFIG.mainnet.ekuboPositions;
const ADDRESS_BOUND = (1n << 251n) - 256n;

const FIELDS = [
  "position_token0",
  "position_token1",
  "position_fee",
  "position_tick_spacing",
  "position_extension",
  "position_lower_mag",
  "position_lower_sign",
  "position_upper_mag",
  "position_upper_sign",
] as const;

function storageAddress(name: string, id: bigint): string {
  const selector = BigInt(hash.getSelectorFromName(name));
  const address = BigInt(hash.computePedersenHash(selector, id));
  return "0x" + (address % ADDRESS_BOUND).toString(16);
}

function formatUnits(value: bigint, decimals: number): string {
  const divisor = 10n ** BigInt(decimals);
  const whole = value / divisor;
  const fraction = (value % divisor)
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");

  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") || "";

  if (!secret || !supplied.startsWith("Bearer ")) return false;

  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(supplied);

  return (
    expected.length === actual.length &&
    timingSafeEqual(expected, actual)
  );
}

async function readStorage(
  provider: RpcProvider,
  address: string,
  key: string,
): Promise<bigint> {
  const result = await provider.getStorageAt(address, key);
  return BigInt(typeof result === "string" ? result : result.value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Collection failed.";
}

async function updateRun(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  positionId: string,
  values: Record<string, unknown>,
) {
  const { error } = await supabase
    .from("kubo_fee_collection_runs")
    .update({
      ...values,
      updated_at: new Date().toISOString(),
    })
    .eq("position_id", positionId);

  if (error) {
    throw new Error("Could not update the collection run record.");
  }
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  try {
    if (!FACTORY) {
      throw new Error("Factory address is not configured.");
    }

    // Scheduled checks are read-only by default. On-chain collection requires
    // both the legacy collector flag and a separate explicit auto-submit flag.
    const enabled =
      process.env.KUBO_FEE_COLLECTOR_ENABLED === "true" &&
      process.env.KUBO_FEE_COLLECTOR_AUTO_SUBMIT_ENABLED === "true";

    const provider = new RpcProvider({
      nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
      baseFetch: rpcFetch,
    });

    const supabase = createSupabaseAdminClient();

    const { data: launches, error } = await supabase
      .from("kubo_factory_launches")
      .select("token_address,token_symbol,position_id,quote_asset")
      .not("position_id", "is", null)
      .order("block_number", { ascending: true })
      .limit(1000);

    if (error) {
      throw new Error("Could not load launch positions.");
    }

    let account: Account | null = null;

    if (enabled) {
      const address = process.env.KUBO_FEE_COLLECTOR_ACCOUNT_ADDRESS;
      const privateKey = process.env.KUBO_FEE_COLLECTOR_PRIVATE_KEY;

      if (!address || !privateKey) {
        throw new Error("Collector wallet is not configured.");
      }

      account = new Account({
        provider,
        address,
        signer: privateKey,
      });
    }

    const custodyValue = await readStorage(
      provider,
      FACTORY,
      hash.getSelectorFromName("position_custody"),
    );

    const custody = "0x" + custodyValue.toString(16);
    const results: Record<string, unknown>[] = [];

    for (const launch of launches || []) {
      const id = BigInt(launch.position_id);
      const positionId = id.toString();
      const values: Record<string, bigint> = {};

      for (const field of FIELDS) {
        values[field] = await readStorage(
          provider,
          custody,
          storageAddress(field, id),
        );
      }

      const info = await provider.callContract({
        contractAddress: POSITIONS,
        entrypoint: "get_token_info",
        calldata: [
          id,
          values.position_token0,
          values.position_token1,
          values.position_fee,
          values.position_tick_spacing,
          values.position_extension,
          values.position_lower_mag,
          values.position_lower_sign,
          values.position_upper_mag,
          values.position_upper_sign,
        ].map(String),
      });

      const fees0 = BigInt(info[7]);
      const fees1 = BigInt(info[8]);

      if (fees0 === 0n && fees1 === 0n) continue;

      const quoteAsset = String(launch.quote_asset || "").toLowerCase();
      const quoteDecimals =
        quoteAsset === KUBO_CHAIN_CONFIG.mainnet.usdc.toLowerCase()
          ? 6
          : 18;

      const result: Record<string, unknown> = {
        positionId,
        symbol: launch.token_symbol,
        tokenAddress: launch.token_address,
        pendingTokenFees: formatUnits(fees0, 18),
        pendingQuoteFees: formatUnits(fees1, quoteDecimals),
        status: "dry_run",
      };

      if (!enabled || !account) {
        results.push(result);
        continue;
      }

      // Never submit a second transaction while an earlier attempt
      // is unresolved. A prepared row without a hash needs manual review.
      const { data: unresolved, error: unresolvedError } = await supabase
        .from("kubo_fee_collection_history")
        .select("id,tx_hash,status")
        .eq("position_id", positionId)
        .in("status", ["prepared", "submitted"])
        .order("created_at", { ascending: false })
        .limit(1);

      if (unresolvedError) {
        throw new Error("Could not check previous collection attempts.");
      }

      const previous = unresolved?.[0];

      if (previous) {
        const previousHash =
          typeof previous.tx_hash === "string" && previous.tx_hash
            ? previous.tx_hash
            : null;

        if (!previousHash) {
          result.status = "recovery_required";
          result.message =
            "An earlier attempt has no saved transaction hash. Manual review is required; no retry was made.";
          results.push(result);
          continue;
        }

        try {
          const receipt = await provider.getTransactionReceipt(previousHash);
          const executionStatus =
            "execution_status" in receipt
              ? receipt.execution_status
              : undefined;

          if (executionStatus === "SUCCEEDED") {
            const now = new Date().toISOString();

            const { error: historyError } = await supabase
              .from("kubo_fee_collection_history")
              .update({
                status: "confirmed",
                error_message: null,
                updated_at: now,
              })
              .eq("id", previous.id);

            if (historyError) {
              result.status = "recovery_required";
              result.message =
                "Starknet reports success, but the history record could not be updated. No retry was made.";
              results.push(result);
              continue;
            }

            try {
              await updateRun(supabase, positionId, {
                status: "confirmed",
                lease_until: new Date(
                  Date.now() + 15 * 60 * 1000,
                ).toISOString(),
                last_tx_hash: previousHash,
                last_error: null,
              });
            } catch {
              // The confirmed history row still blocks another attempt.
            }

            result.status = "recovered_confirmed";
            result.transactionHash = previousHash;
            results.push(result);
            continue;
          }

          if (executionStatus === "REVERTED") {
            const message = "Starknet confirmed that the earlier transaction reverted.";
            const now = new Date().toISOString();

            const { error: historyError } = await supabase
              .from("kubo_fee_collection_history")
              .update({
                status: "failed",
                error_message: message,
                updated_at: now,
              })
              .eq("id", previous.id);

            if (historyError) {
              result.status = "recovery_required";
              result.message =
                "The transaction reverted, but its history could not be updated. No retry was made.";
              results.push(result);
              continue;
            }

            try {
              await updateRun(supabase, positionId, {
                status: "failed",
                lease_until: now,
                last_tx_hash: previousHash,
                last_error: message,
              });
            } catch {
              // The failed history row is recorded. A later run can retry.
            }

            result.status = "recovered_reverted";
            result.transactionHash = previousHash;
            results.push(result);
            continue;
          }

          result.status = "transaction_pending";
          result.transactionHash = previousHash;
          results.push(result);
          continue;
        } catch {
          // Unknown/not-yet-indexed receipts are not proof of failure.
          // Keep the unresolved record and do not submit another transaction.
          result.status = "transaction_status_unknown";
          result.transactionHash = previousHash;
          results.push(result);
          continue;
        }
      }

      const { data: claimed, error: claimError } = await supabase.rpc(
        "claim_kubo_fee_collection",
        {
          p_position_id: positionId,
          p_lease_seconds: 600,
        },
      );

      if (claimError) {
        throw new Error("Could not acquire the collection lock.");
      }

      if (claimed !== true) {
        result.status = "skipped_locked";
        results.push(result);
        continue;
      }

      let historyId: number | null = null;
      let submissionAttempted = false;
      let transactionConfirmed = false;
      let txHash: string | null = null;

      try {
        const { data: history, error: historyError } = await supabase
          .from("kubo_fee_collection_history")
          .insert({
            position_id: positionId,
            token_address: launch.token_address,
            token_symbol: launch.token_symbol,
            token_fees: fees0.toString(),
            quote_fees: fees1.toString(),
            status: "prepared",
          })
          .select("id")
          .single();

        if (historyError || !history) {
          throw new Error("Could not record the collection attempt.");
        }

        historyId = history.id;

        // From this point, an RPC timeout could still mean the transaction
        // was submitted. Never release the lock automatically.
        submissionAttempted = true;

        const transaction = await account.execute([{
          contractAddress: FACTORY,
          entrypoint: "collect_position_fees",
          calldata: [positionId],
        }]);

        txHash = transaction.transaction_hash;

        const { error: submittedError } = await supabase
          .from("kubo_fee_collection_history")
          .update({
            tx_hash: txHash,
            status: "submitted",
            updated_at: new Date().toISOString(),
          })
          .eq("id", historyId);

        if (submittedError) {
          throw new Error(
            "Transaction submitted, but its history update failed.",
          );
        }

        await updateRun(supabase, positionId, {
          last_tx_hash: txHash,
        });

        const receipt = await provider.waitForTransaction(txHash);
        const executionStatus =
          "execution_status" in receipt
            ? receipt.execution_status
            : undefined;

        if (executionStatus !== "SUCCEEDED") {
          if (executionStatus === "REVERTED") {
            throw new Error("Collection transaction reverted.");
          }

          throw new Error(
            "Transaction confirmation is not yet successful.",
          );
        }

        const now = new Date().toISOString();

        const { error: confirmedError } = await supabase
          .from("kubo_fee_collection_history")
          .update({
            status: "confirmed",
            error_message: null,
            updated_at: now,
          })
          .eq("id", historyId);

        if (confirmedError) {
          throw new Error(
            "Transaction confirmed, but its history update failed.",
          );
        }

        transactionConfirmed = true;

        await updateRun(supabase, positionId, {
          status: "confirmed",
          lease_until: new Date(
            Date.now() + 15 * 60 * 1000,
          ).toISOString(),
          last_tx_hash: txHash,
          last_error: null,
        });

        result.status = "confirmed";
        result.transactionHash = txHash;
      } catch (error) {
        const message = errorMessage(error).slice(0, 1000);
        const now = new Date().toISOString();

        if (transactionConfirmed) {
          // Never downgrade a transaction already confirmed by Starknet.
          try {
            await updateRun(supabase, positionId, {
              status: "confirmed",
              lease_until: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
              last_tx_hash: txHash,
              last_error: message,
            });
          } catch {
            // The confirmed history record remains authoritative.
          }

          result.status = "confirmed";
          result.transactionHash = txHash;
          result.warning = "Transaction confirmed; run-record update needs attention.";
        } else if (submissionAttempted) {
          // Preserve the lock. A thrown execute call may have timed out
          // after submission, so this attempt must be reconciled first.
          if (historyId !== null) {
            const updateValues: Record<string, unknown> = {
              error_message: message,
              updated_at: now,
            };

            if (txHash) {
              updateValues.tx_hash = txHash;
              updateValues.status = "submitted";
            }

            await supabase
              .from("kubo_fee_collection_history")
              .update(updateValues)
              .eq("id", historyId);
          }

          try {
            await updateRun(supabase, positionId, {
              status: "collecting",
              lease_until: new Date(
                Date.now() + 10 * 60 * 1000,
              ).toISOString(),
              ...(txHash ? { last_tx_hash: txHash } : {}),
              last_error: message,
            });
          } catch {
            // The prepared/submitted history row continues to block retries.
          }

          result.status = "recovery_required";
          result.error = message;
          if (txHash) result.transactionHash = txHash;
        } else {
          // Failure happened before account.execute was attempted.
          if (historyId !== null) {
            await supabase
              .from("kubo_fee_collection_history")
              .update({
                status: "failed",
                error_message: message,
                updated_at: now,
              })
              .eq("id", historyId);
          }

          try {
            await updateRun(supabase, positionId, {
              status: "failed",
              lease_until: now,
              last_error: message,
            });
          } catch {
            // The lease will expire if this update also fails.
          }

          result.status = "failed_before_submission";
          result.error = message;
        }
      }

      results.push(result);
    }

    return NextResponse.json({
      success: true,
      mode: enabled ? "automatic_collection" : "read_only",
      positionsChecked: launches?.length || 0,
      positionsWithPendingFees: results.length,
      results,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "[Kubo fee collector]",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      {
        success: false,
        error: "Fee collection check failed. See server logs.",
      },
      { status: 500 },
    );
  }
}
