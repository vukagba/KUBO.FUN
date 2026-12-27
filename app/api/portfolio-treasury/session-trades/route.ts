import { NextRequest, NextResponse } from "next/server";
import { Account, RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import {
  decryptSessionPrivateKey,
  type EncryptedSessionKey,
} from "@/lib/portfolio-treasury/session-key-crypto";

const STARKNET_MAINNET = "SN_MAIN";
const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const ADDRESS_LIMIT = 1n << 251n;
const FELT_LIMIT = 1n << 251n;
const U128_MAX = (1n << 128n) - 1n;
const MAX_ROUTE_FELTS = 2_048;
const MAX_DEADLINE_SECONDS = 5 * 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeAddress(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n || parsed >= ADDRESS_LIMIT) return null;
    return "0x" + parsed.toString(16);
  } catch {
    return null;
  }
}

function normalizeFelt(value: unknown): string | null {
  if (typeof value !== "string" || !/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed < 0n || parsed >= FELT_LIMIT) return null;
    return "0x" + parsed.toString(16);
  } catch {
    return null;
  }
}

function parseU128(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  try {
    const parsed = BigInt(value);
    return parsed > 0n && parsed <= U128_MAX ? parsed : null;
  } catch {
    return null;
  }
}

function parseNonNegativeRaw(value: unknown): bigint | null {
  if (value === undefined || value === null) return 0n;
  if (typeof value !== "string" || !/^\d{1,78}$/.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}

function parseRequestId(value: unknown): string | null {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    return null;
  }
  return value;
}

async function readTokenPolicy(
  provider: RpcProvider,
  accountAddress: string,
  tokenAddress: string,
): Promise<{ allowed: boolean; maxPerTrade: bigint; dailyLimit: bigint }> {
  const result = await provider.callContract({
    contractAddress: accountAddress,
    entrypoint: "get_token_policy",
    calldata: [tokenAddress],
  });
  return {
    allowed: BigInt(result[0] ?? "0") !== 0n,
    maxPerTrade: BigInt(result[1] ?? "0"),
    dailyLimit: BigInt(result[2] ?? "0"),
  };
}

