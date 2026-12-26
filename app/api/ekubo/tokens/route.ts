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
    const tokens = getTokenArray(data);

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      count: tokens.length,
      tokens,
    });
  } catch (error) {
    console.error("Ekubo token API request failed:", error instanceof Error ? error.name : "UnknownError");

    return Response.json(
      {
        success: false,
        error: "Could not connect to Ekubo API. Please try again.",
      },
      { status: 500 }
    );
  }
}
