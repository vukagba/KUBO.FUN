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
    return (
      normalizeAddress(key.token0) === normalizeAddress(tokenAddress) &&
      normalizeAddress(key.token1) === normalizeAddress(quoteAddress) &&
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
      return (
        isKuboPoolKey(
          position.pool_key,
          tokenAddress,
          quoteAddress,
          extensionAddress,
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
    const sqrtRatio =
      Number(BigInt(pool.pool_state.sqrt_ratio)) / Q128;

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

    const currentPrice =
      sqrtRatio * sqrtRatio * priceScale;

    if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
      throw new Error("Ekubo returned an invalid current token price.");
    }

    // Sum the principal token amounts represented by each position in this exact pool.
    // Ekubo ticks use sqrt(1.000001^tick); bounds and liquidity are returned by
    // the pair positions endpoint, so this is pool-specific rather than chain-wide TVL.
    let exactPoolLiquidityUsd = 0;
    let hasLiquidityAmounts = false;
    for (const position of matchingPositions) {
      const lowerTick = Number(position.bounds?.lower);
      const upperTick = Number(position.bounds?.upper);
      const positionLiquidity = Number(BigInt(position.liquidity ?? "0"));
      if (!Number.isFinite(lowerTick) || !Number.isFinite(upperTick) ||
          !Number.isFinite(positionLiquidity) || positionLiquidity <= 0 || lowerTick >= upperTick) continue;

      const sqrtLower = Math.sqrt(Math.pow(1.000001, lowerTick));
      const sqrtUpper = Math.sqrt(Math.pow(1.000001, upperTick));
      let amount0Raw = 0;
      let amount1Raw = 0;
      if (sqrtRatio <= sqrtLower) {
        amount0Raw = positionLiquidity * (sqrtUpper - sqrtLower) / (sqrtLower * sqrtUpper);
      } else if (sqrtRatio >= sqrtUpper) {
        amount1Raw = positionLiquidity * (sqrtUpper - sqrtLower);
      } else {
        amount0Raw = positionLiquidity * (sqrtUpper - sqrtRatio) / (sqrtRatio * sqrtUpper);
        amount1Raw = positionLiquidity * (sqrtRatio - sqrtLower);
      }
      const amount0 = amount0Raw / 10 ** tokenDecimals;
      const amount1 = amount1Raw / 10 ** quoteDecimals;
      const positionValueUsd = amount0 * currentPrice + amount1 * quoteUsdPrice;
      if (Number.isFinite(positionValueUsd) && positionValueUsd >= 0) {
        exactPoolLiquidityUsd += positionValueUsd;
        hasLiquidityAmounts = true;
      }
    }
    if (!hasLiquidityAmounts || !Number.isFinite(exactPoolLiquidityUsd)) exactPoolLiquidityUsd = 0;

    const end = Math.floor(Date.now() / 1000);

    // Ekubo currently rejects 5-minute candles over a 24-hour range.
    // Its finest accepted interval for this range is 15 minutes.
    const effectiveInterval = Math.max(intervalInput, 900);
    // Fetch beyond the 24h boundary so the baseline candle is available
    // even when Ekubo aligns candle starts to its 15-minute interval.
    const historyRange =
      Math.max(effectiveInterval * 96, 86_400) + effectiveInterval * 2;
    const start = end - historyRange;

    const ohlcUrl = new URL(
      `https://prod-api.ekubo.org/price/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/ohlc`,
    );
    ohlcUrl.searchParams.set("interval", String(effectiveInterval));
    ohlcUrl.searchParams.set("start", String(start));
    ohlcUrl.searchParams.set("end", String(end));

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
      const history = await getJson(
        ohlcUrl.toString(),
        "Ekubo pair OHLC history",
      );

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

    // Use the same exact pool filters as the working KuboFun trade-history API.
    // This keeps buy/sell statistics restricted to KuboFun's factory pool.
    let buys24h = 0;
    let sells24h = 0;
    let buyVolume24h = 0;
    let sellVolume24h = 0;
    let exactPoolTradeCount24h = 0;
    const exactPoolTrades: Array<{ timestamp: number; price: number; volumeUsd: number; side: "buy" | "sell" }> = [];

    try {
      const eventsUrl = new URL(
        `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`,
      );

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
          if (timestamp <= 0 || timestamp > end) continue;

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
            (Number(deltaQuote < 0n ? -deltaQuote : deltaQuote) /
              10 ** quoteDecimals) * quoteUsdPrice;
          const tokenAmount =
            Number(deltaToken < 0n ? -deltaToken : deltaToken) /
            10 ** tokenDecimals;
          const tradePrice = tokenAmount > 0 ? quoteAmountUsd / tokenAmount : 0;
          if (!Number.isFinite(tradePrice) || tradePrice <= 0 || !Number.isFinite(quoteAmountUsd)) continue;
          exactPoolTrades.push({ timestamp, price: tradePrice, volumeUsd: quoteAmountUsd, side: deltaToken < 0n ? "buy" : "sell" });

          if (timestamp >= end - 86_400) {
            exactPoolTradeCount24h++;
            if (deltaToken < 0n) {
              buys24h++;
              buyVolume24h += quoteAmountUsd;
            } else {
              sells24h++;
              sellVolume24h += quoteAmountUsd;
            }
          }
        } catch {
          // Ignore malformed or unrelated indexed events.
        }
      }
    } catch {
      // Price and OHLC data remain usable if the events endpoint is unavailable.
    }

    // Use only exact factory-pool swaps for chart candles, volume and price movement.
    // Pair-level OHLC can include other Ekubo pools and would disagree with the live pool price.
    const orderedTrades = [...exactPoolTrades].sort((a, b) => a.timestamp - b.timestamp);
    const candleBuckets = new Map<number, {
      time: number; open: number; high: number; low: number; close: number;
      volume: number; trades: number; buyVolume: number; sellVolume: number; buys: number; sells: number;
    }>();
    for (const trade of orderedTrades) {
      const bucketTime = Math.floor(trade.timestamp / intervalInput) * intervalInput;
      const current = candleBuckets.get(bucketTime);
      if (!current) {
        candleBuckets.set(bucketTime, {
          time: bucketTime, open: trade.price, high: trade.price, low: trade.price, close: trade.price,
          volume: trade.volumeUsd, trades: 1,
          buyVolume: trade.side === "buy" ? trade.volumeUsd : 0,
          sellVolume: trade.side === "sell" ? trade.volumeUsd : 0,
          buys: trade.side === "buy" ? 1 : 0, sells: trade.side === "sell" ? 1 : 0,
        });
      } else {
        current.high = Math.max(current.high, trade.price);
        current.low = Math.min(current.low, trade.price);
        current.close = trade.price;
        current.volume += trade.volumeUsd;
        current.trades += 1;
        if (trade.side === "buy") { current.buyVolume += trade.volumeUsd; current.buys += 1; }
        else { current.sellVolume += trade.volumeUsd; current.sells += 1; }
      }
    }
    candles = [...candleBuckets.values()].sort((a, b) => a.time - b.time);
    if (!orderedTrades.length) candles = [];
    const trades24h = orderedTrades.filter((trade) => trade.timestamp >= end - 86_400 && trade.timestamp <= end);
    const volume24h = trades24h.length ? trades24h.reduce((total, trade) => total + trade.volumeUsd, 0) : null;
    const baselineTrade = [...orderedTrades].reverse().find((trade) => trade.timestamp <= end - 86_400);
    const priceChange24h = baselineTrade && baselineTrade.price > 0
      ? ((currentPrice / baselineTrade.price) - 1) * 100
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
        liquidityUsd: hasLiquidityAmounts ? exactPoolLiquidityUsd : null,
        volume24h,
        priceChange24h,
        tradeCount: exactPoolTradeCount24h,
        buyVolume24h,
        sellVolume24h,
        buys24h,
        sells24h,
        candles,
        chartInterval: effectiveInterval,
        historyError: exactPoolTrades.length ? null : historyError || "No exact factory-pool swap events are currently available.",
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
