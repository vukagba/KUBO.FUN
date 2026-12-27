import { connection, NextRequest } from "next/server";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import {
  calculateUsdTradeValues,
  getQuoteUsdPrice,
  getStrkUsdPriceHistory,
  getStrkUsdSpotPrice,
} from "@/lib/kubo/quote-usd";

type TradeRow = {
  quote_asset: string;
  transaction_hash: string;
  event_timestamp: string;
  quote_amount: string | number | null;
  volume_usd: string | number | null;
  quote_usd_price: string | number | null;
  trader_address: string | null;
  side: string | null;
};

type ChartBucket = {
  key: string;
  label: string;
  quoteVolumes: Record<string, number>;
};

const PAGE_SIZE = 1000;
const MAX_ROWS = 200_000;
const STRK_ADDRESS = KUBO_CHAIN_CONFIG.mainnet.strk;

export const maxDuration = 60;

const traderCache = new Map<string, { value: string | null; expiresAt: number }>();

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function resolveTraderAddresses(
  rows: TradeRow[],
): Promise<Map<string, string | null>> {
  const hashes = [...new Set(
    rows
      .filter((row) => !row.trader_address && row.transaction_hash)
      .map((row) => row.transaction_hash),
  )];
  const resolved = new Map<string, string | null>();
  const missing: string[] = [];
  const now = Date.now();

  for (const transactionHash of hashes) {
    const cached = traderCache.get(transactionHash);
    if (cached && cached.expiresAt > now) {
      resolved.set(transactionHash, cached.value);
    } else {
      if (missing.length < 100) missing.push(transactionHash);
    }
  }

  if (missing.length === 0) return resolved;

  const provider = new RpcProvider({
    nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
    baseFetch: rpcFetch,
  });
  let cursor = 0;

  const worker = async () => {
    while (cursor < missing.length) {
      const index = cursor++;
      const transactionHash = missing[index];
      let trader: string | null = null;

      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const transaction = await provider.getTransaction(
            transactionHash,
          ) as { sender_address?: string };
          trader = transaction.sender_address
            ? normalizeAddress(transaction.sender_address)
            : null;
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const rateLimited = /-32007|-32011|too many requests|request too fast|cu limit exceeded/i.test(message);
          if (!rateLimited || attempt === 3) break;
          await wait(300 * (2 ** attempt));
        }
      }

      resolved.set(transactionHash, trader);
      traderCache.set(transactionHash, {
        value: trader,
        expiresAt: Date.now() + (trader ? 60 * 60 * 1000 : 60 * 1000),
      });
    }
  };

  await Promise.all([worker(), worker()]);

  if (traderCache.size > 2000) {
    for (const [key, value] of traderCache) {
      if (value.expiresAt <= Date.now()) traderCache.delete(key);
    }
  }

  return resolved;
}

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeAddress(value: string): string {
  try {
    return `0x${BigInt(value).toString(16)}`;
  } catch {
    return value.toLowerCase();
  }
}

function getBucket(timestamp: number, period: string): string {
  const date = new Date(timestamp);

  if (period === "24h") {
    date.setUTCMinutes(0, 0, 0);
    return date.toISOString();
  }

  date.setUTCHours(0, 0, 0, 0);
  return date.toISOString();
}

