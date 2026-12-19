
const CHAIN_ID = "23448594291968334";

type EkuboToken = {
  name: string;
  symbol: string;
  address: string;
  decimals: number;
  logo_url?: string | null;
  total_supply?: number | string | null;
  usd_price?: number | null;
};

function normalizeAddress(address: string) {
  return "0x" + address.slice(2).replace(/^0+/, "").toLowerCase();
}

function getTokenArray(data: any): EkuboToken[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.tokens)) return data.tokens;
  return [];
}

export async function GET() {
  try {
    const [tokensResponse, tvlResponse] = await Promise.all([
      fetch(
        `https://prod-api.ekubo.org/tokens?chainId=${CHAIN_ID}&pageSize=1000&includePrices=true`,
        { cache: "no-store" }
      ),
      fetch(
        `https://prod-api.ekubo.org/overview/tvl?chainId=${CHAIN_ID}`,
        { cache: "no-store" }
      ),
    ]);

    if (!tokensResponse.ok || !tvlResponse.ok) {
      throw new Error(
        `Ekubo API request failed. Tokens: ${tokensResponse.status}, TVL: ${tvlResponse.status}`
      );
    }

    const [tokensData, tvlData] = await Promise.all([
      tokensResponse.json(),
      tvlResponse.json(),
    ]);

    const tokens = getTokenArray(tokensData);

    const tvlTokens = Array.isArray(tvlData.tvlByToken)
      ? tvlData.tvlByToken
      : [];

    const liquidityMap = new Map<string, bigint>();

    for (const item of tvlTokens) {
      if (!item?.token || item.balance == null) continue;

      try {
        const key = normalizeAddress(String(item.token));
        const balance = BigInt(String(item.balance));

        liquidityMap.set(
          key,
          (liquidityMap.get(key) || BigInt(0)) + balance
        );
      } catch {
        continue;
      }
    }

    const liquidity = tokens.map((token) => {
      const rawBalance =
        liquidityMap.get(normalizeAddress(token.address)) || BigInt(0);

      let liquidityToken: number | null = null;
      let liquidityUsd: number | null = null;

      const decimals = Number(token.decimals);

      if (
        Number.isInteger(decimals) &&
        decimals >= 0 &&
        decimals <= 255
      ) {
        liquidityToken =
          Number(rawBalance) / Math.pow(10, decimals);

        if (
          token.usd_price != null &&
          Number.isFinite(Number(token.usd_price))
        ) {
          liquidityUsd =
            liquidityToken * Number(token.usd_price);
        }
      }

      return {
        ...token,
        liquidityRaw: rawBalance.toString(),
        liquidityToken,
        liquidityUsd:
          liquidityUsd != null && Number.isFinite(liquidityUsd)
            ? liquidityUsd
            : null,
      };
    });

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      source: "Ekubo",
      totalTvlUsd: tvlData.totals?.tvlUsd ?? null,
      count: liquidity.length,
      tokens: liquidity,
    });
  } catch (error) {
    return Response.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unable to load Ekubo liquidity.",
      },
      { status: 500 }
    );
  }
}
