import { connection } from "next/server";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";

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
  const response = await fetch(url, {
    cache: "no-store",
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
  extensionAddress: string,
) {
  try {
    const token0 = normalizeAddress(key.token0);
    const token1 = normalizeAddress(key.token1);
    const token = normalizeAddress(tokenAddress);
    const quote = normalizeAddress(quoteAddress);
    const correctPair =
      (token0 === token && token1 === quote) ||
      (token0 === quote && token1 === token);
    return (
      correctPair &&
      BigInt(key.fee) === KUBO_POOL_FEE_1_PERCENT &&
      Number(BigInt(key.tick_spacing)) === 1 &&
      BigInt(key.extension) === BigInt(extensionAddress)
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

    const factoryAddress =
      process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      "";

    if (!factoryAddress) {
      throw new Error("KuboFun factory address is not configured.");
    }

    const provider = new RpcProvider({ nodeUrl: network.rpcUrl });

    const [extensionResult, decimalsResult] = await Promise.all([
      provider.callContract(
        {
          contractAddress: factoryAddress,
          entrypoint: "get_twap_extension",
          calldata: [],
        },
        "latest",
      ),
      provider.callContract(
        {
          contractAddress: tokenAddress,
          entrypoint: "decimals",
          calldata: [],
        },
        "latest",
      ),
    ]);

    const extensionAddress = normalizeAddress(
      extensionResult[0] ?? "0x0",
    );

    if (BigInt(extensionAddress) === 0n) {
      throw new Error(
        "KuboFun factory did not return a deployed TWAP extension.",
      );
    }

    const tokenDecimals = Number(BigInt(decimalsResult[0] ?? "0"));

    if (
      !Number.isInteger(tokenDecimals) ||
      tokenDecimals < 0 ||
      tokenDecimals > 36
    ) {
      throw new Error(
        "On-chain KuboFun token decimals are invalid or unavailable.",
      );
    }

    // The pair pools endpoint provides the exact pool_id. Request zero
    // minimum TVL so newly launched KuboFun pools are not filtered out.
    const poolsUrl = new URL(
      `https://prod-api.ekubo.org/pair/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/pools`,
    );
    poolsUrl.searchParams.set("coreAddress", network.ekuboCore);
    poolsUrl.searchParams.set("minTvlUsd", "0");
    const poolsResponse = await getJson(
      poolsUrl.toString(),
      "Ekubo KuboFun pool ID lookup",
    );
    const matchingPool = (Array.isArray(poolsResponse.topPools)
      ? poolsResponse.topPools
      : []
    ).find((candidate: any) =>
      BigInt(candidate.fee) === KUBO_POOL_FEE_1_PERCENT &&
      Number(candidate.tick_spacing) === 1 &&
      normalizeAddress(candidate.core_address) === normalizeAddress(network.ekuboCore) &&
      BigInt(candidate.extension) === BigInt(extensionAddress)
    );

    if (!matchingPool?.pool_id) {
      return Response.json(
        {
          success: false,
          error:
            "The KuboFun 1% Ekubo pool has not been indexed for this token and quote asset.",
        },
        { status: 404 },
      );
    }

    // Read the key and live state by the actual pool ID. A position ID is an
    // NFT ID and is never used as a pool ID.
    const poolKeyUrl = new URL(
      `https://prod-api.ekubo.org/poolKeys/${CHAIN_ID}/${network.ekuboCore}/${matchingPool.pool_id}`,
    );
    const poolKeyData = await getJson(
      poolKeyUrl.toString(),
      "Ekubo KuboFun pool state lookup",
    );
    if (
      !isKuboPoolKey(
        poolKeyData.pool_key,
        tokenAddress,
        quoteAddress,
        extensionAddress,
      ) ||
      !poolKeyData.state?.sqrt_ratio ||
      BigInt(poolKeyData.state.sqrt_ratio) <= 0n
    ) {
      throw new Error("Ekubo returned a pool key or state that does not match the verified KuboFun pool.");
    }

    const pool = {
      pool_id: matchingPool.pool_id,
      pool_key: poolKeyData.pool_key,
      pool_state: poolKeyData.state,
    };
    const sqrtRatio =
      Number(BigInt(pool.pool_state.sqrt_ratio)) / Q128;
    const tokenIsToken0 =
      normalizeAddress(pool.pool_key.token0) === normalizeAddress(tokenAddress);

    // Get the current USD price of the quote asset from Ekubo's live price feed.
    const prices = await getJson(
      `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`,
      "Ekubo token USD prices",
    );

    const quoteUsdPrice = getUsdPrice(prices, quoteAddress);

    if (!quoteUsdPrice) {
      throw new Error(
        `${quoteSymbol}/USD price is unavailable from Ekubo market data.`,
      );
    }

    const priceScale =
      10 ** (tokenDecimals - quoteDecimals) * quoteUsdPrice;

    const rawPoolPrice = sqrtRatio * sqrtRatio;
    const currentPrice =
      (tokenIsToken0 ? rawPoolPrice : 1 / rawPoolPrice) * priceScale;

    if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
      throw new Error("Ekubo returned an invalid current token price.");
    }

    const end = Math.floor(Date.now() / 1000);

    // Use Ekubo's pool-level history, not pair-level OHLC. Pair-level
    // candles combine every fee tier and extension and can disagree with
    // the verified KuboFun factory pool's live price.
    const effectiveInterval = intervalInput;
    const historyRange = Math.min(30 * 86_400, effectiveInterval * 1_000);
    const start = end - historyRange;
    const poolHistoryUrl = new URL(
      `https://prod-api.ekubo.org/pools/${CHAIN_ID}/${network.ekuboCore}/${pool.pool_id}/price/history`,
    );
    poolHistoryUrl.searchParams.set("interval", String(effectiveInterval));
    poolHistoryUrl.searchParams.set("start", String(start));
    poolHistoryUrl.searchParams.set("end", String(end));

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
      const history = await getJson(
        poolHistoryUrl.toString(),
        "Ekubo KuboFun pool OHLC history",
      );
      candles = (Array.isArray(history.data) ? history.data : [])
        .map((item: any) => {
          const time = toTimestamp(item.start);
          const quoteVolumeRaw = BigInt(
            tokenIsToken0 ? item.volume1 ?? "0" : item.volume0 ?? "0",
          );
          const quoteVolume =
            Number(quoteVolumeRaw) / 10 ** quoteDecimals;
          return {
            time,
            open: (tokenIsToken0 ? Number(item.open) : 1 / Number(item.open)) * priceScale,
            high: (tokenIsToken0 ? Number(item.high) : 1 / Number(item.low)) * priceScale,
            low: (tokenIsToken0 ? Number(item.low) : 1 / Number(item.high)) * priceScale,
            close: (tokenIsToken0 ? Number(item.close) : 1 / Number(item.close)) * priceScale,
            volume: quoteVolume * quoteUsdPrice,
            trades: Number(item.swap_count ?? 0),
            buyVolume: 0,
            sellVolume: 0,
            buys: 0,
            sells: 0,
          };
        })
        .filter((item: any) =>
          item.time > 0 &&
          [item.open, item.high, item.low, item.close].every(
            (value: number) => Number.isFinite(value) && value > 0,
          ),
        )
        .sort((a: any, b: any) => a.time - b.time);

      // A 1-minute chart cannot contain a full 24-hour window within
      // Ekubo's 1,000-candle API limit. Fetch a separate exact-pool baseline.
      if (effectiveInterval < 87) {
        const baselineUrl = new URL(
          `https://prod-api.ekubo.org/pools/${CHAIN_ID}/${network.ekuboCore}/${pool.pool_id}/price/history`,
        );
        baselineUrl.searchParams.set("interval", "900");
        baselineUrl.searchParams.set("start", String(end - 86_400 - 3_600));
        baselineUrl.searchParams.set("end", String(end));
        const baselineHistory = await getJson(
          baselineUrl.toString(),
          "Ekubo KuboFun 24-hour price baseline",
        );
        const baselineCandles = Array.isArray(baselineHistory.data)
          ? baselineHistory.data
          : [];
        const baseline = baselineCandles
          .map((item: any) => ({
            time: toTimestamp(item.start),
            close: (tokenIsToken0 ? Number(item.close) : 1 / Number(item.close)) * priceScale,
          }))
          .filter((item: any) => item.time > 0 && item.time <= end - 86_400 && item.close > 0)
          .sort((a: any, b: any) => b.time - a.time)[0];
        if (baseline) {
          candles = candles.filter((candle) => candle.time > end - 86_400);
          (candles as any).baselineClose = baseline.close;
        }
      }
    } catch (error) {
      historyError =
        error instanceof Error
          ? error.message
          : "Ekubo pool candle history is temporarily unavailable.";
    }

    // Use the same exact pool filters as the working KuboFun trade-history API.
    // This keeps buy/sell statistics restricted to KuboFun's factory pool.
    let buys24h = 0;
    let sells24h = 0;
    let buyVolume24h = 0;
    let sellVolume24h = 0;
    let exactPoolTradeCount24h = 0;

    try {
      const eventsUrl = new URL(
        `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`,
      );
      eventsUrl.searchParams.set("coreAddress", network.ekuboCore);
      eventsUrl.searchParams.set("poolId", String(pool.pool_id));
      const eventResponse = await getJson(
        eventsUrl.toString(),
        "Ekubo KuboFun pool swap events",
      );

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

          const deltaToken = BigInt(tokenIsToken0 ? event.delta0 : event.delta1);
          const deltaQuote = BigInt(tokenIsToken0 ? event.delta1 : event.delta0);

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

    // Read 24-hour volume and TVL for this exact pool. The pair-level
    // endpoints aggregate unrelated pools and are not suitable here.
    const poolStatsBase = `https://prod-api.ekubo.org/pair/${CHAIN_ID}/${tokenAddress}/${quoteAddress}`;
    const poolStatsParams = new URLSearchParams({
      coreAddress: network.ekuboCore,
      poolId: String(pool.pool_id),
    });
    const [volumeStats, tvlStats] = await Promise.all([
      getJson(`${poolStatsBase}/volume?${poolStatsParams.toString()}`, "Ekubo KuboFun pool volume").catch(() => null),
      getJson(`${poolStatsBase}/tvl?${poolStatsParams.toString()}`, "Ekubo KuboFun pool liquidity").catch(() => null),
    ]);

    const quoteVolumeEntry = (Array.isArray(volumeStats?.volumeByToken_24h)
      ? volumeStats.volumeByToken_24h
      : []
    ).find((item: any) => {
      try {
        return normalizeAddress(item.token) === normalizeAddress(quoteAddress);
      } catch {
        return false;
      }
    });
    const indexedVolume24h = quoteVolumeEntry
      ? (Number(BigInt(String(quoteVolumeEntry.volume))) / 10 ** quoteDecimals) * quoteUsdPrice
      : (tokenIsToken0 ? matchingPool.volume1_24h : matchingPool.volume0_24h) != null
        ? (Number(BigInt(String(tokenIsToken0 ? matchingPool.volume1_24h : matchingPool.volume0_24h))) / 10 ** quoteDecimals) * quoteUsdPrice
        : null;
    const volume24h = indexedVolume24h != null && Number.isFinite(indexedVolume24h)
      ? indexedVolume24h
      : exactPoolTradeCount24h > 0
        ? buyVolume24h + sellVolume24h
        : candles
            .filter((candle) => candle.time >= end - 86_400)
            .reduce((total, candle) => total + candle.volume, 0);

    const tvlByToken = Array.isArray(tvlStats?.tvlByToken) ? tvlStats.tvlByToken : [];
    const readTvlBalance = (assetAddress: string, decimals: number) => {
      const entry = tvlByToken.find((item: any) => {
        try {
          return normalizeAddress(item.token) === normalizeAddress(assetAddress);
        } catch {
          return false;
        }
      });
      return entry?.balance != null
        ? Number(BigInt(String(entry.balance))) / 10 ** decimals
        : 0;
    };
    const tokenTvl = tvlByToken.length > 0
      ? readTvlBalance(tokenAddress, tokenDecimals)
      : Number(BigInt(String(tokenIsToken0 ? matchingPool.tvl0_total ?? "0" : matchingPool.tvl1_total ?? "0"))) / 10 ** tokenDecimals;
    const quoteTvl = tvlByToken.length > 0
      ? readTvlBalance(quoteAddress, quoteDecimals)
      : Number(BigInt(String(tokenIsToken0 ? matchingPool.tvl1_total ?? "0" : matchingPool.tvl0_total ?? "0"))) / 10 ** quoteDecimals;
    const liquidityUsd = tokenTvl * currentPrice + quoteTvl * quoteUsdPrice;

    const candleBaseline = candles.find(
      (candle) => candle.time <= end - 86_400,
    );
    const baselineClose = (candles as any).baselineClose ??
      (candleBaseline && candleBaseline.close > 0 ? candleBaseline.close : null);
    const priceChange24h =
      baselineClose != null && baselineClose > 0
        ? ((currentPrice / baselineClose) - 1) * 100
        : null;

    return Response.json(
      {
        success: true,
        source: "Ekubo verified KuboFun pool state and pool-specific OHLC",
        network: "Starknet Mainnet",
        token: tokenAddress,
        quoteAsset: quoteSymbol,
        poolId: String(pool.pool_id),
        twapExtension: extensionAddress,
        currentPrice,
        currentPriceQuote:
          (tokenIsToken0 ? rawPoolPrice : 1 / rawPoolPrice) *
          10 ** (tokenDecimals - quoteDecimals),
        quoteUsdPrice,
        priceCurrency: "USD",
        liquidityUsd: Number.isFinite(liquidityUsd) ? liquidityUsd : null,
        volume24h,
        priceChange24h,
        tradeCount:
          candles.reduce((total, candle) => total + candle.trades, 0) ||
          exactPoolTradeCount24h,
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
