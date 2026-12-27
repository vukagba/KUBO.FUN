import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

export type UsdPricePoint = {
  timestamp: number;
  price: number;
};

function normalizeAddress(value: string): string {
  try {
    return `0x${BigInt(value).toString(16)}`;
  } catch {
    return value.trim().toLowerCase();
  }
}

/**
 * Fetches historical STRK/USD market prices from CoinGecko.
 * The endpoint returns sampled market prices for the requested time range.
 * The response is cached for five minutes to avoid repeated upstream calls.
 */
export async function getStrkUsdPriceHistory(
  startTimestampMs: number,
  endTimestampMs: number,
): Promise<UsdPricePoint[]> {
  if (
    !Number.isFinite(startTimestampMs) ||
    !Number.isFinite(endTimestampMs) ||
    startTimestampMs <= 0 ||
    endTimestampMs < startTimestampMs
  ) {
    return [];
  }

  const paddingSeconds = 60 * 60;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const from = Math.max(
    1,
    Math.floor(startTimestampMs / 1000) - paddingSeconds,
    nowSeconds - 365 * 24 * 60 * 60,
  );
  const to = Math.min(
    nowSeconds,
    Math.ceil(endTimestampMs / 1000) + paddingSeconds,
  );

  if (to <= from) return [];

  const url = new URL(
    "https://api.coingecko.com/api/v3/coins/starknet/market_chart/range",
  );
  url.searchParams.set("vs_currency", "usd");
  url.searchParams.set("from", String(from));
  url.searchParams.set("to", String(to));

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) {
      console.warn("Historical STRK/USD price lookup returned", response.status);
      return [];
    }

    const body = await response.json();
    const prices = Array.isArray(body?.prices) ? body.prices : [];

    return prices
      .map((point: unknown) => {
        if (!Array.isArray(point) || point.length < 2) return null;
        const timestamp = Number(point[0]);
        const price = Number(point[1]);
        if (
          !Number.isFinite(timestamp) ||
          timestamp <= 0 ||
          !Number.isFinite(price) ||
          price <= 0
        ) {
          return null;
        }
        return { timestamp, price };
      })
      .filter((point: UsdPricePoint | null): point is UsdPricePoint => point !== null)
      .sort((a: UsdPricePoint, b: UsdPricePoint) => a.timestamp - b.timestamp);
  } catch (error) {
    console.warn(
      "Historical STRK/USD price lookup failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return [];
  }
}

/**
 * Interpolates between surrounding historical samples. A sample is not used
 * when it is more than 90 minutes away from the trade timestamp.
 */
export function getPriceAtTimestamp(
  points: UsdPricePoint[],
  timestampMs: number,
): number | null {
  if (!points.length || !Number.isFinite(timestampMs)) return null;

  let low = 0;
  let high = points.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].timestamp === timestampMs) return points[middle].price;
    if (points[middle].timestamp < timestampMs) low = middle + 1;
    else high = middle - 1;
  }

  const before = high >= 0 ? points[high] : null;
  const after = low < points.length ? points[low] : null;
  const maxDistance = 90 * 60 * 1000;

  if (before && after) {
    const gap = after.timestamp - before.timestamp;
    if (
      gap > 0 &&
      timestampMs - before.timestamp <= maxDistance &&
      after.timestamp - timestampMs <= maxDistance
    ) {
      const ratio = (timestampMs - before.timestamp) / gap;
      const interpolated =
        before.price + (after.price - before.price) * ratio;
      return Number.isFinite(interpolated) && interpolated > 0
        ? interpolated
        : null;
    }
  }

  const nearest =
    !before ? after :
    !after ? before :
    timestampMs - before.timestamp <= after.timestamp - timestampMs
      ? before
      : after;

  if (!nearest || Math.abs(nearest.timestamp - timestampMs) > maxDistance) {
    return null;
  }

  return nearest.price;
}

export function getQuoteUsdPrice(
  quoteAsset: string,
  timestampMs: number,
  strkPrices: UsdPricePoint[],
): number | null {
  const quote = normalizeAddress(quoteAsset);
  const network = KUBO_CHAIN_CONFIG.mainnet;

  if (quote === normalizeAddress(network.usdc)) {
    // USDC is treated at its $1 face value for quote-volume accounting.
    return 1;
  }

  if (quote === normalizeAddress(network.strk)) {
    return getPriceAtTimestamp(strkPrices, timestampMs);
  }

  return null;
}

