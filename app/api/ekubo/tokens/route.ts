type EkuboToken = {
  name: string;
  symbol: string;
  address: string;
  decimals: number;
  logo_url?: string | null;
  total_supply?: number | string | null;
  usd_price?: number | null;
};

function getTokenArray(data: any): EkuboToken[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.tokens)) return data.tokens;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

export async function GET(request: Request) {
  void request.url;
  try {
    const response = await fetch(
      "https://prod-api.ekubo.org/tokens?chainId=23448594291968334&pageSize=1000&includePrices=true",
      {
        cache: "no-store",
      }
    );

    if (!response.ok) {
      return Response.json(
        { success: false, error: "Could not retrieve Starknet tokens" },
        { status: response.status }
      );
    }

    const data = await response.json();
    const indexedTokens = getTokenArray(data);
    const kuboAddress = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
    const kubo = indexedTokens.find((token) => token.address?.toLowerCase() === kuboAddress);
    const tokens = [
      {
        ...(kubo ?? {}),
        name: "KuboFun",
        symbol: "KUBO",
        address: kuboAddress,
        decimals: Number(kubo?.decimals ?? 18),
      },
      ...indexedTokens.filter((token) => token.address?.toLowerCase() !== kuboAddress),
    ];

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      count: tokens.length,
      tokens,
    });
  } catch (error) {
    console.error("Ekubo token API error:", error);

    return Response.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not connect to Ekubo API",
      },
      { status: 500 }
    );
  }
}
