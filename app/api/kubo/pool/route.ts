import { connection } from "next/server";
import { RpcProvider } from "starknet";
import { cacheLife } from "next/cache";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { getFactoryTwapExtension } from "@/lib/kubo/pool-cache";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_LAUNCH_CONFIG, KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";
import { getStrkUsdSpotPrice } from "@/lib/kubo/quote-usd";

const CHAIN_ID = "23448594291968334";
const Q128 = 2 ** 128;
const STRK_DECIMALS = 18;
const USDC_DECIMALS = 6;
const lastPriceSnapshotWrite = new Map<string, number>();

function getSupabaseRestHeaders(
  supabaseKey: string,
  additionalHeaders: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: supabaseKey,
    ...additionalHeaders,
  };

  // Supabase's new sb_secret_* keys are API keys, not JWTs. Sending one as
  // Authorization: Bearer makes PostgREST reject it during JWT validation.
  // Legacy anon/service_role keys are JWTs and still need the Bearer header.
  if (!supabaseKey.startsWith("sb_secret_") && !supabaseKey.startsWith("sb_publishable_")) {
    headers.Authorization = "Bearer " + supabaseKey;
  }

  return headers;
}

type EkuboEvent = {
  type: number;
  core_address: string;
  extension: string;
  fee: string;
  tick_spacing: number | string;
  timestamp: string;
  transaction_hash?: string;
  delta0: string;
  delta1: string;
};

function normalizeAddress(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}


function toTimestamp(value: string | number): number {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0
      ? Math.floor(value > 1e12 ? value / 1000 : value)
      : 0;
  }

  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.floor(numeric > 1e12 ? numeric / 1000 : numeric);
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

async function getJson(url: string, stage: string): Promise<any> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: "application/json" },
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(`${stage} returned HTTP ${response.status}.`);
  }

  if (!body || body.status >= 400 || body.error) {
    throw new Error(
      `${stage} failed: ${body?.error ?? "Invalid API response."}`,
    );
  }

  return body;
}



async function getOptionalJson(url: string, stage: string): Promise<any | null> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null);
    if (!body || body.status >= 400 || body.error) return null;
    return body;
  } catch {
    return null;
  }
}



async function getOnchainPoolSqrtRatio(
  tokenAddress: string,
  quoteAddress: string,
  extensionAddress: string,
  rpcUrl: string,
  coreAddress: string,
): Promise<bigint> {
  const provider = new RpcProvider({ nodeUrl: rpcUrl, baseFetch: rpcFetch });
  const result = await provider.callContract({
    contractAddress: coreAddress,
    entrypoint: "get_pool_price",
    calldata: [
      tokenAddress,
      quoteAddress,
      KUBO_POOL_FEE_1_PERCENT.toString(),
      "1",
      extensionAddress,
    ],
  }, "latest");

  if (!Array.isArray(result) || result.length < 4) {
    throw new Error("Ekubo Core returned an invalid pool price response.");
  }

  const sqrtRatio = BigInt(result[0]) + (BigInt(result[1]) << 128n);
  if (sqrtRatio <= 0n) {
    throw new Error("The exact KuboFun pool is not initialized on-chain.");
  }
  return sqrtRatio;
}

