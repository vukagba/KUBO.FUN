import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

export const maxDuration = 30;

const CHAIN_ID = "23448594291968334";
const Q128 = 2 ** 128;
const QUOTES = [
  { symbol: "STRK", decimals: 18 },
  { symbol: "USDC", decimals: 6 },
] as const;

type Candle = {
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

function normalizeAddress(value: string) {
  try {
    return `0x${BigInt(value).toString(16)}`;
  } catch {
    return "";
  }
}

function toTimestamp(value: string | number) {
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

async function getJson(url: string, stage: string) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`${stage} returned HTTP ${response.status}.`);
  const body = await response.json();
  if (!body || body.error || body.status >= 400) {
    throw new Error(`${stage} returned invalid market data.`);
  }
  return body;
}

function getUsdPrice(prices: Record<string, unknown>, address: string) {
  const entry = Object.entries(prices ?? {}).find(
    ([key]) => normalizeAddress(key) === normalizeAddress(address),
  );
  const value = Number(entry?.[1]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const tokenInput = searchParams.get("token") ?? "";
    const intervalInput = Number(searchParams.get("interval") ?? "300");

    if (!/^0x[0-9a-fA-F]{1,64}$/.test(tokenInput) || BigInt(tokenInput) === 0n) {
      return Response.json({ success: false, error: "A valid token address is required." }, { status: 400 });
    }
    if (!Number.isSafeInteger(intervalInput) || intervalInput < 60 || intervalInput > 86_400) {
      return Response.json({ success: false, error: "Invalid chart interval." }, { status: 400 });
    }

    const network = KUBO_CHAIN_CONFIG.mainnet;
    const tokenAddress = normalizeAddress(tokenInput);
    const [tokensData, prices] = await Promise.all([
      getJson(`https://prod-api.ekubo.org/tokens?chainId=${CHAIN_ID}&pageSize=1000&includePrices=true&minVisibilityPriority=-100`, "Ekubo token registry"),
      getJson(`https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`, "Ekubo token prices"),
    ]);

    const tokens = Array.isArray(tokensData) ? tokensData : Array.isArray(tokensData?.tokens) ? tokensData.tokens : [];
    const token = tokens.find((item: any) => normalizeAddress(String(item.address ?? "")) === tokenAddress);
    if (!token) {
      return Response.json({
        success: false,
        error: "This token has no indexed Ekubo market data yet. No synthetic candles were created.",
      }, { status: 404 });
    }

    const tokenDecimals = Number(token.decimals);
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      throw new Error("The token's indexed decimals are unavailable.");
    }

    const quoteCandidates = QUOTES.map((quote) => ({
      ...quote,
      address: normalizeAddress(quote.symbol === "STRK" ? network.strk : network.usdc),
      usdPrice: getUsdPrice(prices, quote.symbol === "STRK" ? network.strk : network.usdc),
    })).filter((quote) => quote.address && quote.address !== tokenAddress && quote.usdPrice > 0);

    const end = Math.floor(Date.now() / 60_000) * 60;
    const effectiveInterval = Math.max(intervalInput, 900);
    const historyRange = Math.max(effectiveInterval * 96, 86_400) + effectiveInterval * 2;
    const start = end - historyRange;

    let selected: {
      quote: (typeof quoteCandidates)[number];
      token0: string;
      token1: string;
      tokenIsToken0: boolean;
      sqrtRatio: number;
    } | null = null;
    let bestLiquidityUsd = 0;

    for (const quote of quoteCandidates) {
      const tokenIsToken0 = BigInt(tokenAddress) < BigInt(quote.address);
      const token0 = tokenIsToken0 ? tokenAddress : quote.address;
      const token1 = tokenIsToken0 ? quote.address : tokenAddress;
      const positionsUrl = new URL(
        `https://prod-api.ekubo.org/pair/${CHAIN_ID}/${token0}/${token1}/positions`,
      );
      positionsUrl.searchParams.set("coreAddress", network.ekuboCore);
      let positionsResponse: any;
      try {
        positionsResponse = await getJson(positionsUrl.toString(), "Ekubo pair lookup");
      } catch {
        continue;
      }
      const positions = Array.isArray(positionsResponse.data) ? positionsResponse.data : [];

      for (const position of positions) {
        try {
          const key = position.pool_key;
          const state = position.pool_state;
          if (
            normalizeAddress(String(key?.token0 ?? "")) !== token0 ||
            normalizeAddress(String(key?.token1 ?? "")) !== token1 ||
            !state?.sqrt_ratio ||
            BigInt(state.sqrt_ratio) <= 0n
          ) continue;
          const liquidity = Number(BigInt(position.liquidity ?? state.liquidity ?? "0"));
          const sqrtRatio = Number(BigInt(state.sqrt_ratio)) / Q128;
          if (!Number.isFinite(liquidity) || liquidity <= 0 || !Number.isFinite(sqrtRatio) || sqrtRatio <= 0) continue;
          // Estimate comparable USD depth from the quote-token side of each pool.
          const quoteReserveRaw = tokenIsToken0 ? liquidity * sqrtRatio : liquidity / sqrtRatio;
          const liquidityUsd = quoteReserveRaw / 10 ** quote.decimals * quote.usdPrice;
          if (!Number.isFinite(liquidityUsd) || liquidityUsd <= bestLiquidityUsd) continue;
          bestLiquidityUsd = liquidityUsd;
          selected = { quote, token0, token1, tokenIsToken0, sqrtRatio };
        } catch {
          // Ignore malformed or unrelated Ekubo positions.
        }
      }
    }

    if (!selected) {
      return Response.json({
        success: false,
        error: "No STRK or USDC Ekubo pool is indexed for this token. No synthetic candles were created.",
      }, { status: 404 });
    }

    const quoteDecimals = selected.quote.decimals;
    // Ekubo's raw pair ratio is token1/token0, so decimal scaling follows
    // the canonical pool order rather than always following the requested token.
    const ratioScale = selected.tokenIsToken0
      ? 10 ** (tokenDecimals - quoteDecimals)
      : 10 ** (quoteDecimals - tokenDecimals);
    const ratio = selected.sqrtRatio * selected.sqrtRatio * ratioScale;
    const currentPrice = selected.tokenIsToken0
      ? ratio * selected.quote.usdPrice
      : selected.quote.usdPrice / ratio;

    if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
      throw new Error("Ekubo returned an invalid current token price.");
    }

    const ohlcUrl = new URL(
      `https://prod-api.ekubo.org/price/${CHAIN_ID}/${selected.token0}/${selected.token1}/ohlc`,
    );
    ohlcUrl.searchParams.set("interval", String(effectiveInterval));
    ohlcUrl.searchParams.set("start", String(start));
    ohlcUrl.searchParams.set("end", String(end));

    const history = await getJson(ohlcUrl.toString(), "Ekubo OHLC history");
    const rawCandles = Array.isArray(history.data) ? history.data : [];
    const candles: Candle[] = rawCandles.map((item: any) => {
      const rawOpen = Number(item.open);
      const rawHigh = Number(item.high);
      const rawLow = Number(item.low);
      const rawClose = Number(item.close);
      const convert = (value: number) => selected!.tokenIsToken0
        ? value * ratioScale * selected!.quote.usdPrice
        : selected!.quote.usdPrice / (value * ratioScale);
      const open = convert(rawOpen);
      const high = selected!.tokenIsToken0 ? convert(rawHigh) : convert(rawLow);
      const low = selected!.tokenIsToken0 ? convert(rawLow) : convert(rawHigh);
      const close = convert(rawClose);
      let volume = 0;
      try {
        const rawVolume = BigInt(
          selected!.tokenIsToken0
            ? String(item.volume_quote ?? "0")
            : String(item.volume_base ?? "0"),
        );
        volume = Number(rawVolume) / 10 ** quoteDecimals * selected!.quote.usdPrice;
      } catch {
        volume = 0;
      }
      return {
        time: toTimestamp(item.start),
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
        trades: Math.max(0, Number(item.swap_count ?? 0) || 0),
        buyVolume: 0,
        sellVolume: 0,
        buys: 0,
        sells: 0,
      };
    }).filter((candle: Candle) =>
      candle.time > 0 &&
      [candle.open, candle.high, candle.low, candle.close].every((value) => Number.isFinite(value) && value > 0),
    ).sort((a: Candle, b: Candle) => a.time - b.time);

    const volume24h = candles
      .filter((candle) => candle.time >= end - 86_400)
      .reduce((sum, candle) => sum + candle.volume, 0);
    const tradeCount = candles
      .filter((candle) => candle.time >= end - 86_400)
      .reduce((sum, candle) => sum + candle.trades, 0);
    const baselineCandles = candles.filter((candle) => candle.time <= end - 86_400);
    const baseline = baselineCandles.length
      ? baselineCandles[baselineCandles.length - 1].close
      : null;
    const priceChange24h = baseline && baseline > 0
      ? ((currentPrice / baseline) - 1) * 100
      : null;

    return Response.json({
      success: true,
      source: "Ekubo indexed pair OHLC",
      token: tokenAddress,
      quoteAsset: selected.quote.symbol,
      currentPrice,
      priceCurrency: "USD",
      volume24h,
      tradeCount,
      buys24h: 0,
      sells24h: 0,
      buyVolume24h: 0,
      sellVolume24h: 0,
      priceChange24h,
      candles,
      chartInterval: effectiveInterval,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Could not load native market chart data.",
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