function getLabel(key: string, period: string): string {
  const date = new Date(key);

  if (period === "24h") {
    return date.toLocaleTimeString("en-US", {
      hour: "numeric",
      hour12: true,
      timeZone: "UTC",
    });
  }

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function createBuckets(
  period: string,
  rows: TradeRow[],
  now: number,
): ChartBucket[] {
  const keys: string[] = [];

  if (period === "24h") {
    const currentHour = Math.floor(now / 3_600_000) * 3_600_000;
    for (let i = 24; i >= 0; i--) {
      keys.push(new Date(currentHour - i * 3_600_000).toISOString());
    }
  } else if (period === "all") {
    if (rows.length === 0) return [];
    const first = new Date(Date.parse(rows[0].event_timestamp)).setUTCHours(0, 0, 0, 0);
    const last = new Date(now).setUTCHours(0, 0, 0, 0);
    for (let day = Math.max(first, last - 399 * 86_400_000); day <= last; day += 86_400_000) {
      keys.push(new Date(day).toISOString());
    }
  } else {
    const today = new Date(now);
    today.setUTCHours(0, 0, 0, 0);
    const days = period === "7d" ? 7 : 30;

    for (let i = days - 1; i >= 0; i--) {
      keys.push(
        new Date(today.getTime() - i * 86_400_000).toISOString(),
      );
    }
  }

  const buckets = new Map<string, ChartBucket>();

  for (const key of keys) {
    buckets.set(key, { key, label: getLabel(key, period), quoteVolumes: {} });
  }

  for (const row of rows) {
    const timestamp = Date.parse(row.event_timestamp);
    const amount = numeric(row.quote_amount);

    if (!Number.isFinite(timestamp) || amount === null) continue;

    const key = getBucket(timestamp, period);
    const bucket = buckets.get(key);
    if (!bucket) continue;

    bucket.quoteVolumes[row.quote_asset] =
      (bucket.quoteVolumes[row.quote_asset] ?? 0) + amount;
  }

  return [...buckets.values()];
}

export async function GET(request: NextRequest) {
  await connection();

  const period = request.nextUrl.searchParams.get("period") ?? "24h";
  if (!["24h", "7d", "30d", "all"].includes(period)) {
    return Response.json({ success: false, error: "Invalid period." }, { status: 400 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return Response.json(
      { success: false, error: "Supabase server credentials are unavailable." },
      { status: 503 },
    );
  }

  try {
    const now = Date.now();
    const url = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);

    url.searchParams.set(
      "select",
      "quote_asset,transaction_hash,event_timestamp,quote_amount,volume_usd,quote_usd_price,trader_address,side",
    );
    url.searchParams.set("order", "event_timestamp.asc");

    if (period !== "all") {
      const duration =
        period === "24h" ? 24 * 60 * 60 * 1000 :
        period === "7d" ? 7 * 24 * 60 * 60 * 1000 :
        30 * 24 * 60 * 60 * 1000;

      url.searchParams.set(
        "event_timestamp",
        `gte.${new Date(now - duration).toISOString()}`,
      );
    }

    const rows: TradeRow[] = [];
    let offset = 0;
    let expectedTotal: number | null = null;

    while (offset < MAX_ROWS) {
      const response = await fetch(url.toString(), {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          Prefer: "count=exact",
          Range: `${offset}-${offset + PAGE_SIZE - 1}`,
          "Range-Unit": "items",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(
          `Trade history request failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        );
      }

      const page = (await response.json()) as TradeRow[];
      if (!Array.isArray(page)) throw new Error("Trade history returned an invalid response.");

      const contentRange = response.headers.get("content-range");
      const totalText = contentRange?.split("/")[1];

      if (totalText && totalText !== "*") {
        const parsedTotal = Number(totalText);
        if (Number.isFinite(parsedTotal)) expectedTotal = parsedTotal;
      }

      rows.push(...page);
      offset += page.length;

      if (page.length < PAGE_SIZE) break;
      if (expectedTotal !== null && offset >= expectedTotal) break;
    }

    if (expectedTotal !== null && expectedTotal > MAX_ROWS) {
      throw new Error("Trade history exceeds the safe analytics limit. No partial totals were displayed.");
    }

    if (rows.length >= MAX_ROWS && expectedTotal === null) {
      throw new Error("Trade history reached the safe analytics limit. No partial totals were displayed.");
    }

    const quoteVolumes: Record<string, number> = {};
    const knownTraders = new Set<string>();
    let usdVolume = 0;
    let usdVolumeCoverage = 0;
    let buyCount = 0;
    let sellCount = 0;
    let quoteAmountCoverage = 0;

    const transactionTraders = await resolveTraderAddresses(rows);
    // Historical STRK pricing is only needed for trades missing both a
    // stored USD value and a stored quote-asset price. Avoid an upstream
    // CoinGecko request when the indexed rows are already fully valued.
    const strkRowsNeedingPrice = rows.filter(
      (row) =>
        normalizeAddress(row.quote_asset) === normalizeAddress(STRK_ADDRESS) &&
        numeric(row.volume_usd) === null &&
        numeric(row.quote_usd_price) === null,
    );
    const strkTimestamps = strkRowsNeedingPrice
      .map((row) => Date.parse(row.event_timestamp))
      .filter((timestamp) => Number.isFinite(timestamp) && timestamp > 0);
    const strkPrices = strkTimestamps.length > 0
      ? await getStrkUsdPriceHistory(
          strkTimestamps.reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY),
          strkTimestamps.reduce((max, value) => Math.max(max, value), 0),
        )
      : [];
    const metricsNow = Date.now();
    const recentSpotNeeded = strkRowsNeedingPrice.some((row) => {
      const timestamp = Date.parse(row.event_timestamp);
      return (
        timestamp >= metricsNow - 15 * 60 * 1000 &&
        getQuoteUsdPrice(row.quote_asset, timestamp, strkPrices) === null
      );
    });
    const recentStrkSpotPrice = recentSpotNeeded
      ? await getStrkUsdSpotPrice()
      : null;

    let traderAddressCoverage = 0;
    const usdByBucket = new Map<string, number>();

    for (const row of rows) {
      const amount = numeric(row.quote_amount);
      if (amount !== null) {
        quoteVolumes[row.quote_asset] =
          (quoteVolumes[row.quote_asset] ?? 0) + amount;
        quoteAmountCoverage++;
      }

      const storedUsd = numeric(row.volume_usd);
      const storedQuoteUsdPrice = numeric(row.quote_usd_price);
      const tradeTimestamp = Date.parse(row.event_timestamp);
      const quoteUsdPrice = storedUsd !== null
        ? storedQuoteUsdPrice
        : storedQuoteUsdPrice ?? getQuoteUsdPrice(
            row.quote_asset,
            tradeTimestamp,
            strkPrices,
          ) ?? (
            normalizeAddress(row.quote_asset) === normalizeAddress(STRK_ADDRESS) &&
            tradeTimestamp >= metricsNow - 15 * 60 * 1000
              ? recentStrkSpotPrice?.price ?? null
              : null
          );
      const derivedUsd = storedUsd === null
        ? calculateUsdTradeValues(row.quote_amount, null, quoteUsdPrice).volumeUsd
        : null;
      const usd = storedUsd ?? derivedUsd;
      if (usd !== null) {
        usdVolume += usd;
        usdVolumeCoverage++;
        const timestamp = Date.parse(row.event_timestamp);
        if (Number.isFinite(timestamp)) {
          const key = getBucket(timestamp, period);
          usdByBucket.set(key, (usdByBucket.get(key) ?? 0) + usd);
        }
      }

      const trader = row.trader_address || transactionTraders.get(row.transaction_hash) || null;
      if (trader) {
        knownTraders.add(normalizeAddress(trader));
        traderAddressCoverage++;
      }

      if (row.side?.toUpperCase() === "BUY") buyCount++;
      if (row.side?.toUpperCase() === "SELL") sellCount++;
    }

    const quoteSymbols: Record<string, string> = {
      [normalizeAddress(STRK_ADDRESS)]: "STRK",
    };

    // Read quote symbols from the existing launch index when available.
    try {
      const launchUrl = new URL("/rest/v1/kubo_factory_launches", supabaseUrl);
      launchUrl.searchParams.set("select", "quote_asset,quote_symbol");
      launchUrl.searchParams.set("limit", "10000");

      const launchResponse = await fetch(launchUrl.toString(), {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });

      if (launchResponse.ok) {
        const launchRows = await launchResponse.json();
        if (Array.isArray(launchRows)) {
          for (const launch of launchRows) {
            if (launch.quote_asset && launch.quote_symbol) {
              quoteSymbols[normalizeAddress(String(launch.quote_asset))] =
                String(launch.quote_symbol);
            }
          }
        }
      }
    } catch {
      // The quote asset address remains available if symbol lookup is unavailable.
    }

    const chart = createBuckets(period, rows, now).map((bucket) => ({
      ...bucket,
      usdVolume: usdByBucket.get(bucket.key) ?? 0,
      quoteVolumes: Object.fromEntries(
        Object.entries(bucket.quoteVolumes).map(([asset, value]) => [
          quoteSymbols[normalizeAddress(asset)] ?? asset,
          value,
        ]),
      ),
    }));

    const displayedQuoteVolumes = Object.fromEntries(
      Object.entries(quoteVolumes).map(([asset, value]) => [
        quoteSymbols[normalizeAddress(asset)] ?? asset,
        value,
      ]),
    );

    let indexerLastSuccessAt: string | null = null;
    let indexerLastScannedBlock: number | null = null;
    let indexerLastErrorPresent = false;
    try {
      const stateUrl = new URL("/rest/v1/kubo_indexer_state", supabaseUrl);
      stateUrl.searchParams.set("select", "last_success_at,last_scanned_block,last_error,updated_at");
      stateUrl.searchParams.set("order", "updated_at.desc");
      stateUrl.searchParams.set("limit", "1");
      const stateResponse = await fetch(stateUrl.toString(), {
        headers: {
          apikey: supabaseKey,
          Authorization: "Bearer " + supabaseKey,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
      if (stateResponse.ok) {
        const stateRows = await stateResponse.json();
        const state = Array.isArray(stateRows) ? stateRows[0] : null;
        indexerLastSuccessAt = state?.last_success_at ?? null;
        indexerLastScannedBlock = state?.last_scanned_block != null &&
          Number.isFinite(Number(state.last_scanned_block))
            ? Number(state.last_scanned_block)
            : null;
        indexerLastErrorPresent = Boolean(state?.last_error);
      }
    } catch {
      // Market statistics remain available if freshness metadata is unavailable.
    }

    const latestTradeAt = rows.reduce((latest, row) => {
      const timestamp = Date.parse(row.event_timestamp);
      return Number.isFinite(timestamp) && timestamp > latest ? timestamp : latest;
    }, 0);
    const lastSuccessMs = indexerLastSuccessAt ? Date.parse(indexerLastSuccessAt) : NaN;
    const indexerStale =
      !Number.isFinite(lastSuccessMs) ||
      Date.now() - lastSuccessMs > 45 * 60 * 1000;

    return Response.json(
      {
        success: true,
        period,
        tradeCount: rows.length,
        uniqueTraders: knownTraders.size,
        traderAddressCoverage,
        // Return the verified subtotal even when a few rows still need
        // historical quote pricing; the coverage flag prevents it being
        // mistaken for a complete total.
        usdVolume: rows.length > 0 ? usdVolume : null,
        usdVolumeComplete: usdVolumeCoverage === rows.length,
        usdVolumeCoverage,
        usdVolumeSource: usdVolumeCoverage === rows.length && rows.length > 0
          ? "Stored trade values, historical STRK/USD market prices, and USDC at $1"
          : "Historical quote USD prices are incomplete",
        quoteAmountCoverage,
        quoteVolumes: displayedQuoteVolumes,
        chart,
        buyCount,
        sellCount,
        dataFreshness: {
          indexerLastSuccessAt,
          indexerLastScannedBlock,
          latestTradeAt: latestTradeAt > 0 ? new Date(latestTradeAt).toISOString() : null,
          indexerStale,
          indexerLastErrorPresent,
        },
        updatedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("KuboFun metrics request failed:", error);
    return Response.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Metrics could not be loaded.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