export async function POST(request: NextRequest) {
  const suppliedWorkerSecret = request.headers.get("x-kubofun-auto-trade-secret");
  let internalWorkerRequest = false;
  if (suppliedWorkerSecret) {
    try {
      const workerAuthClient = createSupabaseAdminClient();
      const { data: workerAuthorized, error: workerAuthError } = await workerAuthClient
        .rpc("verify_auto_trade_worker_secret", { p_secret: suppliedWorkerSecret });
      internalWorkerRequest = !workerAuthError && workerAuthorized === true;
    } catch {
      internalWorkerRequest = false;
    }
  }
  if (!internalWorkerRequest && !isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  let executionId: string | null = null;
  let submissionStarted = false;
  let submittedTransactionHash: string | null = null;
  let admin: ReturnType<typeof createSupabaseAdminClient> | null = null;

  try {
    const body = await request.json();
    const requestId = parseRequestId(body?.requestId);
    const autoTradeRunId = typeof body?.autoTradeRunId === "string" && UUID_PATTERN.test(body.autoTradeRunId)
      ? body.autoTradeRunId
      : null;
    const ownerAddress = normalizeAddress(body?.ownerAddress);
    const accountAddress = normalizeAddress(body?.accountAddress);
    const inputToken = normalizeAddress(body?.inputToken);
    const outputToken = normalizeAddress(body?.outputToken);
    const grossInput = parseU128(body?.grossInput);
    const minOutput = parseU128(body?.minOutput);
    const minStrkReserve = parseNonNegativeRaw(body?.minStrkReserveRaw);
    const deadline = Number(body?.deadline);
    const routeCalldata = Array.isArray(body?.routeCalldata)
      ? body.routeCalldata.map((item: unknown) => normalizeFelt(item))
      : null;

    if (
      !requestId || !ownerAddress || !accountAddress || !inputToken || !outputToken ||
      !grossInput || !minOutput || minStrkReserve === null || inputToken === outputToken ||
      !Number.isSafeInteger(deadline) || deadline <= 0 ||
      !routeCalldata || routeCalldata.length < 1 ||
      routeCalldata.length > MAX_ROUTE_FELTS || routeCalldata.some((item: string | null) => item === null) ||
      (internalWorkerRequest && (!autoTradeRunId ||
        typeof body?.sessionKeyId !== "string" || !UUID_PATTERN.test(body.sessionKeyId)))
    ) {
      return NextResponse.json({ error: "The trade request contains invalid fields." }, { status: 400 });
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (deadline < nowSeconds || deadline > nowSeconds + MAX_DEADLINE_SECONDS) {
      return NextResponse.json({ error: "The quote deadline has expired or is too far in the future." }, { status: 400 });
    }

    const fee = grossInput * 50n / 10_000n;
    if (fee <= 0n || fee >= grossInput) {
      return NextResponse.json({ error: "The trade amount is too small for the 0.5% service fee." }, { status: 400 });
    }

    let userId: string | null = null;
    if (internalWorkerRequest) {
      userId = typeof body?.userId === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.userId)
        ? body.userId
        : null;
      if (!userId) {
        return NextResponse.json({ error: "The internal trade request is missing its user binding." }, { status: 400 });
      }
    } else {
      const supabase = await createServerSupabaseClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) {
        return NextResponse.json({ error: "Sign in before submitting a session trade." }, { status: 401 });
      }
      userId = user.id;
    }

    if (!userId) {
      return NextResponse.json({ error: "A verified user account is required." }, { status: 401 });
    }

    admin = createSupabaseAdminClient();
    const { data: identity, error: identityError } = await admin
      .from("wallet_auth_identities")
      .select("address_normalized")
      .eq("user_id", userId)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("address_normalized", ownerAddress)
      .maybeSingle();

    if (identityError) throw identityError;
    if (!identity) {
      return NextResponse.json({ error: "This owner wallet is not linked to your signed-in KuboFun account." }, { status: 403 });
    }

    const sessionQuery = admin
      .from("portfolio_session_keys")
      .select("id, user_id, owner_address, account_address, session_public_key, encrypted_private_key, status, expires_at")
      .eq("user_id", userId)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("account_address", accountAddress)
      .eq("status", "active")
      .gt("expires_at", new Date().toISOString());
    const { data: session, error: sessionError } = internalWorkerRequest
      ? await sessionQuery.eq("id", body.sessionKeyId).maybeSingle()
      : await sessionQuery.maybeSingle();

    if (sessionError) throw sessionError;
    if (!session || normalizeAddress(session.owner_address) !== ownerAddress) {
      return NextResponse.json({ error: "No active automated session is authorized for this child account." }, { status: 409 });
    }

    if (internalWorkerRequest && autoTradeRunId) {
      const { data: autoRun } = await admin.from("portfolio_auto_trade_runs")
        .select("id, rule_id")
        .eq("id", autoTradeRunId)
        .eq("request_id", requestId)
        .eq("status", "processing")
        .maybeSingle();
      if (!autoRun) {
        return NextResponse.json({ status: "not_submitted", error: "This scheduled sale is no longer pending. No trade was sent." }, { status: 409 });
      }
      const { data: autoRule } = await admin.from("portfolio_auto_trade_rules")
        .select("id")
        .eq("id", autoRun.rule_id)
        .eq("user_id", userId)
        .eq("session_key_id", session.id)
        .eq("account_address", accountAddress)
        .eq("status", "active")
        .maybeSingle();
      if (!autoRule) {
        return NextResponse.json({ status: "not_submitted", error: "The automatic sell rule was paused or cancelled. No trade was sent." }, { status: 409 });
      }
    }

    const expectedClassHash = normalizeFelt(process.env.KUBOFUN_CHILD_ACCOUNT_CLASS_HASH);
    if (!expectedClassHash) {
      return NextResponse.json({ error: "Smart-account verification is not configured yet." }, { status: 503 });
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const actualClassHash = normalizeFelt(await provider.getClassHashAt(accountAddress));
    if (!actualClassHash || actualClassHash !== expectedClassHash) {
      return NextResponse.json({ error: "This address is not a verified KuboFun child smart account." }, { status: 409 });
    }

    const managerAddress = normalizeAddress(process.env.NEXT_PUBLIC_PORTFOLIO_SMART_ACCOUNT_MANAGER_ADDRESS);
    if (!managerAddress) {
      return NextResponse.json({ error: "Smart-account manager is not configured yet." }, { status: 503 });
    }

    const [ownerResult, publicKeyResult, expiryResult, managerResult, walletIdResult, registeredResult] = await Promise.all([
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_owner", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_session_public_key", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_session_expiry", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_manager", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_wallet_id", calldata: [] }),
      provider.callContract({
        contractAddress: managerAddress,
        entrypoint: "is_registered_wallet",
        calldata: [ownerAddress, accountAddress],
      }),
    ]);
    const walletId = Number(BigInt(walletIdResult[0] ?? "0"));

    const onchainExpiry = BigInt(expiryResult[0] ?? "0");
    const expectedExpiry = BigInt(Math.floor(new Date(session.expires_at).getTime() / 1000));
    if (
      normalizeAddress(ownerResult[0]) !== ownerAddress ||
      normalizeFelt(publicKeyResult[0]) !== normalizeFelt(session.session_public_key) ||
      normalizeAddress(managerResult[0]) !== managerAddress ||
      !Number.isSafeInteger(walletId) || walletId < 1 ||
      BigInt(registeredResult[0] ?? "0") === 0n ||
      onchainExpiry <= BigInt(nowSeconds) ||
      (onchainExpiry > expectedExpiry ? onchainExpiry - expectedExpiry : expectedExpiry - onchainExpiry) > 60n
    ) {
      return NextResponse.json({ error: "The on-chain owner or session no longer matches the active server record." }, { status: 409 });
    }

    const [inputPolicy, outputPolicy] = await Promise.all([
      readTokenPolicy(provider, accountAddress, inputToken),
      readTokenPolicy(provider, accountAddress, outputToken),
    ]);
    if (
      !inputPolicy.allowed || !outputPolicy.allowed ||
      inputPolicy.maxPerTrade <= 0n ||
      inputPolicy.dailyLimit < inputPolicy.maxPerTrade ||
      grossInput > inputPolicy.maxPerTrade
    ) {
      return NextResponse.json({ error: "The trade exceeds the owner's token permissions or per-trade limit." }, { status: 403 });
    }

    // Insert an idempotency record before decrypting or signing. Repeated request IDs
    // never create a second on-chain trade.
    const { data: execution, error: insertError } = await admin
      .from("portfolio_trade_executions")
      .insert({
        user_id: userId,
        request_id: requestId,
        chain_id: STARKNET_MAINNET,
        account_address: accountAddress,
        input_token: inputToken,
        output_token: outputToken,
        gross_input: grossInput.toString(),
        min_output: minOutput.toString(),
        deadline,
        status: "processing",
      })
      .select("id, status, transaction_hash")
      .single();

    if (insertError || !execution) {
      const { data: existing } = await admin
        .from("portfolio_trade_executions")
        .select("status, transaction_hash")
        .eq("user_id", userId)
        .eq("request_id", requestId)
        .maybeSingle();

      if (existing) {
        return NextResponse.json({
          status: existing.status,
          transactionHash: existing.transaction_hash,
          duplicate: true,
        }, { status: 200 });
      }
      throw insertError || new Error("Trade request could not be recorded.");
    }
    executionId = execution.id;

    const privateKey = decryptSessionPrivateKey(
      session.encrypted_private_key as EncryptedSessionKey,
      {
        userId,
        accountAddress,
        chainId: STARKNET_MAINNET,
        publicKey: session.session_public_key,
      },
    );

    const account = new Account({ provider, address: accountAddress, signer: privateKey });
    const calldata = [
      inputToken,
      outputToken,
      grossInput.toString(),
      minOutput.toString(),
      String(deadline),
      ...(routeCalldata as string[]),
    ];
    // Estimate the actual STRK-denominated invoke fee before broadcasting.
    // The configured reserve remains untouched above the estimated transaction cost.
    const [feeEstimate, strkBalanceResult] = await Promise.all([
      account.estimateInvokeFee({
        contractAddress: accountAddress,
        entrypoint: "execute_trade",
        calldata,
      }),
      provider.callContract({
        contractAddress: KUBO_CHAIN_CONFIG.mainnet.strk,
        entrypoint: "balance_of",
        calldata: [accountAddress],
      }),
    ]);
    const strkBalance = BigInt(strkBalanceResult[0] ?? "0") +
      (BigInt(strkBalanceResult[1] ?? "0") << 128n);
    const estimatedGas = BigInt(feeEstimate.overall_fee);
    const tradeInputStrk = inputToken.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase()
      ? grossInput
      : 0n;
    const requiredStrk = tradeInputStrk + minStrkReserve! + estimatedGas;
    if (strkBalance < requiredStrk) {
      await admin.from("portfolio_trade_executions")
        .update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", executionId);
      return NextResponse.json({
        error: "This child wallet needs more STRK to cover the estimated transaction fee and keep its configured reserve.",
        status: "waiting",
        requiredStrkRaw: requiredStrk.toString(),
        availableStrkRaw: strkBalance.toString(),
      }, { status: 409 });
    }

    if (internalWorkerRequest && autoTradeRunId) {
      const { data: autoRun } = await admin.from("portfolio_auto_trade_runs")
        .select("id, rule_id")
        .eq("id", autoTradeRunId)
        .eq("request_id", requestId)
        .eq("status", "processing")
        .maybeSingle();
      if (!autoRun) {
        await admin.from("portfolio_trade_executions")
          .update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("id", executionId);
        return NextResponse.json({ status: "not_submitted", error: "This scheduled sale is no longer pending. No trade was sent." }, { status: 409 });
      }
      const { data: autoRule } = await admin.from("portfolio_auto_trade_rules")
        .select("id")
        .eq("id", autoRun.rule_id)
        .eq("user_id", userId)
        .eq("session_key_id", session.id)
        .eq("account_address", accountAddress)
        .eq("status", "active")
        .maybeSingle();
      if (!autoRule) {
        await admin.from("portfolio_trade_executions")
          .update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("id", executionId);
        return NextResponse.json({ status: "not_submitted", error: "The automatic sell rule was paused or cancelled. No trade was sent." }, { status: 409 });
      }
    }

    submissionStarted = true;
    const submitted = await account.execute({
      contractAddress: accountAddress,
      entrypoint: "execute_trade",
      calldata,
    });
    submittedTransactionHash = submitted.transaction_hash;

    const { error: submittedRecordError } = await admin
      .from("portfolio_trade_executions")
      .update({
        status: "submitted",
        transaction_hash: submittedTransactionHash,
        updated_at: new Date().toISOString(),
      })
      .eq("id", executionId)
      .eq("user_id", userId);
    if (submittedRecordError) throw submittedRecordError;

    const receipt = await provider.waitForTransaction(submittedTransactionHash) as {
      execution_status?: string;
      revert_reason?: string;
    };

    if (receipt.execution_status !== "SUCCEEDED") {
      await admin
        .from("portfolio_trade_executions")
        .update({ status: "reverted", updated_at: new Date().toISOString() })
        .eq("id", executionId)
        .eq("user_id", userId);
      return NextResponse.json({
        error: "The trade transaction was submitted but reverted on Starknet.",
        transactionHash: submitted.transaction_hash,
      }, { status: 409 });
    }

    await admin
      .from("portfolio_trade_executions")
      .update({ status: "confirmed", updated_at: new Date().toISOString() })
      .eq("id", executionId)
      .eq("user_id", userId);

    return NextResponse.json({
      status: "confirmed",
      transactionHash: submitted.transaction_hash,
      accountAddress,
    });
  } catch (error) {
    if (admin && executionId) {
      const recoveryStatus = submittedTransactionHash
        ? {
            status: "submitted",
            transaction_hash: submittedTransactionHash,
            updated_at: new Date().toISOString(),
          }
        : {
            // Once broadcast starts, an RPC timeout can hide a successful submission.
            // Keep the idempotency row locked instead of inviting a duplicate trade.
            status: submissionStarted ? "processing" : "failed",
            updated_at: new Date().toISOString(),
          };
      await admin
        .from("portfolio_trade_executions")
        .update(recoveryStatus)
        .eq("id", executionId);
    }
    console.error("Portfolio session trade failed.");
    return NextResponse.json({
      error: "The restricted trade could not be submitted. Check the session, token permissions, quote, and spending limits.",
    }, { status: 503 });
  }
}
