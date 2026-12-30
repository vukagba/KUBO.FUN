
type DexPair = {
  chainId: string;
  dexId: string;
  url: string;
  pairAddress: string;
  baseToken: {
    address: string;
    name: string;
    symbol: string;
  };
  quoteToken: {
    address: string;
    name: string;
    symbol: string;
  };
  priceNative?: string;
  priceUsd?: string;
  txns?: {
    h24?: {
      buys?: number;
      sells?: number;
    };
  };
  volume?: {
    h24?: number;
  };
  priceChange?: {
    h24?: number;
  };
  liquidity?: {
    usd?: number;
    base?: number;
    quote?: number;
  };
  fdv?: number;
  marketCap?: number;
};

function normalizeAddress(address: string) {
  return address.toLowerCase().replace(/^0x0+/, "0x");
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  try {
    const { searchParams } = requestUrl;
    const address = searchParams.get("address");
    const queryText = searchParams.get("q")?.trim();

    if (queryText) {
      if (queryText.length < 2) {
        return Response.json({ success: true, found: false, source: "DEX Screener", message: "Enter at least 2 characters." });
      }

      const searchResponse = await fetch(
        `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(queryText)}`,
        { headers: { Accept: "application/json" }, next: { revalidate: 30 } }
      );

      if (!searchResponse.ok) {
        return Response.json({ success: false, found: false, source: "DEX Screener", error: `DEX Screener returned status ${searchResponse.status}.` }, { status: searchResponse.status });
      }

      const searchData = await searchResponse.json();
      const matches: DexPair[] = (Array.isArray(searchData.pairs) ? searchData.pairs : [])
        .filter((pair: DexPair) => {
          if (pair.chainId?.toLowerCase() !== "starknet") return false;
          const q = queryText.toLowerCase();
          return pair.baseToken?.name?.toLowerCase().includes(q) ||
            pair.baseToken?.symbol?.toLowerCase().includes(q) ||
            pair.quoteToken?.name?.toLowerCase().includes(q) ||
            pair.quoteToken?.symbol?.toLowerCase().includes(q);
        })
        .sort((a: DexPair, b: DexPair) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));

      if (!matches.length) {
        return Response.json({ success: true, found: false, source: "DEX Screener", query: queryText, message: "No matching Starknet token found." });
      }

      const main = matches[0];
      const q = queryText.toLowerCase();
      const tokenMatchesQuery = (token: DexPair["baseToken"]) =>
        token.name?.toLowerCase().includes(q) ||
        token.symbol?.toLowerCase().includes(q);
      const token = tokenMatchesQuery(main.baseToken)
        ? main.baseToken
        : main.quoteToken;
      const address = token.address;
      return Response.json({
        success: true,
        found: true,
        source: "DEX Screener",
        network: "Starknet",
        query: queryText,
        tokenAddress: address,
        token,
        priceUsd: Number(main.priceUsd ?? 0),
        priceNative: Number(main.priceNative ?? 0),
        fdv: main.fdv ?? null,
        marketCap: main.marketCap ?? null,
        priceChange24h: main.priceChange?.h24 ?? null,
        volume24h: main.volume?.h24 ?? 0,
        liquidityUsd: main.liquidity?.usd ?? 0,
        mainPool: { dex: main.dexId, pairAddress: main.pairAddress, url: main.url, liquidityUsd: main.liquidity?.usd ?? null },
        poolCount: matches.length,
        pools: matches.slice(0, 10).map((pair) => ({
          dex: pair.dexId, pairAddress: pair.pairAddress, url: pair.url,
          baseToken: pair.baseToken, quoteToken: pair.quoteToken,
          priceUsd: pair.priceUsd ? Number(pair.priceUsd) : null,
          volume24h: pair.volume?.h24 ?? 0,
          liquidityUsd: pair.liquidity?.usd ?? 0,
        })),
      });
    }


    if (!address || !/^0x[0-9a-fA-F]{1,64}$/.test(address)) {
      return Response.json(
        { success: false, error: "A valid token address is required." },
        { status: 400 }
      );
    }

    const tokenAddress = normalizeAddress(address);
    // Dex Screener indexes Starknet contract addresses in 32-byte padded form.
    // KuboFun pages may provide the same felt without leading zeroes.
    const dexAddress = `0x${address.slice(2).padStart(64, "0")}`;

    const apiUrl =
      `https://api.dexscreener.com/token-pairs/v1/starknet/${encodeURIComponent(dexAddress)}`;

    const response = await fetch(apiUrl, {
      headers: { Accept: "application/json" },
      next: { revalidate: 30 },
    });

    if (!response.ok) {
      return Response.json(
        {
          success: false,
          source: "DEX Screener",
          error: `DEX Screener returned status ${response.status}.`,
        },
        { status: response.status }
      );
    }

    const data: DexPair[] = await response.json();

    const matchingPairs = (Array.isArray(data) ? data : []).filter(
      (pair) =>
        normalizeAddress(pair.baseToken.address) === tokenAddress ||
        normalizeAddress(pair.quoteToken.address) === tokenAddress
    );

    const uniquePairs = Array.from(
      new Map(
        matchingPairs.map((pair) => [
          pair.pairAddress.toLowerCase(),
          pair,
        ])
      ).values()
    );

    if (uniquePairs.length === 0) {
      return Response.json({
        success: true,
        found: false,
        source: "DEX Screener",
        tokenAddress: address,
        message: "No DEX Screener pools found for this token.",
        pools: [],
      });
    }

    const mainPool = [...uniquePairs].sort(
      (a, b) =>
        (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0)
    )[0];

    const token =
      normalizeAddress(mainPool.baseToken.address) === tokenAddress
        ? mainPool.baseToken
        : mainPool.quoteToken;

    const totalVolume24h = uniquePairs.reduce(
      (total, pair) => total + (pair.volume?.h24 ?? 0),
      0
    );

    const totalLiquidityUsd = uniquePairs.reduce(
      (total, pair) => total + (pair.liquidity?.usd ?? 0),
      0
    );

    const totalBuys24h = uniquePairs.reduce(
      (total, pair) => total + (pair.txns?.h24?.buys ?? 0),
      0
    );

    const totalSells24h = uniquePairs.reduce(
      (total, pair) => total + (pair.txns?.h24?.sells ?? 0),
      0
    );

    return Response.json({
      success: true,
      found: true,
      source: "DEX Screener",
      network: "Starknet",
      tokenAddress: address,
      token,

      priceUsd: Number(mainPool.priceUsd ?? 0),
      priceNative: Number(mainPool.priceNative ?? 0),
      fdv: mainPool.fdv ?? null,
      marketCap: mainPool.marketCap ?? null,
      priceChange24h: mainPool.priceChange?.h24 ?? null,

      volume24h: totalVolume24h,
      liquidityUsd: totalLiquidityUsd,
      buys24h: totalBuys24h,
      sells24h: totalSells24h,

      mainPool: {
        dex: mainPool.dexId,
        pairAddress: mainPool.pairAddress,
        url: mainPool.url,
        liquidityUsd: mainPool.liquidity?.usd ?? null,
      },

      poolCount: uniquePairs.length,

      pools: uniquePairs.map((pair) => ({
        dex: pair.dexId,
        pairAddress: pair.pairAddress,
        url: pair.url,
        baseToken: pair.baseToken,
        quoteToken: pair.quoteToken,
        priceUsd: pair.priceUsd
          ? Number(pair.priceUsd)
          : null,
        volume24h: pair.volume?.h24 ?? 0,
        liquidityUsd: pair.liquidity?.usd ?? 0,
        buys24h: pair.txns?.h24?.buys ?? 0,
        sells24h: pair.txns?.h24?.sells ?? 0,
      })),
    });
  } catch (error) {
    console.error("DEX Screener API error:", error);

    return Response.json(
      {
        success: false,
        source: "DEX Screener",
        error: "Unable to fetch token data from DEX Screener.",
      },
      { status: 500 }
    );
  }
}