export function calculateUsdTradeValues(
  quoteAmount: string | number | null | undefined,
  tokenAmount: string | number | null | undefined,
  quoteUsdPrice: number | null,
): { volumeUsd: number | null; priceUsd: number | null } {
  const quote = Number(quoteAmount);
  const token = Number(tokenAmount);

  if (
    quoteUsdPrice === null ||
    !Number.isFinite(quoteUsdPrice) ||
    quoteUsdPrice <= 0 ||
    !Number.isFinite(quote) ||
    quote < 0
  ) {
    return { volumeUsd: null, priceUsd: null };
  }

  const volumeUsd = quote * quoteUsdPrice;
  const priceUsd =
    Number.isFinite(token) && token > 0
      ? volumeUsd / token
      : null;

  return {
    volumeUsd: Number.isFinite(volumeUsd) ? volumeUsd : null,
    priceUsd: priceUsd !== null && Number.isFinite(priceUsd) ? priceUsd : null,
  };
}


export type SpotUsdPrice = {
  price: number;
  source: "coingecko" | "dexscreener";
  updatedAt: number;
};

let spotPriceCache: { value: SpotUsdPrice | null; expiresAt: number } | null = null;
let spotPriceInFlight: Promise<SpotUsdPrice | null> | null = null;

/**
 * Independent current STRK/USD sources used when Ekubo's token-price feed
 * is unavailable. The result is short-lived and always carries its source.
 */
export async function getStrkUsdSpotPrice(): Promise<SpotUsdPrice | null> {
  const now = Date.now();
  if (spotPriceCache && spotPriceCache.expiresAt > now) return spotPriceCache.value;
  if (spotPriceInFlight) return spotPriceInFlight;

  const request = (async (): Promise<SpotUsdPrice | null> => {
    const coinGeckoUrl = "https://api.coingecko.com/api/v3/simple/price?ids=starknet&vs_currencies=usd";
    try {
      const response = await fetch(coinGeckoUrl, {
        headers: { Accept: "application/json" },
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(7000),
      });
      if (response.ok) {
        const body = await response.json();
        const price = Number(body?.starknet?.usd);
        if (Number.isFinite(price) && price > 0) {
          return { price, source: "coingecko", updatedAt: Date.now() };
        }
      }
    } catch {
      // Try the independent DEX market feed below.
    }

    const tokenAddress = KUBO_CHAIN_CONFIG.mainnet.strk;
    try {
      const response = await fetch(
        "https://api.dexscreener.com/latest/dex/tokens/" + encodeURIComponent(tokenAddress),
        {
          headers: { Accept: "application/json" },
          next: { revalidate: 60 },
          signal: AbortSignal.timeout(7000),
        },
      );
      if (!response.ok) return null;
      const body = await response.json();
      const pairs = Array.isArray(body?.pairs) ? body.pairs : [];
      const candidates = pairs
        .filter((pair: any) => String(pair.chainId ?? "").toLowerCase() === "starknet")
        .map((pair: any) => {
          const base = normalizeAddress(String(pair.baseToken?.address ?? ""));
          const quote = normalizeAddress(String(pair.quoteToken?.address ?? ""));
          const priceUsd = Number(pair.priceUsd);
          const priceNative = Number(pair.priceNative);
          const price = base === normalizeAddress(tokenAddress)
            ? priceUsd
            : quote === normalizeAddress(tokenAddress) && priceNative > 0
              ? priceUsd / priceNative
              : NaN;
          const liquidity = Number(pair.liquidity?.usd);
          return {
            price,
            liquidity: Number.isFinite(liquidity) && liquidity > 0 ? liquidity : 0,
          };
        })
        .filter((pair: any) => Number.isFinite(pair.price) && pair.price > 0 && pair.liquidity > 0)
        .sort((a: any, b: any) => b.liquidity - a.liquidity);

      const price = candidates[0]?.price;
      return Number.isFinite(price) && price > 0
        ? { price, source: "dexscreener", updatedAt: Date.now() }
        : null;
    } catch {
      return null;
    }
  })();

  spotPriceInFlight = request;
  try {
    const value = await request;
    spotPriceCache = {
      value,
      expiresAt: Date.now() + (value ? 60_000 : 10_000),
    };
    return value;
  } finally {
    if (spotPriceInFlight === request) spotPriceInFlight = null;
  }
}
