import { timingSafeEqual } from "node:crypto";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { runKuboTradeIndexer } from "@/lib/kubo/trade-indexer";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";

export const maxDuration = 60;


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

    const provider = new RpcProvider({
      nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
      baseFetch: rpcFetch,
    });

    // One bounded scan per scheduled invocation avoids repeatedly loading
    // the same launch list and enrichment data while chasing a moving chain tip.
    // If a historical backlog exists, the next scheduled run continues from the
    // durable cursor; no blocks or trade events are skipped.
    const batch = await runKuboTradeIndexer(provider, factory) as Record<string, any>;
    const diagnostics = batch.diagnostics ?? {};
    const summary = {
      runs: 1,
      scanned: Number(batch.scanned ?? 0),
      indexed: Number(batch.indexed ?? 0),
      fromBlock: batch.fromBlock ?? null,
      toBlock: batch.toBlock ?? batch.lastScannedBlock ?? null,
      chainTip: batch.chainTip ?? null,
      backlogBlocks: batch.backlogBlocks ?? null,
      diagnostics: {
        scanned: Number(batch.scanned ?? 0),
        indexed: Number(batch.indexed ?? 0),
        rpcEventsReturned: Number(diagnostics.rpcEventsReturned ?? 0),
        swappedEventsMatched: Number(diagnostics.swappedEventsMatched ?? 0),
        poolFeeEventsMatched: Number(diagnostics.poolFeeEventsMatched ?? 0),
        launchPairEventsMatched: Number(diagnostics.launchPairEventsMatched ?? 0),
        extensionEventsMatched: Number(diagnostics.extensionEventsMatched ?? 0),
        validSwapEvents: Number(diagnostics.validSwapEvents ?? 0),
        malformedEvents: Number(diagnostics.malformedEvents ?? 0),
      },
      stoppedBecause: batch.status ?? "completed",
    };

    console.info("KuboFun trade indexer run completed", summary);

    return Response.json({
      success: true,
      status: "completed",
      result: summary,
      batches: [batch],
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