function getUsdPrice(prices: Record<string, unknown>, address: string) {
  const entry = Object.entries(prices ?? {}).find(([key]) => {
    try {
      return normalizeAddress(key) === normalizeAddress(address);
    } catch {
      return false;
    }
  });

  const value = Number(entry?.[1]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

async function getRecentCachedQuoteUsdPrice(
  tokenAddress: string,
  quoteAddress: string,
): Promise<{ price: number; updatedAt: string } | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !supabaseKey) return null;

  try {
    const url = new URL("/rest/v1/kubo_factory_launches", supabaseUrl);
    url.searchParams.set("select", "quote_usd_price,price_updated_at,price_status");
    url.searchParams.set("token_address", "eq." + tokenAddress);
    url.searchParams.set("quote_asset", "eq." + quoteAddress);
    url.searchParams.set("limit", "1");
    const response = await fetch(url.toString(), {
      headers: getSupabaseRestHeaders(supabaseKey),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return null;
    const rows = await response.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    const price = Number(row?.quote_usd_price);
    const updatedAt = String(row?.price_updated_at ?? "");
    const updatedAtMs = Date.parse(updatedAt);
    if (
      row?.price_status !== "available" ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(updatedAtMs) ||
      Date.now() - updatedAtMs > 15 * 60 * 1000 ||
      updatedAtMs > Date.now() + 60_000
    ) return null;
    return { price, updatedAt };
  } catch {
    return null;
  }
}

async function persistLastGoodPoolPrice(
  tokenAddress: string,
  quoteAddress: string,
  currentPriceUsd: number,
  quoteUsdPrice: number,
) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !supabaseKey) return;
  if (
    !Number.isFinite(currentPriceUsd) || currentPriceUsd <= 0 ||
    !Number.isFinite(quoteUsdPrice) || quoteUsdPrice <= 0
  ) return;

  const key = tokenAddress + ":" + quoteAddress;
  const now = Date.now();
  if (now - (lastPriceSnapshotWrite.get(key) ?? 0) < 60_000) return;
  lastPriceSnapshotWrite.set(key, now);

  try {
    const url = new URL("/rest/v1/kubo_factory_launches", supabaseUrl);
    url.searchParams.set("token_address", "eq." + tokenAddress);
    url.searchParams.set("quote_asset", "eq." + quoteAddress);
    const timestamp = new Date(now).toISOString();
    const response = await fetch(url.toString(), {
      method: "PATCH",
      headers: getSupabaseRestHeaders(supabaseKey, {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      }),
      body: JSON.stringify({
        current_price_usd: currentPriceUsd,
        quote_usd_price: quoteUsdPrice,
        price_status: "available",
        price_updated_at: timestamp,
        updated_at: timestamp,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      lastPriceSnapshotWrite.delete(key);
      console.warn("KuboFun last-good pool price snapshot failed:", response.status);
    }
  } catch (error) {
    lastPriceSnapshotWrite.delete(key);
    console.warn(
      "KuboFun last-good pool price snapshot failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
  }
}

function isKuboPoolKey(
  key: any,
  tokenAddress: string,
  quoteAddress: string,
  extensionAddress: string | null,
) {
  try {
    return (
      normalizeAddress(key.token0) === normalizeAddress(tokenAddress) &&
      normalizeAddress(key.token1) === normalizeAddress(quoteAddress) &&
      BigInt(key.fee) === KUBO_POOL_FEE_1_PERCENT &&
      Number(BigInt(key.tick_spacing)) === 1 &&
      (!extensionAddress || BigInt(key.extension) === BigInt(extensionAddress))
    );
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  await connection();

  try {
    const { searchParams } = new URL(request.url);
    const tokenInput = searchParams.get("token") ?? "";
    const quoteSymbol = (
      searchParams.get("quoteAsset") ?? "USDC"
    ).toUpperCase();
    const intervalInput = Number(searchParams.get("interval") ?? "300");

    if (
      !/^0x[0-9a-fA-F]{1,64}$/.test(tokenInput) ||
      BigInt(tokenInput) === 0n
    ) {
      return Response.json(
        {
          success: false,
          error: "A valid non-zero token address is required.",
        },
        { status: 400 },
      );
    }

    if (
      !Number.isSafeInteger(intervalInput) ||
      intervalInput < 60 ||
      intervalInput > 86_400
    ) {
      return Response.json(
        {
          success: false,
          error: "Chart interval must be between 60 and 86,400 seconds.",
        },
        { status: 400 },
      );
    }

    if (quoteSymbol !== "STRK" && quoteSymbol !== "USDC") {
      return Response.json(
        { success: false, error: "Unsupported KuboFun quote asset." },
        { status: 400 },
      );
    }

    const network = KUBO_CHAIN_CONFIG.mainnet;
    const tokenAddress = normalizeAddress(tokenInput);
    const quoteAddress = normalizeAddress(
      quoteSymbol === "STRK" ? network.strk : network.usdc,
    );
    const quoteDecimals =
      quoteSymbol === "STRK" ? STRK_DECIMALS : USDC_DECIMALS;
    const requestedPositionId = searchParams.get("positionId")?.trim() ?? "";

    if (requestedPositionId && !/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(requestedPositionId)) {
      return Response.json({ success: false, error: "A valid KuboFun position ID is required." }, { status: 400 });
    }

    const factoryAddress =
      process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      "";

    if (!factoryAddress) {
      throw new Error("KuboFun factory address is not configured.");
    }

    const expectedExtensionAddress = requestedPositionId
      ? null
      : normalizeAddress(await getFactoryTwapExtension(factoryAddress));

    if (expectedExtensionAddress && BigInt(expectedExtensionAddress) === 0n) {
      throw new Error("KuboFun factory did not return a deployed TWAP extension.");
    }

    const tokenDecimals = KUBO_LAUNCH_CONFIG.tokenDecimals;

    if (
      !Number.isInteger(tokenDecimals) ||
      tokenDecimals < 0 ||
      tokenDecimals > 36
    ) {
      throw new Error(
        "On-chain KuboFun token decimals are invalid or unavailable.",
      );
    }

    // Find the actual pool state through Ekubo's pair positions endpoint.
    // Position IDs are NFT IDs, not pool IDs, and are never used as pool IDs.
    const positionsUrl = new URL(
      `https://prod-api.ekubo.org/pair/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/positions`,
    );
    positionsUrl.searchParams.set("coreAddress", network.ekuboCore);

    let pool: any = null;
    let positionsLookupError: unknown = null;
    try {
      const positionsResponse = await getJson(
        positionsUrl.toString(),
        "Ekubo KuboFun pool lookup",
      );
      const matchingPositions = (Array.isArray(positionsResponse.data)
        ? positionsResponse.data
        : []
      ).filter((position: any) => {
        const state = position.pool_state;
        const matchesPosition = !requestedPositionId ||
          BigInt(position.id) === BigInt(requestedPositionId);
        return (
          matchesPosition &&
          isKuboPoolKey(
            position.pool_key,
            tokenAddress,
            quoteAddress,
            expectedExtensionAddress,
          ) &&
          state?.sqrt_ratio &&
          BigInt(state.sqrt_ratio) > 0n &&
          BigInt(position.liquidity ?? state.liquidity ?? "0") > 0n
        );
      });
      pool = matchingPositions[0] ?? null;
    } catch (error) {
      positionsLookupError = error;
    }

    let extensionAddress: string;
    let sqrtRatio: number;
    let poolStateSource: "ekubo-index" | "starknet-core" = "ekubo-index";
    if (pool) {
      extensionAddress = normalizeAddress(pool.pool_key.extension);
      if (
        expectedExtensionAddress &&
        BigInt(extensionAddress) !== BigInt(expectedExtensionAddress)
      ) {
        throw new Error("The indexed KuboFun position does not match its factory extension.");
      }
      sqrtRatio = Number(BigInt(pool.pool_state.sqrt_ratio)) / Q128;
    } else {
      // Ekubo's positions API is an optional index. Read the exact factory
      // pool directly from Core when that index is unavailable or incomplete.
      poolStateSource = "starknet-core";
      extensionAddress = expectedExtensionAddress ??
        normalizeAddress(await getFactoryTwapExtension(factoryAddress));
      if (BigInt(extensionAddress) === 0n) {
        throw new Error("KuboFun factory did not return a deployed TWAP extension.");
      }
      const onchainSqrtRatio = await getOnchainPoolSqrtRatio(
        tokenAddress,
        quoteAddress,
        extensionAddress,
        network.rpcUrl,
        network.ekuboCore,
      );
      sqrtRatio = Number(onchainSqrtRatio) / Q128;
      pool = {
        id: requestedPositionId || null,
        pool_key: { extension: extensionAddress },
        pool_state: { sqrt_ratio: onchainSqrtRatio.toString() },
        liquidity: "0",
      };
    }

    if (!Number.isFinite(sqrtRatio) || sqrtRatio <= 0) {
      throw positionsLookupError instanceof Error
        ? positionsLookupError
        : new Error("The exact KuboFun pool returned an invalid square-root price.");
    }

    if (searchParams.get("summary") === "1") {
      const prices = await getOptionalJson(
        `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`,
        "Ekubo token USD prices",
      );
      let quoteUsdPrice = prices ? getUsdPrice(prices, quoteAddress) : 0;
      let quoteUsdPriceSource = quoteUsdPrice > 0 ? "ekubo" : "unavailable";
      if (!quoteUsdPrice && quoteSymbol === "USDC") {
        quoteUsdPrice = 1;
        quoteUsdPriceSource = "usdc-peg";
      }
      if (!quoteUsdPrice && quoteSymbol === "STRK") {
        const fallbackPrice = await getStrkUsdSpotPrice();
        if (fallbackPrice) {
          quoteUsdPrice = fallbackPrice.price;
          quoteUsdPriceSource = fallbackPrice.source;
        }
      }
      let quoteUsdPriceStale = false;
      if (!quoteUsdPrice) {
        const cachedPrice = await getRecentCachedQuoteUsdPrice(tokenAddress, quoteAddress);
        if (cachedPrice) {
          quoteUsdPrice = cachedPrice.price;
          quoteUsdPriceSource = "supabase-last-good";
          quoteUsdPriceStale = true;
        }
      }
      if (!quoteUsdPrice) {
        throw new Error(`${quoteSymbol}/USD price is unavailable from all live and recent cached sources.`);
      }

      const end = Math.floor(Date.now() / 1000);
      const start = end - 86_400;
      const currentPriceQuote = sqrtRatio * sqrtRatio * 10 ** (tokenDecimals - quoteDecimals);
      const currentPrice = currentPriceQuote * quoteUsdPrice;
      if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
        throw new Error("Ekubo returned an invalid current token price.");
      }
      if (!quoteUsdPriceStale) {
        await persistLastGoodPoolPrice(tokenAddress, quoteAddress, currentPrice, quoteUsdPrice);
      }

      // Trade activity comes from our verified on-chain indexer, not the
      // external Ekubo events API. This keeps homepage counts aligned with
      // the trades KuboFun has actually persisted in Supabase.
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY;
      if (!supabaseUrl || !supabaseKey) {
        throw new Error("KuboFun trade index credentials are unavailable.");
      }

      const tradesUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
      tradesUrl.searchParams.set(
        "select",
        "side,token_amount,quote_amount,event_timestamp,transaction_hash,volume_usd,quote_usd_price,trader_address",
      );
      tradesUrl.searchParams.set("token_address", `eq.${tokenAddress}`);
      tradesUrl.searchParams.set("quote_asset", `eq.${quoteAddress}`);
      tradesUrl.searchParams.set("event_timestamp", `gte.${new Date(start * 1000).toISOString()}`);
      tradesUrl.searchParams.set("order", "event_timestamp.desc");
      tradesUrl.searchParams.set("limit", "10000");

      const priorTradeUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
      priorTradeUrl.searchParams.set("select", "price_usd,event_timestamp");
      priorTradeUrl.searchParams.set("token_address", `eq.${tokenAddress}`);
      priorTradeUrl.searchParams.set("quote_asset", `eq.${quoteAddress}`);
      priorTradeUrl.searchParams.set("event_timestamp", `lt.${new Date(start * 1000).toISOString()}`);
      priorTradeUrl.searchParams.set("order", "event_timestamp.desc");
      priorTradeUrl.searchParams.set("limit", "1");

      const [tradesResult, priorTradeResult] = await Promise.allSettled([
        fetch(tradesUrl.toString(), {
          headers: getSupabaseRestHeaders(supabaseKey, { Prefer: "count=exact" }),
          cache: "no-store",
          signal: AbortSignal.timeout(12_000),
        }),
        fetch(priorTradeUrl.toString(), {
          headers: getSupabaseRestHeaders(supabaseKey),
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        }),
      ]);
      if (tradesResult.status !== "fulfilled" || !tradesResult.value.ok) {
        const detail = tradesResult.status === "fulfilled"
          ? await tradesResult.value.text().catch(() => "")
          : "";
        throw new Error(`KuboFun indexed trades request failed${tradesResult.status === "fulfilled" ? " (" + tradesResult.value.status + ")" : ""}${detail ? ": " + detail.slice(0, 180) : ""}`);
      }
      const tradesResponse = tradesResult.value;
      const priorRows = priorTradeResult.status === "fulfilled" && priorTradeResult.value.ok
        ? await priorTradeResult.value.json().catch(() => [])
        : [];
      const priorTrade = Array.isArray(priorRows) && priorRows.length ? priorRows[0] : null;

      const indexedTrades = await tradesResponse.json() as Array<{
        side: string | null;
        token_amount: string | number | null;
        quote_amount: string | number | null;
        event_timestamp: string;
        transaction_hash: string;
        volume_usd: string | number | null;
        quote_usd_price: string | number | null;
        trader_address: string | null;
      }>;
      if (!Array.isArray(indexedTrades)) {
        throw new Error("KuboFun indexed trades returned an invalid response.");
      }

      const contentRange = tradesResponse.headers.get("content-range");
      const totalText = contentRange?.split("/")[1];
      const parsedTotal = totalText && totalText !== "*" ? Number(totalText) : NaN;
      const tradeCount = Number.isFinite(parsedTotal) ? parsedTotal : indexedTrades.length;
      let buys24h = 0;
      let sells24h = 0;
      let buyVolume24h = 0;
      let sellVolume24h = 0;
      let usdValuedTradeCount = 0;
      const recentTrades = indexedTrades.slice(0, 5).map((trade) => ({
        side: String(trade.side ?? "").toUpperCase() === "BUY" ? "BUY" as const : "SELL" as const,
        tokenAmount: String(trade.token_amount ?? "0"),
        quoteAmount: String(trade.quote_amount ?? "0"),
        timestamp: toTimestamp(trade.event_timestamp),
        transactionHash: normalizeAddress(trade.transaction_hash),
        trader: trade.trader_address,
      }));

      for (const trade of indexedTrades) {
        const side = String(trade.side ?? "").toUpperCase();
        const storedUsd = Number(trade.volume_usd);
        const quoteAmount = Number(trade.quote_amount);
        const storedQuotePrice = Number(trade.quote_usd_price);
        const tradeTimestamp = toTimestamp(trade.event_timestamp);
        const quoteUsdForTrade = Number.isFinite(storedQuotePrice) && storedQuotePrice > 0
          ? storedQuotePrice
          : tradeTimestamp >= end - 900
            ? quoteUsdPrice
            : 0;
        const volumeUsd = Number.isFinite(storedUsd) && storedUsd > 0
          ? storedUsd
          : Number.isFinite(quoteAmount) && quoteAmount > 0 && quoteUsdForTrade > 0
            ? quoteAmount * quoteUsdForTrade
            : 0;
        if (volumeUsd > 0) usdValuedTradeCount++;
        if (side === "BUY") {
          buys24h++;
          buyVolume24h += volumeUsd;
        } else if (side === "SELL") {
          sells24h++;
          sellVolume24h += volumeUsd;
        }
      }

      return Response.json({
        success: true,
        source: "KuboFun verified on-chain trade index",
        network: "Starknet Mainnet",
        token: tokenAddress,
        quoteAsset: quoteSymbol,
        positionId: pool.id ?? null,
        poolStateSource,
        twapExtension: extensionAddress,
        currentPrice,
        currentPriceQuote,
        quoteUsdPrice,
        quoteUsdPriceSource,
        quoteUsdPriceStale,
        priceCurrency: "USD",
        liquidityUsd: null,
        volume24h: buyVolume24h + sellVolume24h,
        usdVolumeCoverage: tradeCount > 0 ? usdValuedTradeCount / tradeCount : 1,
        usdVolumeComplete: tradeCount === 0 || usdValuedTradeCount === tradeCount,
        // Only report a 24h change when the token actually traded in this
        // window. Use the closest verified indexed trade at or before the
        // cutoff; quiet markets remain unavailable instead of showing stale data.
        priceChange24h: (() => {
          const priorPrice = Number(priorTrade?.price_usd);
          return buys24h + sells24h > 0 && Number.isFinite(priorPrice) && priorPrice > 0
            ? ((currentPrice / priorPrice) - 1) * 100
            : null;
        })(),
        tradeCount,
        buyVolume24h,
        sellVolume24h,
        buys24h,
        sells24h,
        trades: recentTrades,
        candles: [],
        historyError: null,
      }, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    // Chart timestamps and database event_timestamp values are Unix seconds.
    const end = Math.floor(Date.now() / 1000 / 60) * 60;
    const effectiveInterval = intervalInput;
    const historyRange = Math.max(effectiveInterval * 96, 86_400) + effectiveInterval * 2;
    const start = end - historyRange;
    const cutoff24h = end - 86_400;
    const pricesUrl = "https://prod-api.ekubo.org/tokens/prices?chainId=" + CHAIN_ID;
    const eventsUrl = "https://prod-api.ekubo.org/tokens/" + CHAIN_ID + "/" + tokenAddress + "/" + quoteAddress + "/events";

    // Pair-level OHLC is deliberately not used: it can mix other Ekubo pools.
    // Exact-pool events and KuboFun's own indexed trades are the only chart sources.
    const [pricesResult, eventsResult] = await Promise.allSettled([
      getOptionalJson(pricesUrl, "Ekubo token USD prices"),
      getOptionalJson(eventsUrl, "Ekubo KuboFun pool swap events"),
    ]);

    let quoteUsdPrice = pricesResult.status === "fulfilled" && pricesResult.value
      ? getUsdPrice(pricesResult.value, quoteAddress)
      : 0;
    let quoteUsdPriceSource = quoteUsdPrice > 0 ? "ekubo" : "unavailable";
    if (!quoteUsdPrice && quoteSymbol === "USDC") {
      quoteUsdPrice = 1;
      quoteUsdPriceSource = "usdc-peg";
    }
    if (!quoteUsdPrice && quoteSymbol === "STRK") {
      const fallbackPrice = await getStrkUsdSpotPrice();
      if (fallbackPrice) {
        quoteUsdPrice = fallbackPrice.price;
        quoteUsdPriceSource = fallbackPrice.source;
      }
    }
    let quoteUsdPriceStale = false;
    if (!quoteUsdPrice) {
      const cachedPrice = await getRecentCachedQuoteUsdPrice(tokenAddress, quoteAddress);
      if (cachedPrice) {
        quoteUsdPrice = cachedPrice.price;
        quoteUsdPriceSource = "supabase-last-good";
        quoteUsdPriceStale = true;
      }
    }
    if (!quoteUsdPrice) {
      throw new Error(quoteSymbol + "/USD price is unavailable from all live and recent cached sources.");
    }

    const priceScale = 10 ** (tokenDecimals - quoteDecimals) * quoteUsdPrice;
    const currentPrice = sqrtRatio * sqrtRatio * priceScale;
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
      throw new Error("The exact KuboFun pool returned an invalid current token price.");
    }
    if (!quoteUsdPriceStale) {
      await persistLastGoodPoolPrice(tokenAddress, quoteAddress, currentPrice, quoteUsdPrice);
    }

    type PoolCandle = {
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      trades: number;
      buyVolume: number;
      sellVolume: number;
      buys: number;
      sells: number;
    };
    type IndexedTrade = {
      side: string | null;
      token_amount: string | number | null;
      quote_amount: string | number | null;
      event_timestamp: string;
      transaction_hash: string;
      volume_usd: string | number | null;
      price_usd: string | number | null;
      quote_usd_price: string | number | null;
      trader_address: string | null;
    };

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
    let indexedTrades: IndexedTrade[] = [];
    let priorTrade: IndexedTrade | null = null;
    let indexedHistoryUnavailable = false;
    let indexedHistoryTruncated = false;
    let indexedHistoryDiagnostic: string | null = null;

    if (supabaseUrl && supabaseKey) {
      const select = "side,token_amount,quote_amount,event_timestamp,transaction_hash,volume_usd,price_usd,quote_usd_price,trader_address";
      const recentUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
      recentUrl.searchParams.set("select", select);
      recentUrl.searchParams.set("token_address", "eq." + tokenAddress);
      recentUrl.searchParams.set("quote_asset", "eq." + quoteAddress);
      recentUrl.searchParams.set("event_timestamp", "gte." + new Date(start * 1000).toISOString());
      recentUrl.searchParams.set("order", "event_timestamp.desc");
      recentUrl.searchParams.set("limit", "10000");

      const priorUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
      priorUrl.searchParams.set("select", select);
      priorUrl.searchParams.set("token_address", "eq." + tokenAddress);
      priorUrl.searchParams.set("quote_asset", "eq." + quoteAddress);
      priorUrl.searchParams.set("event_timestamp", "lt." + new Date(start * 1000).toISOString());
      priorUrl.searchParams.set("order", "event_timestamp.desc");
      priorUrl.searchParams.set("limit", "1");

      const headers = getSupabaseRestHeaders(supabaseKey, { Prefer: "count=exact" });
      const [recentResult, priorResult] = await Promise.allSettled([
        fetch(recentUrl.toString(), {
          headers,
          cache: "no-store",
          signal: AbortSignal.timeout(12_000),
        }),
        fetch(priorUrl.toString(), {
          headers,
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        }),
      ]);

      try {
        if (recentResult.status !== "fulfilled") {
          indexedHistoryDiagnostic = "fetch-rejected";
          throw new Error("Indexed trade history request failed.");
        }
        if (!recentResult.value.ok) {
          const responseText = await recentResult.value.text().catch(() => "");
          let errorCode = "";
          let errorMessage = "";
          try {
            const errorBody = JSON.parse(responseText);
            errorCode = typeof errorBody.code === "string" ? errorBody.code : "";
            errorMessage = typeof errorBody.message === "string"
              ? errorBody.message.replace(/[^a-zA-Z0-9 .,():_'-]/g, "").slice(0, 120)
              : "";
          } catch {
            // Keep diagnostics to the HTTP status when the body is not JSON.
          }
          indexedHistoryDiagnostic = [String(recentResult.value.status), errorCode, errorMessage].filter(Boolean).join(":");
          throw new Error("Indexed trade history request failed.");
        }
        const totalText = recentResult.value.headers.get("content-range")?.split("/")[1];
        indexedHistoryTruncated = !!totalText && totalText !== "*" && Number(totalText) > 10_000;
        const rows = await recentResult.value.json();
        if (!Array.isArray(rows)) {
          indexedHistoryDiagnostic = "invalid-response";
          throw new Error("Indexed trade history returned an invalid response.");
        }
        indexedTrades = (rows as IndexedTrade[]).reverse();
      } catch {
        indexedHistoryUnavailable = true;
      }

      if (priorResult.status === "fulfilled" && priorResult.value.ok) {
        const rows = await priorResult.value.json().catch(() => []);
        priorTrade = Array.isArray(rows) && rows.length ? rows[0] as IndexedTrade : null;
      }
    } else {
      indexedHistoryUnavailable = true;
    }

    const candleMap = new Map<number, PoolCandle>();
    let buys24h = 0;
    let sells24h = 0;
    let buyVolume24h = 0;
    let sellVolume24h = 0;
    let exactPoolTradeCount24h = 0;
    let baselineTimestamp = 0;
    let baselinePrice = 0;
    let latestTradeTimestamp = 0;

    const addTrade = (
      timestamp: number,
      price: number,
      volume: number,
      side: "BUY" | "SELL",
      countAsTrade = true,
    ) => {
      if (
        timestamp <= 0 ||
        timestamp < start ||
        timestamp > end ||
        !Number.isFinite(price) ||
        price <= 0 ||
        !Number.isFinite(volume) ||
        volume < 0
      ) return;

      const bucketTime = Math.floor(timestamp / effectiveInterval) * effectiveInterval;
      const existing = candleMap.get(bucketTime);
      const isBuy = side === "BUY";

      if (existing) {
        existing.high = Math.max(existing.high, price);
        existing.low = Math.min(existing.low, price);
        existing.close = price;
        existing.volume += countAsTrade ? volume : 0;
        existing.trades += countAsTrade ? 1 : 0;
        if (countAsTrade && isBuy) {
          existing.buys += 1;
          existing.buyVolume += volume;
        } else if (countAsTrade) {
          existing.sells += 1;
          existing.sellVolume += volume;
        }
      } else {
        candleMap.set(bucketTime, {
          time: bucketTime,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: countAsTrade ? volume : 0,
          trades: countAsTrade ? 1 : 0,
          buyVolume: countAsTrade && isBuy ? volume : 0,
          sellVolume: countAsTrade && !isBuy ? volume : 0,
          buys: countAsTrade && isBuy ? 1 : 0,
          sells: countAsTrade && !isBuy ? 1 : 0,
        });
      }

      if (countAsTrade) latestTradeTimestamp = Math.max(latestTradeTimestamp, timestamp);
      if (countAsTrade && timestamp >= cutoff24h) {
        exactPoolTradeCount24h++;
        if (isBuy) {
          buys24h++;
          buyVolume24h += volume;
        } else {
          sells24h++;
          sellVolume24h += volume;
        }
      }
      if (countAsTrade && timestamp <= cutoff24h && timestamp > baselineTimestamp) {
        baselineTimestamp = timestamp;
        baselinePrice = price;
      }
    };

    // A prior verified trade seeds a flat, zero-volume line when the selected
    // period begins during a quiet market. It is never counted as activity.
    if (priorTrade) {
      const priorTimestamp = toTimestamp(priorTrade.event_timestamp);
      const priorPrice = Number(priorTrade.price_usd);
      if (
        priorTimestamp > 0 &&
        priorTimestamp >= start - 7 * 86_400 &&
        Number.isFinite(priorPrice) &&
        priorPrice > 0
      ) {
        const seedTime = Math.floor(start / effectiveInterval) * effectiveInterval;
        candleMap.set(seedTime, {
          time: seedTime,
          open: priorPrice,
          high: priorPrice,
          low: priorPrice,
          close: priorPrice,
          volume: 0,
          trades: 0,
          buyVolume: 0,
          sellVolume: 0,
          buys: 0,
          sells: 0,
        });
        if (priorTimestamp <= cutoff24h) {
          baselineTimestamp = priorTimestamp;
          baselinePrice = priorPrice;
        }
      }
    }

    // Historical USD prices and volumes are taken from the verified index.
    // The current quote USD price is only used for newly observed live events.
    for (const trade of indexedTrades) {
      const timestamp = toTimestamp(trade.event_timestamp);
      const tokenAmount = Number(trade.token_amount);
      const quoteAmount = Number(trade.quote_amount);
      const storedQuotePrice = Number(trade.quote_usd_price);
      const storedPrice = Number(trade.price_usd);
      const storedVolume = Number(trade.volume_usd);
      const recentQuotePrice = timestamp >= end - 900
        ? (Number.isFinite(storedQuotePrice) && storedQuotePrice > 0 ? storedQuotePrice : quoteUsdPrice)
        : (Number.isFinite(storedQuotePrice) && storedQuotePrice > 0 ? storedQuotePrice : 0);
      const derivedVolumeFromQuote = Number.isFinite(quoteAmount) && quoteAmount >= 0 && recentQuotePrice > 0
        ? quoteAmount * recentQuotePrice
        : 0;
      const derivedVolumeFromStoredPrice = tokenAmount > 0 && Number.isFinite(storedPrice) && storedPrice > 0
        ? tokenAmount * storedPrice
        : 0;
      const volume = Number.isFinite(storedVolume) && storedVolume > 0
        ? storedVolume
        : derivedVolumeFromQuote > 0
          ? derivedVolumeFromQuote
          : derivedVolumeFromStoredPrice;
      const derivedPrice = tokenAmount > 0 && volume > 0 ? volume / tokenAmount : 0;
      const price = Number.isFinite(storedPrice) && storedPrice > 0 ? storedPrice : derivedPrice;
      const normalizedSide = String(trade.side ?? "").toUpperCase();
      if (normalizedSide !== "BUY" && normalizedSide !== "SELL") continue;
      addTrade(timestamp, price, volume, normalizedSide);
    }

    const latestIndexedTimestamp = indexedTrades.reduce(
      (latest, trade) => Math.max(latest, toTimestamp(trade.event_timestamp)),
      priorTrade ? toTimestamp(priorTrade.event_timestamp) : 0,
    );

    // Add only exact-pool events newer than the database checkpoint, avoiding
    // double-counting trades already persisted by the scheduled indexer.
    const eventResponse = eventsResult.status === "fulfilled" ? eventsResult.value : null;
    const eventsAvailable = !!eventResponse;
    const liveEvents: EkuboEvent[] = eventResponse && Array.isArray(eventResponse.data)
      ? [...eventResponse.data]
      : [];

    liveEvents
      .filter((event) => event.type === 0)
      .sort((a, b) => toTimestamp(a.timestamp) - toTimestamp(b.timestamp))
      .forEach((event) => {
        try {
          const exactPool =
            normalizeAddress(event.core_address) === normalizeAddress(network.ekuboCore) &&
            BigInt(event.extension) === BigInt(extensionAddress) &&
            BigInt(event.fee) === KUBO_POOL_FEE_1_PERCENT &&
            Number(BigInt(event.tick_spacing)) === 1;
          if (!exactPool) return;

          const timestamp = toTimestamp(event.timestamp);
          if (timestamp < start || timestamp > end || timestamp <= latestIndexedTimestamp) return;

          const deltaToken = BigInt(event.delta0);
          const deltaQuote = BigInt(event.delta1);
          if (deltaToken === 0n || deltaQuote === 0n || (deltaToken < 0n) === (deltaQuote < 0n)) return;

          const tokenAmount = Number(deltaToken < 0n ? -deltaToken : deltaToken) / 10 ** tokenDecimals;
          const quoteAmount = Number(deltaQuote < 0n ? -deltaQuote : deltaQuote) / 10 ** quoteDecimals;
          if (!(tokenAmount > 0) || !(quoteAmount > 0)) return;

          const price = (quoteAmount / tokenAmount) * priceScale;
          const volume = quoteAmount * quoteUsdPrice;
          addTrade(timestamp, price, volume, deltaToken < 0n ? "BUY" : "SELL");
        } catch {
          // Ignore malformed or unrelated swap events.
        }
      });

    const actualCandles = [...candleMap.values()].sort((a, b) => a.time - b.time);
    const candles: PoolCandle[] = [];
    for (const candle of actualCandles) {
      const previous = candles[candles.length - 1];
      if (previous) {
        for (
          let time = previous.time + effectiveInterval;
          time < candle.time;
          time += effectiveInterval
        ) {
          candles.push({
            time,
            open: previous.close,
            high: previous.close,
            low: previous.close,
            close: previous.close,
            volume: 0,
            trades: 0,
            buyVolume: 0,
            sellVolume: 0,
            buys: 0,
            sells: 0,
          });
        }
      }
      candles.push(candle);
    }

    // Extend the last verified close to the current bucket with zero volume.
    // This makes quiet periods readable without fabricating trades or prices.
    const lastCandle = candles[candles.length - 1];
    if (lastCandle) {
      const currentBucket = Math.floor(end / effectiveInterval) * effectiveInterval;
      for (
        let time = lastCandle.time + effectiveInterval;
        time <= currentBucket;
        time += effectiveInterval
      ) {
        candles.push({
          time,
          open: lastCandle.close,
          high: lastCandle.close,
          low: lastCandle.close,
          close: lastCandle.close,
          volume: 0,
          trades: 0,
          buyVolume: 0,
          sellVolume: 0,
          buys: 0,
          sells: 0,
        });
      }
    }

    const volume24h = buyVolume24h + sellVolume24h;
    // A quiet token has no meaningful 24h market change. For active
    // tokens, compare against the closest verified trade at/before cutoff.
    const priceChange24h = exactPoolTradeCount24h > 0 && baselinePrice > 0
      ? ((currentPrice / baselinePrice) - 1) * 100
      : null;

    let historyError: string | null = null;
    if (indexedHistoryUnavailable && !eventsAvailable) {
      historyError = "Exact KuboFun pool history is temporarily unavailable." + (indexedHistoryDiagnostic ? " (history source " + indexedHistoryDiagnostic + ")" : "");
    } else if (indexedHistoryUnavailable) {
      historyError = "Chart is using live exact-pool events; indexed history is temporarily unavailable." + (indexedHistoryDiagnostic ? " (history source " + indexedHistoryDiagnostic + ")" : "");
    } else if (!eventsAvailable) {
      historyError = "Live event feed is unavailable; chart is using indexed exact-pool trades.";
    } else if (indexedHistoryTruncated) {
      historyError = "Chart history is limited to the most recent 10,000 indexed trades.";
    } else if (candles.length === 0) {
      historyError = "No exact-pool trades were recorded in the selected period.";
    }

    return Response.json(
      {
        success: true,
        source: "KuboFun exact factory pool state and swap history",
        network: "Starknet Mainnet",
        token: tokenAddress,
        quoteAsset: quoteSymbol,
        poolId: null,
        positionId: pool.id ?? null,
        poolStateSource,
        twapExtension: extensionAddress,
        currentPrice,
        currentPriceQuote:
          sqrtRatio *
          sqrtRatio *
          10 ** (tokenDecimals - quoteDecimals),
        quoteUsdPrice,
        quoteUsdPriceSource,
        quoteUsdPriceStale,
        priceCurrency: "USD",
        liquidityUsd: null,
        volume24h,
        priceChange24h,
        tradeCount: actualCandles.reduce((total, candle) => total + candle.trades, 0),
        tradeCount24h: exactPoolTradeCount24h,
        latestTradeTimestamp: latestTradeTimestamp || null,
        buyVolume24h,
        sellVolume24h,
        buys24h,
        sells24h,
        candles,
        chartInterval: effectiveInterval,
        historyError,
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return Response.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not load KuboFun pool price and chart data.",
      },
      {
        status: 502,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
