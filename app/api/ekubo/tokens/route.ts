type EkuboToken = {
  name: string;
  symbol: string;
  address: string;
  decimals: number;
  logo_url?: string | null;
  total_supply?: number | string | null;
  usd_price?: number | null;
};

const KUBO_ADDRESS = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";

function featuredKubo(): EkuboToken {
  return { name: "KuboFun", symbol: "KUBO", address: KUBO_ADDRESS, decimals: 18, logo_url: "/kubofun-logo-transparent.png" };
}

function getTokenArray(data: any): EkuboToken[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.tokens)) return data.tokens;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

function normalizeTokenAddress(address: string): string {
  try {
    return BigInt(address).toString(16);
  } catch {
    return address.toLowerCase();
  }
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
      return Response.json({
        success: true,
        network: "Starknet Mainnet",
        count: 1,
        tokens: [featuredKubo()],
        warning: "Ekubo token index is temporarily unavailable; showing KUBO only.",
      });
    }

    const data = await response.json();
    const indexedTokens = getTokenArray(data);
    const kuboAddress = KUBO_ADDRESS;
    const kuboAddressKey = normalizeTokenAddress(kuboAddress);
    const kubo = indexedTokens.find(
      (token) => typeof token.address === "string" &&
        normalizeTokenAddress(token.address) === kuboAddressKey,
    );
    const seenAddresses = new Set<string>([kuboAddressKey]);
    const uniqueIndexedTokens = indexedTokens.filter((token) => {
      if (typeof token.address !== "string" || !/^0x[0-9a-f]+$/i.test(token.address)) return false;
      const normalized = normalizeTokenAddress(token.address);
      if (seenAddresses.has(normalized)) return false;
      seenAddresses.add(normalized);
      return true;
    });
    const tokens = [
      {
        ...(kubo ?? {}),
        name: "KuboFun",
        symbol: "KUBO",
        address: kuboAddress,
        decimals: Number(kubo?.decimals ?? 18),
        logo_url: kubo?.logo_url || kubo?.logoUrl || "/kubofun-logo-transparent.png",
      },
      ...uniqueIndexedTokens,
    ];

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      count: tokens.length,
      tokens,
    });
  } catch (error) {
    console.error("Ekubo token API error:", error);

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      count: 1,
      tokens: [featuredKubo()],
      warning: "Ekubo token index is temporarily unavailable; showing KUBO only.",
    });
  }
}
