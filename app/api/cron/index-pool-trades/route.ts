import { timingSafeEqual } from "node:crypto";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { runKuboTradeIndexer } from "@/lib/kubo/trade-indexer";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";

export const maxDuration = 60;

const CATCH_UP_BUDGET_MS = 48_000;
const MAX_CATCH_UP_BATCHES = 24;

function normalizeAddress(value: string): string {
  return `0x${BigInt(value).toString(16)}`;
}

function authorized(request: Request): boolean {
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

function credentials() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    throw new Error("Supabase server credentials are unavailable.");
  }

  return { url, key };
}

async function patchState(
  url: URL,
  key: string,
  values: Record<string, unknown>,
): Promise<Response> {
  return fetch(url, {
    method: "PATCH",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(values),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return Response.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  let lockUrl: URL | null = null;
  let key = "";
  let factory = "";
  let owner = "";

  try {
    const factoryValue =
      process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ||
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ||
      "";

    if (!factoryValue) {
      throw new Error("KuboFun factory address is not configured.");
    }

    const env = credentials();
    key = env.key;
    factory = normalizeAddress(factoryValue);
    owner = `kubofun-indexer-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    lockUrl = new URL("/rest/v1/kubo_indexer_state", env.url);
    lockUrl.searchParams.set("factory_address", `eq.${factory}`);
    lockUrl.searchParams.set(
      "or",
      `(lease_expires_at.is.null,lease_expires_at.lt.${new Date().toISOString()})`,
    );

    const leaseUntil = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const lockResponse = await patchState(lockUrl, key, {
      lease_owner: owner,
      lease_expires_at: leaseUntil,
      updated_at: new Date().toISOString(),
    });

    if (!lockResponse.ok) {
      const detail = await lockResponse.text().catch(() => "");
      throw new Error(
        `Could not acquire the trade indexer lease (${lockResponse.status})${detail ? `: ${detail.slice(0, 250)}` : ""}`,
      );
    }

    const lockedRows = await lockResponse.json();
    if (!Array.isArray(lockedRows) || lockedRows.length === 0) {
      return Response.json({
        success: true,
        status: "skipped",
        reason: "Another trade indexer run currently holds the lease.",
      });
    }

    // Keep the high-volume historical event indexer off the app's primary
    // RPC provider. This is independently configurable without changing
    // wallet, quote, or other KuboFun traffic.
    const indexerRpcUrl =
      process.env.KUBO_INDEXER_RPC_URL ||
      "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

    const provider = new RpcProvider({
      nodeUrl: indexerRpcUrl,
      baseFetch: rpcFetch,
    });

    // Keep each RPC scan bounded at 1,000 blocks, but process consecutive
    // windows in the same scheduled invocation while there is time remaining.
    // This catches up historical gaps without weakening event pagination limits.
    const startedAt = Date.now();
    const batches: Array<Record<string, any>> = [];

    while (
      batches.length < MAX_CATCH_UP_BATCHES &&
      (batches.length === 0 || Date.now() - startedAt < CATCH_UP_BUDGET_MS)
    ) {
      const result = await runKuboTradeIndexer(provider, factory);
      const batch = result as Record<string, any>;
      batches.push(batch);

      if (batch.status !== "saved" || Number(batch.scanned ?? 0) <= 0) {
        break;
      }
    }

    const savedBatches = batches.filter(
      (batch) => batch.status === "saved",
    );
    const firstSaved = savedBatches[0];
    const lastBatch = batches[batches.length - 1];
    const totals = savedBatches.reduce(
      (sum, batch) => ({
        scanned: sum.scanned + Number(batch.scanned ?? 0),
        indexed: sum.indexed + Number(batch.indexed ?? 0),
        rpcEventsReturned:
          sum.rpcEventsReturned + Number(batch.diagnostics?.rpcEventsReturned ?? 0),
        swappedEventsMatched:
          sum.swappedEventsMatched + Number(batch.diagnostics?.swappedEventsMatched ?? 0),
        poolFeeEventsMatched:
          sum.poolFeeEventsMatched + Number(batch.diagnostics?.poolFeeEventsMatched ?? 0),
        launchPairEventsMatched:
          sum.launchPairEventsMatched + Number(batch.diagnostics?.launchPairEventsMatched ?? 0),
        extensionEventsMatched:
          sum.extensionEventsMatched + Number(batch.diagnostics?.extensionEventsMatched ?? 0),
        validSwapEvents:
          sum.validSwapEvents + Number(batch.diagnostics?.validSwapEvents ?? 0),
        malformedEvents:
          sum.malformedEvents + Number(batch.diagnostics?.malformedEvents ?? 0),
      }),
      {
        scanned: 0,
        indexed: 0,
        rpcEventsReturned: 0,
        swappedEventsMatched: 0,
        poolFeeEventsMatched: 0,
        launchPairEventsMatched: 0,
        extensionEventsMatched: 0,
        validSwapEvents: 0,
        malformedEvents: 0,
      },
    );

    const summary = {
      runs: batches.length,
      scanned: totals.scanned,
      indexed: totals.indexed,
      fromBlock: firstSaved?.fromBlock ?? null,
      toBlock: lastBatch?.toBlock ?? lastBatch?.lastScannedBlock ?? null,
      chainTip: lastBatch?.chainTip ?? null,
      backlogBlocks: lastBatch?.backlogBlocks ?? null,
      diagnostics: totals,
      stoppedBecause:
        batches.length >= MAX_CATCH_UP_BATCHES
          ? "batch_limit"
          : Date.now() - startedAt >= CATCH_UP_BUDGET_MS
            ? "time_budget"
            : lastBatch?.status ?? "completed",
    };

    console.info("KuboFun trade indexer catch-up completed", summary);

    return Response.json({
      success: true,
      status: "completed",
      result: summary,
      batches,
    });
  } catch (error) {
    console.error(
      "Kubofun scheduled trade indexing failed:",
      error instanceof Error ? error.message : "Unknown indexer error",
    );

    // Persist a failure marker so a silent scheduler/RPC failure is visible
    // in the indexer state even when runtime log retention is limited.
    if (lockUrl && key && owner) {
      const failureUrl = new URL(lockUrl.toString());
      failureUrl.searchParams.delete("or");
      failureUrl.searchParams.set("lease_owner", `eq.${owner}`);
      await patchState(failureUrl, key, {
        last_error: "Trade indexer execution failed; inspect sanitized function logs.",
        updated_at: new Date().toISOString(),
      }).catch(() => null);
    }

    return Response.json(
      {
        success: false,
        error: error instanceof Error
          ? error.message
          : "Scheduled trade indexing failed.",
      },
      { status: 500 },
    );
  } finally {
    if (lockUrl && key && factory && owner) {
      const releaseUrl = new URL(lockUrl.toString());
      releaseUrl.searchParams.delete("or");
      releaseUrl.searchParams.set("lease_owner", `eq.${owner}`);

      try {
        const releaseResponse = await patchState(releaseUrl, key, {
          lease_owner: null,
          lease_expires_at: null,
          updated_at: new Date().toISOString(),
        });

        if (!releaseResponse.ok) {
          console.error(
            "Kubofun trade indexer lease release failed:",
            releaseResponse.status,
          );
        }
      } catch (error) {
        console.error(
          "Kubofun trade indexer lease release failed:",
          error instanceof Error ? error.message : error,
        );
      }
    }
  }
}
