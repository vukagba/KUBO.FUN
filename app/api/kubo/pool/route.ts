import { connection } from "next/server";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";

const CHAIN_ID = "23448594291968334";
const Q128 = 2 ** 128;
const STRK_DECIMALS = 18;
const USDC_DECIMALS = 6;

async function getJson(url: string, stage: string) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${stage} returned HTTP ${response.status}`);
  return response.json();
}

function normalizeAddress(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}

function toTimestamp(value: string | number): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0
    ? Math.floor(value > 1e12 ? value / 1000 : value)
    : 0;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return Math.floor(numeric > 1e12 ? numeric / 1000 : numeric);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

export async function GET(request: Request) {
  await connection();

  try {
    const { searchParams } = new URL(request.url);
    const tokenInput = searchParams.get("token") ?? "";
    const quoteSymbol = searchParams.get("quoteAsset")?.toUpperCase() ?? "USDC";
    const intervalInput = Number(searchParams.get("interval") ?? "300");

    if (!/^0x[0-9a-fA-F]{1,64}$/.test(tokenInput) || BigInt(tokenInput) === 0n) {
      return Response.json({ success: false, error: "A valid non-zero token address is required." }, { status: 400 });
    }
    if (!Number.isSafeInteger(intervalInput) || intervalInput < 60 || intervalInput > 86_400) {
      return Response.json({ success: false, error: "Chart interval must be between 60 and 86,400 seconds." }, { status: 400 });
    }
    const tokenAddress = normalizeAddress(tokenInput);
    const interval = intervalInput;
    if (quoteSymbol !== "STRK" && quoteSymbol !== "USDC") {
      return Response.json({ success: false, error: "Unsupported KuboFun quote asset." }, { status: 400 });
    }

    const network = KUBO_CHAIN_CONFIG.mainnet;
    const factoryAddress =
      process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      "";
    if (!factoryAddress) throw new Error("KuboFun factory address is not configured.");
    const provider = new RpcProvider({ nodeUrl: network.rpcUrl });
    const [extensionResult, decimalsResult] = await Promise.all([
      provider.callContract({
        contractAddress: factoryAddress,
        entrypoint: "get_twap_extension",
        calldata: [],
      }, "latest"),
      provider.callContract({
        contractAddress: tokenAddress,
        entrypoint: "decimals",
        calldata: [],
      }, "latest"),
    ]);
    const twapExtensionAddress = normalizeAddress(extensionResult[0] ?? "0x0");
    if (BigInt(twapExtensionAddress) === 0n) {
      throw new Error("KuboFun factory did not return a deployed TWAP extension.");
    }
    const quoteAddress = quoteSymbol === "STRK" ? network.strk : network.usdc;
    const quoteDecimals = quoteSymbol === "STRK" ? STRK_DECIMALS : USDC_DECIMALS;
    const tokenDecimals = Number(BigInt(decimalsResult[0] ?? "0"));
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      throw new Error("On-chain KuboFun token decimals are invalid or unavailable.");
    }

    const expectedFee = KUBO_POOL_FEE_1_PERCENT.toString();
    let pool: any = null;
    let after: string | null = null;
    for (let page = 0; page < 5 && !pool; page++) {
      const pageUrl = new URL(
        `https://prod-api.ekubo.org/poolKeys/${CHAIN_ID}/${network.ekuboCore}`,
      );
      pageUrl.searchParams.set("tokenA", tokenAddress);
      pageUrl.searchParams.set("tokenB", quoteAddress);
      pageUrl.searchParams.set("extension", twapExtensionAddress);
      pageUrl.searchParams.set("limit", "200");
      if (after) pageUrl.searchParams.set("after", after);
      const poolKeys = await getJson(pageUrl.toString(), "Ekubo pool-key lookup");
      pool = (poolKeys.pools ?? []).find((candidate: any) => {
        const key = candidate.pool_key;
        return (
          normalizeAddress(key.token0) === normalizeAddress(tokenAddress) &&
          normalizeAddress(key.token1) === normalizeAddress(quoteAddress) &&
          BigInt(key.fee) === BigInt(expectedFee) &&
          Number(key.tick_spacing) === 1 &&
          BigInt(key.extension) === BigInt(twapExtensionAddress)
        );
      }) ?? null;
      after = poolKeys.next_cursor ?? null;
      if (!pool && !poolKeys.has_more) break;
    }

    if (!pool?.pool_id || !pool.state?.sqrt_ratio) {
      return Response.json(
        { success: false, error: "The KuboFun 1% token0-only Ekubo pool is not indexed yet." },
        { status: 404 },
      );
    }

    let quoteUsdPrice = 1;
    if (quoteSymbol === "STRK") {
      const prices = await getJson(
        `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`,
        "STRK USD price",
      );
      const strkEntry = Object.entries(prices).find(
        ([key]) => normalizeAddress(key) === normalizeAddress(network.strk),
      );
      quoteUsdPrice = strkEntry && Number(strkEntry[1]) > 0 ? Number(strkEntry[1]) : 0;
      if (!quoteUsdPrice) throw new Error("STRK/USD price is unavailable from Ekubo market data.");
    }

    const end = Math.floor(Date.now() / 1000);
    const start = end - Math.max(interval * 180, 86_400);
    // Use the pool-level endpoint, not pair OHLC: pair OHLC aggregates every
    // pool for the token pair and could mix unrelated liquidity into KuboFun's chart.
    const history = await getJson(
      `https://prod-api.ekubo.org/pools/${CHAIN_ID}/${network.ekuboCore}/${BigInt(pool.pool_id).toString()}/price/history?interval=${interval}&start=${start}&end=${end}`,
      "KuboFun pool OHLC history",
    );

    const priceScale = 10 ** (tokenDecimals - quoteDecimals) * quoteUsdPrice;
    const sqrtRatio = Number(BigInt(pool.state.sqrt_ratio)) / Q128;
    const currentPrice = sqrtRatio * sqrtRatio * priceScale;

    // Read TVL for this exact KuboFun pool. Pair-wide liquidity can include
    // unrelated pools for the same token pair, so it is not a valid fallback.
    let liquidityUsd: number | null = null;
    try {
      const tvlUrl = new URL(
        `https://prod-api.ekubo.org/pair/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/tvl`,
      );
      tvlUrl.searchParams.set("coreAddress", network.ekuboCore);
      tvlUrl.searchParams.set("poolId", BigInt(pool.pool_id).toString());
      const tvl = await getJson(tvlUrl.toString(), "KuboFun pool TVL");
      const balances = Array.isArray(tvl.tvlByToken) ? tvl.tvlByToken : [];
      const tokenBalanceRaw = BigInt(
        balances.find((entry: any) => normalizeAddress(entry.token) === normalizeAddress(tokenAddress))?.balance ?? "0",
      );
      const quoteBalanceRaw = BigInt(
        balances.find((entry: any) => normalizeAddress(entry.token) === normalizeAddress(quoteAddress))?.balance ?? "0",
      );
      const tokenBalance = Number(tokenBalanceRaw) / 10 ** tokenDecimals;
      const quoteBalance = Number(quoteBalanceRaw) / 10 ** quoteDecimals;
      const totalUsd = tokenBalance * currentPrice + quoteBalance * quoteUsdPrice;
      if (Number.isFinite(totalUsd) && totalUsd >= 0) liquidityUsd = totalUsd;
    } catch {
      // Keep the chart and price available if TVL indexing is temporarily behind.
      // The UI will show liquidity as unavailable rather than use pair-wide data.
      liquidityUsd = null;
    }

    const candles = (history.data ?? []).map((item: any) => {
      const time = toTimestamp(item.start);
      const quoteVolumeRaw = BigInt(item.volume1 ?? "0");
      const quoteVolume = Number(quoteVolumeRaw) / 10 ** quoteDecimals;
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
    }).filter((item: any) =>
      item.time > 0 &&
      [item.open, item.high, item.low, item.close].every((value: number) => Number.isFinite(value) && value > 0),
    ).sort((left: { time: number }, right: { time: number }) => left.time - right.time);

    const baseline24h = end - 86_400;
    const last24h = candles.filter((item: any) => item.time >= baseline24h);
    const volume24h = last24h.reduce((sum: number, item: any) => sum + item.volume, 0);
    const tradeCount = candles.reduce((sum: number, item: any) => sum + item.trades, 0);
    const baselineCandle = [...candles].reverse().find((item: any) => item.time <= baseline24h);
    const latestCandle = candles[candles.length - 1];
    // Use the last actual pool candle at or before the 24h boundary. If it is
    // older than one interval, report no 24h change rather than invent a baseline.
    const has24hBaseline = Boolean(
      baselineCandle &&
      baselineCandle.time >= baseline24h - interval &&
      latestCandle &&
      baselineCandle.close > 0
    );
    const priceChange24h = has24hBaseline
      ? ((latestCandle.close - baselineCandle.close) / baselineCandle.close) * 100
      : null;

    return Response.json(
      {
        success: true,
        source: "Ekubo pool OHLC (KuboFun pool only)",
        network: "Starknet Mainnet",
        token: normalizeAddress(tokenAddress),
        quoteAsset: quoteSymbol,
        poolId: pool.pool_id,
        twapExtension: twapExtensionAddress,
        currentPrice,
        liquidityUsd,
        volume24h,
        priceChange24h,
        tradeCount,
        buyVolume24h: null,
        sellVolume24h: null,
        buys24h: null,
        sells24h: null,
        candles,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Could not load the KuboFun Ekubo pool." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
