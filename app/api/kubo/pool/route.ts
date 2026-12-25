import { connection } from "next/server";
import { cacheLife } from "next/cache";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { getFactoryTwapExtension } from "@/lib/kubo/pool-cache";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_LAUNCH_CONFIG, KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";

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
      const [pricesResult, eventsResult] = await Promise.allSettled([
        getJson(
          `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`,
          "Ekubo token USD prices",
        ),
        getOptionalJson(
          `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`,
          "Ekubo KuboFun pool swap events",
        ),
      ]);

      if (pricesResult.status === "rejected") throw pricesResult.reason;
      const quoteUsdPrice = getUsdPrice(pricesResult.value, quoteAddress);
      if (!quoteUsdPrice) {
        throw new Error(`${quoteSymbol}/USD price is unavailable from Ekubo market data.`);
      }

      const end = Math.floor(Date.now() / 60) * 60;
      const currentPriceQuote = sqrtRatio * sqrtRatio * 10 ** (tokenDecimals - quoteDecimals);
      const currentPrice = currentPriceQuote * quoteUsdPrice;
      if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
        throw new Error("Ekubo returned an invalid current token price.");
      }

      const events = eventsResult.status === "fulfilled" && Array.isArray(eventsResult.value.data)
        ? eventsResult.value.data as EkuboEvent[]
        : [];
      const historyError = eventsResult.status === "rejected"
        ? eventsResult.reason instanceof Error ? eventsResult.reason.message : "Ekubo swap events are temporarily unavailable."
        : null;
      let buys24h = 0;
      let sells24h = 0;
      let buyVolume24h = 0;
      let sellVolume24h = 0;
      const recentTrades: Array<{
        side: "BUY" | "SELL";
        tokenAmount: string;
        quoteAmount: string;
        timestamp: number;
        transactionHash: string;
        trader: null;
      }> = [];

      for (const event of events) {
        if (event.type !== 0) continue;
        try {
          const exactPool =
            normalizeAddress(event.core_address) === normalizeAddress(network.ekuboCore) &&
            BigInt(event.extension) === BigInt(extensionAddress) &&
            BigInt(event.fee) === KUBO_POOL_FEE_1_PERCENT &&
            Number(BigInt(event.tick_spacing)) === 1;
          if (!exactPool) continue;

          const timestamp = toTimestamp(event.timestamp);
          if (timestamp < end - 86_400 || timestamp > end) continue;

          const deltaToken = BigInt(event.delta0);
          const deltaQuote = BigInt(event.delta1);
          if (
            deltaToken === 0n ||
            deltaQuote === 0n ||
            (deltaToken < 0n) === (deltaQuote < 0n)
          ) continue;

          const tokenAmountRaw = deltaToken < 0n ? -deltaToken : deltaToken;
          const quoteAmountRaw = deltaQuote < 0n ? -deltaQuote : deltaQuote;
          const quoteAmountUsd = Number(quoteAmountRaw) / 10 ** quoteDecimals * quoteUsdPrice;

          if (deltaToken < 0n) {
            buys24h++;
            buyVolume24h += quoteAmountUsd;
          } else {
            sells24h++;
            sellVolume24h += quoteAmountUsd;
          }

          if (event.transaction_hash) {
            recentTrades.push({
              side: deltaToken < 0n ? "BUY" : "SELL",
              tokenAmount: formatUnits(tokenAmountRaw, tokenDecimals),
              quoteAmount: formatUnits(quoteAmountRaw, quoteDecimals),
              timestamp,
              transactionHash: normalizeAddress(event.transaction_hash),
              trader: null,
            });
          }
        } catch {
          // Ignore malformed or unrelated indexed events.
        }
      }

      recentTrades.sort((a, b) => b.timestamp - a.timestamp);
      return Response.json({
        success: true,
        source: "Ekubo verified KuboFun pool summary",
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
        priceChange24h: null,
        tradeCount: buys24h + sells24h,
        buyVolume24h,
        sellVolume24h,
        buys24h,
        sells24h,
        trades: recentTrades.slice(0, 5),
        candles: [],
        historyError,
      }, {
        headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" },
      });
    }

    const end = Math.floor(Date.now() / 60) * 60;

    // Ekubo currently rejects 5-minute candles over a 24-hour range.
    // Its finest accepted interval for this range is 15 minutes.
    const effectiveInterval = Math.max(intervalInput, 900);
    const historyRange =
      Math.max(effectiveInterval * 96, 86_400) + effectiveInterval * 2;
    const start = end - historyRange;

    const ohlcUrl = new URL(
      `https://prod-api.ekubo.org/price/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/ohlc`,
    );
    ohlcUrl.searchParams.set("interval", String(effectiveInterval));
    ohlcUrl.searchParams.set("start", String(start));
    ohlcUrl.searchParams.set("end", String(end));

    const pricesUrl = `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`;
    const eventsUrl = `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`;
    const olderUrl = new URL(ohlcUrl.toString());
    olderUrl.searchParams.set("interval", "3600");
    olderUrl.searchParams.set("start", String(end - 96 * 3600 - 2 * 3600));
    olderUrl.searchParams.set("end", String(end));

    // Independent market-data requests run together instead of serially.
    const [pricesResult, historyResult, eventsResult, olderResult] = await Promise.allSettled([
      getJson(pricesUrl, "Ekubo token USD prices"),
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
