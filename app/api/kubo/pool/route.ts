import { connection } from "next/server";
import { cacheLife } from "next/cache";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { getFactoryTwapExtension } from "@/lib/kubo/pool-cache";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_LAUNCH_CONFIG, KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";

export const maxDuration = 30;

const CHAIN_ID = "23448594291968334";
const Q128 = 2 ** 128;
const STRK_DECIMALS = 18;
const USDC_DECIMALS = 6;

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


function formatUnits(raw: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const fraction = (raw % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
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

    // Always verify the factory's deployed extension, even when a caller
    // supplies a position NFT ID. The ID narrows the lookup; it must not bypass
    // verification that the pool belongs to the configured KuboFun factory.
    const expectedExtensionAddress = normalizeAddress(
      await getFactoryTwapExtension(factoryAddress),
    );

    if (BigInt(expectedExtensionAddress) === 0n) {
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

    if (matchingPositions.length === 0) {
      return Response.json(
        {
          success: false,
          error:
            "The KuboFun 1% Ekubo pool has not been indexed for this token and quote asset.",
        },
        { status: 404 },
      );
    }

    const pool = matchingPositions[0];
    const extensionAddress = normalizeAddress(pool.pool_key.extension);
    if (
      expectedExtensionAddress &&
      BigInt(extensionAddress) !== BigInt(expectedExtensionAddress)
    ) {
      throw new Error("The indexed KuboFun position does not match its factory extension.");
    }
    const sqrtRatio =
      Number(BigInt(pool.pool_state.sqrt_ratio)) / Q128;

    if (searchParams.get("summary") === "1") {
      const prices = await getJson(
        `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`,
        "Ekubo token USD prices",
      );
      const quoteUsdPrice = getUsdPrice(prices, quoteAddress);
      if (!quoteUsdPrice) {
        throw new Error(`${quoteSymbol}/USD price is unavailable from Ekubo market data.`);
      }

      const end = Math.floor(Date.now() / 1000);
      const start = end - 86_400;
      const currentPriceQuote = sqrtRatio * sqrtRatio * 10 ** (tokenDecimals - quoteDecimals);
      const currentPrice = currentPriceQuote * quoteUsdPrice;
      if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
        throw new Error("Ekubo returned an invalid current token price.");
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

      // Fetch the closest verified indexed trade at or before the 24h cutoff.
      const priorTradeUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
      priorTradeUrl.searchParams.set("select", "price_usd,event_timestamp");
      priorTradeUrl.searchParams.set("token_address", `eq.${tokenAddress}`);
      priorTradeUrl.searchParams.set("quote_asset", `eq.${quoteAddress}`);
      priorTradeUrl.searchParams.set("event_timestamp", `lt.${new Date(start * 1000).toISOString()}`);
      priorTradeUrl.searchParams.set("order", "event_timestamp.desc");
      priorTradeUrl.searchParams.set("limit", "1");

      const [tradesResult, priorResult] = await Promise.allSettled([
        fetch(tradesUrl.toString(), {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
            Prefer: "count=exact",
          },
          cache: "no-store",
          signal: AbortSignal.timeout(12_000),
        }),
        fetch(priorTradeUrl.toString(), {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        }),
      ]);
      if (tradesResult.status !== "fulfilled") {
        throw new Error("KuboFun indexed trades request is temporarily unavailable.");
      }
      const tradesResponse = tradesResult.value;
      if (!tradesResponse.ok) {
        const detail = await tradesResponse.text().catch(() => "");
        throw new Error(`KuboFun indexed trades request failed (${tradesResponse.status})${detail ? `: ${detail.slice(0, 180)}` : ""}`);
      }

      // A missing 24-hour baseline only makes price change unavailable; it
      // must not hide the current verified pool price or recent trade volume.
      let priorRows: Array<{ price_usd: string | number | null; event_timestamp: string }> = [];
      if (priorResult.status === "fulfilled" && priorResult.value.ok) {
        try {
          const rows = await priorResult.value.json();
          if (Array.isArray(rows)) priorRows = rows;
        } catch {
          // Keep current price and volume available without a 24-hour baseline.
        }
      }
      const priorPrice = Number(priorRows?.[0]?.price_usd);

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
      let usdVolumeCoverage = 0;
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
        const storedUsd = trade.volume_usd == null ? NaN : Number(trade.volume_usd);
        const quoteAmount = trade.quote_amount == null ? NaN : Number(trade.quote_amount);
        const storedQuotePrice = trade.quote_usd_price == null ? NaN : Number(trade.quote_usd_price);
        const hasUsdValue = Number.isFinite(storedUsd) && storedUsd >= 0;
        const hasHistoricalQuoteValue =
          Number.isFinite(quoteAmount) &&
          quoteAmount >= 0 &&
          Number.isFinite(storedQuotePrice) &&
          storedQuotePrice > 0;
        const volumeUsd = hasUsdValue
          ? storedUsd
          : hasHistoricalQuoteValue
            ? quoteAmount * storedQuotePrice
            : 0;
        if (hasUsdValue || hasHistoricalQuoteValue) usdVolumeCoverage++;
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
        twapExtension: extensionAddress,
        currentPrice,
        currentPriceQuote,
        quoteUsdPrice,
        priceCurrency: "USD",
        liquidityUsd: null,
        volume24h: buyVolume24h + sellVolume24h,
        // Only show a 24h change when the token traded in this window.
        // Compare against the closest verified indexed trade at/before cutoff.
        priceChange24h:
          buys24h + sells24h > 0 && Number.isFinite(priorPrice) && priorPrice > 0
            ? ((currentPrice / priorPrice) - 1) * 100
            : null,
        tradeCount,
        usdVolumeCoverage,
        usdVolumeMissing: Math.max(0, tradeCount - usdVolumeCoverage),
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

    const pricesUrl = `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`;
    const marketPrices = await getJson(pricesUrl, "Ekubo token USD prices");
    const indexedQuoteUsdPrice = getUsdPrice(marketPrices, quoteAddress);
    if (!indexedQuoteUsdPrice) {
      throw new Error(`${quoteSymbol}/USD price is unavailable from Ekubo market data.`);
    }
    const indexedCurrentPriceQuote =
      sqrtRatio * sqrtRatio * 10 ** (tokenDecimals - quoteDecimals);
    const indexedCurrentPrice = indexedCurrentPriceQuote * indexedQuoteUsdPrice;
    if (!Number.isFinite(indexedCurrentPrice) || indexedCurrentPrice <= 0) {
      throw new Error("Ekubo returned an invalid current token price.");
    }

    const end = Math.floor(Date.now() / 60_000) * 60;

    // Ekubo currently rejects 5-minute candles over a 24-hour range.
    // Its finest accepted interval for this range is 15 minutes.
    const effectiveInterval = Math.max(intervalInput, 900);
    const historyRange =
      Math.max(effectiveInterval * 96, 86_400) + effectiveInterval * 2;
    const start = end - historyRange;

    // Prefer KuboFun's own verified on-chain trade index for chart candles.
    // Ekubo's public OHLC endpoint is pair-level and can be unavailable or
    // include activity outside the factory pool.
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY;

    if (supabaseUrl && supabaseKey) {
      try {
        const indexedStart = end - Math.max(historyRange, 96 * 3_600);
        const indexedTradesUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
        indexedTradesUrl.searchParams.set(
          "select",
          "side,price_usd,volume_usd,event_timestamp,token_amount,quote_amount,quote_usd_price,transaction_hash,trader_address",
        );
        indexedTradesUrl.searchParams.set("token_address", `eq.${tokenAddress}`);
        indexedTradesUrl.searchParams.set("quote_asset", `eq.${quoteAddress}`);
        indexedTradesUrl.searchParams.set(
          "event_timestamp",
          `gte.${new Date(indexedStart * 1000).toISOString()}`,
        );
        indexedTradesUrl.searchParams.set("order", "event_timestamp.desc");
        indexedTradesUrl.searchParams.set("limit", "10000");

        const cutoff = end - 86_400;
        const priorTradeUrl = new URL("/rest/v1/kubo_pool_trades", supabaseUrl);
        priorTradeUrl.searchParams.set(
          "select",
          "price_usd,token_amount,quote_amount,quote_usd_price",
        );
        priorTradeUrl.searchParams.set("token_address", `eq.${tokenAddress}`);
        priorTradeUrl.searchParams.set("quote_asset", `eq.${quoteAddress}`);
        priorTradeUrl.searchParams.set(
          "event_timestamp",
          `lt.${new Date(cutoff * 1000).toISOString()}`,
        );
        priorTradeUrl.searchParams.set("order", "event_timestamp.desc");
        priorTradeUrl.searchParams.set("limit", "1");

        const headers = {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          Accept: "application/json",
        };
        const [indexedResult, priorResult] = await Promise.allSettled([
          fetch(indexedTradesUrl.toString(), {
            headers,
            cache: "no-store",
            signal: AbortSignal.timeout(12_000),
          }),
          fetch(priorTradeUrl.toString(), {
            headers,
            cache: "no-store",
            signal: AbortSignal.timeout(8_000),
          }),
        ]);

        if (indexedResult.status === "fulfilled" && indexedResult.value.ok) {
          const rows: any[] = await indexedResult.value.json();
          const indexedTrades = rows
            .map((row) => {
              const timestamp = toTimestamp(row.event_timestamp);
              const tokenAmount = Number(row.token_amount);
              const quoteAmount = Number(row.quote_amount);
              const storedQuotePrice = Number(row.quote_usd_price);
              const tradeQuoteUsd = Number.isFinite(storedQuotePrice) && storedQuotePrice > 0
                ? storedQuotePrice
                : 0;
              const storedPrice = Number(row.price_usd);
              const price = Number.isFinite(storedPrice) && storedPrice > 0
                ? storedPrice
                : tokenAmount > 0 && quoteAmount > 0
                  ? (quoteAmount / tokenAmount) * tradeQuoteUsd
                  : 0;
              const storedVolume = Number(row.volume_usd);
              const volume = Number.isFinite(storedVolume) && storedVolume > 0
                ? storedVolume
                : Number.isFinite(quoteAmount) && quoteAmount >= 0
                  ? quoteAmount * tradeQuoteUsd
                  : 0;
              return {
                side: String(row.side ?? "").toUpperCase(),
                tokenAmount: String(row.token_amount ?? "0"),
                quoteAmount: String(row.quote_amount ?? "0"),
                timestamp,
                price,
                volume,
                transactionHash: String(row.transaction_hash ?? ""),
                trader: row.trader_address ? String(row.trader_address) : null,
              };
            })
            .filter((trade) =>
              trade.timestamp >= indexedStart &&
              trade.timestamp <= end &&
              (trade.side === "BUY" || trade.side === "SELL") &&
              Number.isFinite(trade.price) &&
              trade.price > 0 &&
              Number.isFinite(trade.volume) &&
              trade.volume >= 0,
            )
            .sort((a, b) => a.timestamp - b.timestamp);

          if (indexedTrades.length > 0) {
            const candleMap = new Map<number, (typeof candles)[number]>();
            for (const trade of indexedTrades) {
              const bucketTime = Math.floor(trade.timestamp / effectiveInterval) * effectiveInterval;
              const isBuy = trade.side === "BUY";
              const existing = candleMap.get(bucketTime);
              if (existing) {
                existing.high = Math.max(existing.high, trade.price);
                existing.low = Math.min(existing.low, trade.price);
                existing.close = trade.price;
                existing.volume += trade.volume;
                existing.trades += 1;
                if (isBuy) {
                  existing.buys += 1;
                  existing.buyVolume += trade.volume;
                } else if (trade.side === "SELL") {
                  existing.sells += 1;
                  existing.sellVolume += trade.volume;
                }
              } else {
                candleMap.set(bucketTime, {
                  time: bucketTime,
                  open: trade.price,
                  high: trade.price,
                  low: trade.price,
                  close: trade.price,
                  volume: trade.volume,
                  trades: 1,
                  buyVolume: isBuy ? trade.volume : 0,
                  sellVolume: trade.side === "SELL" ? trade.volume : 0,
                  buys: isBuy ? 1 : 0,
                  sells: trade.side === "SELL" ? 1 : 0,
                });
              }
            }

            const indexedCandles = [...candleMap.values()].sort((a, b) => a.time - b.time);
            const recentTrades = indexedTrades.filter((trade) => trade.timestamp >= cutoff);
            let priorRows: any[] = [];
            if (priorResult.status === "fulfilled" && priorResult.value.ok) {
              try {
                const parsedPrior = await priorResult.value.json();
                if (Array.isArray(parsedPrior)) priorRows = parsedPrior;
              } catch {
                // A missing prior trade only affects 24-hour change, not chart candles.
              }
            }
            const prior = priorRows[0];
            const priorPriceStored = Number(prior?.price_usd);
            const priorTokenAmount = Number(prior?.token_amount);
            const priorQuoteAmount = Number(prior?.quote_amount);
            const priorQuoteUsdPrice = Number(prior?.quote_usd_price);
            const priorPrice = Number.isFinite(priorPriceStored) && priorPriceStored > 0
              ? priorPriceStored
              : priorTokenAmount > 0 && priorQuoteAmount > 0
                ? (priorQuoteAmount / priorTokenAmount) *
                  (Number.isFinite(priorQuoteUsdPrice) && priorQuoteUsdPrice > 0 ? priorQuoteUsdPrice : 0)
                : 0;
            const buys = recentTrades.filter((trade) => trade.side === "BUY");
            const sells = recentTrades.filter((trade) => trade.side === "SELL");
            const buyVolume24h = buys.reduce((sum, trade) => sum + trade.volume, 0);
            const sellVolume24h = sells.reduce((sum, trade) => sum + trade.volume, 0);

            return Response.json({
              success: true,
              source: "KuboFun verified on-chain trade index",
              network: "Starknet Mainnet",
              token: tokenAddress,
              quoteAsset: quoteSymbol,
              poolId: null,
              positionId: pool.id ?? null,
              twapExtension: extensionAddress,
              currentPrice: indexedCurrentPrice,
              currentPriceQuote: indexedCurrentPriceQuote,
              quoteUsdPrice: indexedQuoteUsdPrice,
              priceCurrency: "USD",
              liquidityUsd: null,
              volume24h: buyVolume24h + sellVolume24h,
              priceChange24h:
                recentTrades.length > 0 && priorPrice > 0
                  ? ((indexedCurrentPrice / priorPrice) - 1) * 100
                  : null,
              tradeCount: recentTrades.length,
              buyVolume24h,
              sellVolume24h,
              buys24h: buys.length,
              sells24h: sells.length,
              trades: recentTrades
                .slice()
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, 100)
                .map((trade) => ({
                  side: trade.side,
                  tokenAmount: trade.tokenAmount,
                  quoteAmount: trade.quoteAmount,
                  timestamp: trade.timestamp,
                  transactionHash: trade.transactionHash,
                  trader: trade.trader,
                })),
              candles: indexedCandles,
              chartInterval: effectiveInterval,
              historyError: null,
              historySource: "KuboFun verified on-chain trade index",
            }, {
              headers: { "Cache-Control": "no-store" },
            });
          }
        }
      } catch {
        // The external Ekubo history fallback below remains available.
      }
    }

    const ohlcUrl = new URL(
      `https://prod-api.ekubo.org/price/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/ohlc`,
    );
    ohlcUrl.searchParams.set("interval", String(effectiveInterval));
    ohlcUrl.searchParams.set("start", String(start));
    ohlcUrl.searchParams.set("end", String(end));

    const eventsUrl = `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`;
    const olderUrl = new URL(ohlcUrl.toString());
    olderUrl.searchParams.set("interval", "3600");
    olderUrl.searchParams.set("start", String(end - 96 * 3600 - 2 * 3600));
    olderUrl.searchParams.set("end", String(end));

    // Independent market-data requests run together instead of serially.
    const [pricesResult, historyResult, eventsResult, olderResult] = await Promise.allSettled([
      Promise.resolve(marketPrices),
      getOptionalJson(ohlcUrl.toString(), "Ekubo pair OHLC history"),
      getOptionalJson(eventsUrl, "Ekubo KuboFun pool swap events"),
      getOptionalJson(olderUrl.toString(), "Ekubo earlier price history"),
    ]);

    if (pricesResult.status === "rejected") throw pricesResult.reason;
    const quoteUsdPrice = getUsdPrice(pricesResult.value, quoteAddress);
    if (!quoteUsdPrice) {
      throw new Error(
        `${quoteSymbol}/USD price is unavailable from Ekubo market data.`,
      );
    }

    const priceScale = 10 ** (tokenDecimals - quoteDecimals) * quoteUsdPrice;
    const currentPrice = sqrtRatio * sqrtRatio * priceScale;
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
      throw new Error("Ekubo returned an invalid current token price.");
    }

    // Historical candles are pair-level OHLC. Current price and pool
    // verification above are from the exact KuboFun factory pool.
    let candles: Array<{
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
    }> = [];

    let historyError: string | null = null;

    try {
      if (historyResult.status === "rejected") throw historyResult.reason;
      const history = historyResult.value;
      if (!history) throw new Error("Ekubo pair OHLC history is temporarily unavailable.");

      candles = (Array.isArray(history.data) ? history.data : [])
        .map((item: any) => {
          const time = toTimestamp(item.start);
          const quoteVolumeRaw = BigInt(
            item.volume_quote ?? "0",
          );
          const quoteVolume =
            Number(quoteVolumeRaw) / 10 ** quoteDecimals;

          return {
            time,
            open: Number(item.open) * priceScale,
            high: Number(item.high) * priceScale,
            low: Number(item.low) * priceScale,
            close: Number(item.close) * priceScale,
            volume: quoteVolume * quoteUsdPrice,
            trades: Number(item.swap_count ?? 0),
            buyVolume: 0,
            sellVolume: 0,
            buys: 0,
            sells: 0,
          };
        })
        .filter(
          (item: any) =>
            item.time > 0 &&
            [item.open, item.high, item.low, item.close].every(
              (value: number) =>
                Number.isFinite(value) && value > 0,
            ),
        )
        .sort((a: any, b: any) => a.time - b.time);
    } catch (error) {
      historyError =
        error instanceof Error
          ? error.message
          : "Ekubo candle history is temporarily unavailable.";
    }

    // If Ekubo's OHLC endpoint is unavailable, reconstruct candles from
    // the exact pool's swap events. This keeps the chart useful without
    // mixing in other pools or inventing prices.
    if (candles.length === 0 && eventsResult.status === "fulfilled" && eventsResult.value) {
      const events: EkuboEvent[] = Array.isArray(eventsResult.value.data)
        ? [...eventsResult.value.data]
        : [];
      const candleMap = new Map<number, (typeof candles)[number]>();

      events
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
            if (timestamp < start || timestamp > end) return;

            const deltaToken = BigInt(event.delta0);
            const deltaQuote = BigInt(event.delta1);
            if (
              deltaToken === 0n ||
              deltaQuote === 0n ||
              (deltaToken < 0n) === (deltaQuote < 0n)
            ) return;

            const tokenAmount = Number(deltaToken < 0n ? -deltaToken : deltaToken) / 10 ** tokenDecimals;
            const quoteAmount = Number(deltaQuote < 0n ? -deltaQuote : deltaQuote) / 10 ** quoteDecimals;
            if (!(tokenAmount > 0) || !(quoteAmount > 0)) return;

            const price = (quoteAmount / tokenAmount) * priceScale;
            const volume = quoteAmount * quoteUsdPrice;
            if (![price, volume].every(Number.isFinite) || price <= 0 || volume < 0) return;

            const bucketTime = Math.floor(timestamp / effectiveInterval) * effectiveInterval;
            const existing = candleMap.get(bucketTime);
            const isBuy = deltaToken < 0n;
            if (existing) {
              existing.high = Math.max(existing.high, price);
              existing.low = Math.min(existing.low, price);
              existing.close = price;
              existing.volume += volume;
              existing.trades += 1;
              if (isBuy) {
                existing.buys += 1;
                existing.buyVolume += volume;
              } else {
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
                volume,
                trades: 1,
                buyVolume: isBuy ? volume : 0,
                sellVolume: isBuy ? 0 : volume,
                buys: isBuy ? 1 : 0,
                sells: isBuy ? 0 : 1,
              });
            }
          } catch {
            // Ignore malformed or unrelated swap events.
          }
        });

      candles = [...candleMap.values()].sort((a, b) => a.time - b.time);
      if (candles.length > 0) {
        historyError = "Ekubo OHLC history was unavailable; candles were reconstructed from exact-pool swap events.";
      }
    }

    // Use the same exact pool filters as the working KuboFun trade-history API.
    // This keeps buy/sell statistics restricted to KuboFun's factory pool.
    let buys24h = 0;
    let sells24h = 0;
    let buyVolume24h = 0;
    let sellVolume24h = 0;
    let exactPoolTradeCount24h = 0;

    try {
      if (eventsResult.status === "rejected") throw eventsResult.reason;
      const eventResponse = eventsResult.value;
      if (!eventResponse) throw new Error("Ekubo KuboFun pool swap events are temporarily unavailable.");

      const events: EkuboEvent[] = Array.isArray(eventResponse.data)
        ? eventResponse.data
        : [];

      for (const event of events) {
        if (event.type !== 0) continue;

        try {
          const isExactPool =
            normalizeAddress(event.core_address) ===
              normalizeAddress(network.ekuboCore) &&
            BigInt(event.extension) === BigInt(extensionAddress) &&
            BigInt(event.fee) === KUBO_POOL_FEE_1_PERCENT &&
            Number(BigInt(event.tick_spacing)) === 1;

          if (!isExactPool) continue;

          const timestamp = toTimestamp(event.timestamp);
          if (timestamp < end - 86_400 || timestamp > end) continue;

          const deltaToken = BigInt(event.delta0);
          const deltaQuote = BigInt(event.delta1);

          if (
            deltaToken === 0n ||
            deltaQuote === 0n ||
            (deltaToken < 0n) === (deltaQuote < 0n)
          ) {
            continue;
          }

          const quoteAmountUsd =
            (Number(
              deltaQuote < 0n ? -deltaQuote : deltaQuote,
            ) /
              10 ** quoteDecimals) *
            quoteUsdPrice;

          exactPoolTradeCount24h++;

          if (deltaToken < 0n) {
            buys24h++;
            buyVolume24h += quoteAmountUsd;
          } else {
            sells24h++;
            sellVolume24h += quoteAmountUsd;
          }
        } catch {
          // Ignore malformed or unrelated indexed events.
        }
      }
    } catch {
      // Price and OHLC data remain usable if the events endpoint is unavailable.
    }

    const volume24h = candles
      .filter((candle) => candle.time >= end - 86_400)
      .reduce((total, candle) => total + candle.volume, 0);

    // The 24h change compares with the last trade made before 24 hours ago,
    // which needs older history than the chart window holds.
    let baseline: { close: number } | null = null;
    try {
      if (olderResult.status === "rejected") throw olderResult.reason;
      const older = olderResult.value;
      if (!older) throw new Error("Ekubo earlier price history is temporarily unavailable.");
      const last = (Array.isArray(older.data) ? older.data : [])
        .map((item: any) => ({ time: toTimestamp(item.start), close: Number(item.close) * priceScale }))
        .filter((item: any) => item.time > 0 && item.time <= end - 86_400 && item.close > 0)
        .sort((a: any, b: any) => a.time - b.time)
        .pop();
      baseline = last ?? null;
    } catch {
      // Without earlier history the change is left blank.
    }

    const priceChange24h =
      baseline && baseline.close > 0
        ? ((currentPrice / baseline.close) - 1) * 100
        : null;

    return Response.json(
      {
        success: true,
        source: "Ekubo verified KuboFun pool state and pair OHLC",
        network: "Starknet Mainnet",
        token: tokenAddress,
        quoteAsset: quoteSymbol,
        poolId: null,
        positionId: pool.id ?? null,
        twapExtension: extensionAddress,
        currentPrice,
        currentPriceQuote:
          sqrtRatio *
          sqrtRatio *
          10 ** (tokenDecimals - quoteDecimals),
        quoteUsdPrice,
        priceCurrency: "USD",
        liquidityUsd: null,
        volume24h,
        priceChange24h,
        tradeCount:
          exactPoolTradeCount24h ||
          candles
            .filter((candle) => candle.time >= end - 86_400)
            .reduce((total, candle) => total + candle.trades, 0),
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
