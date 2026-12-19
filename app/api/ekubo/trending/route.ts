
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
    const [tokensResponse, volumeResponse] = await Promise.all([
      fetch(
        `https://prod-api.ekubo.org/tokens?chainId=${CHAIN_ID}&pageSize=1000&includePrices=true`,
        { cache: "no-store" }
      ),
      fetch(
        `https://prod-api.ekubo.org/overview/volume?chainId=${CHAIN_ID}`,
        { cache: "no-store" }
      ),
    ]);

    if (!tokensResponse.ok || !volumeResponse.ok) {
      throw new Error(
        `Ekubo API request failed. Tokens: ${tokensResponse.status}, volume: ${volumeResponse.status}`
      );
    }

    const [tokensData, volumeData] = await Promise.all([
      tokensResponse.json(),
      volumeResponse.json(),
    ]);

    const tokens = getTokenArray(tokensData);

    const volumeItems = Array.isArray(volumeData.volumeByToken_24h)
      ? volumeData.volumeByToken_24h
      : [];

    const volumeMap = new Map<string, bigint>();

    for (const item of volumeItems) {
      if (!item?.token || item.volume == null) continue;

      try {
        const key = normalizeAddress(String(item.token));
        const amount = BigInt(String(item.volume));
        volumeMap.set(key, (volumeMap.get(key) || BigInt(0)) + amount);
      } catch {
        continue;
      }
    }

    const trending = tokens
      .map((token) => {
        const rawVolume =
          volumeMap.get(normalizeAddress(token.address)) || BigInt(0);

        let volume24h = 0;
        let volume24hUsd: number | null = null;

        try {
          const decimals = Number(token.decimals);

          if (
            Number.isInteger(decimals) &&
            decimals >= 0 &&
            decimals <= 255
          ) {
            volume24h =
              Number(rawVolume) / Math.pow(10, decimals);

            if (
              token.usd_price != null &&
              Number.isFinite(Number(token.usd_price))
            ) {
              volume24hUsd =
                volume24h * Number(token.usd_price);
            }
          }
        } catch {
          volume24h = 0;
        }

        return {
          ...token,
          volume24hRaw: rawVolume.toString(),
          volume24h,
          volume24hUsd:
            volume24hUsd != null && Number.isFinite(volume24hUsd)
              ? volume24hUsd
              : null,
        };
      })
      .filter((token) => BigInt(token.volume24hRaw) > BigInt(0))
      .sort(
        (a, b) =>
          (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)
      );

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      source: "Ekubo",
      count: trending.length,
      tokens: trending,
    });
  } catch (error) {
    return Response.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unable to load trending tokens.",
      },
      { status: 500 }
    );
  }
}
