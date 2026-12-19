type DexPair = {
  chainId?: string;
  baseToken?: { address?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
};

function normalizeAddress(value: string) {
  try { return `0x${BigInt(value).toString(16)}`.toLowerCase(); }
  catch { return ""; }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const addresses = Array.from(new Set(
      (Array.isArray(body?.addresses) ? body.addresses : [])
        .filter((value: unknown): value is string => typeof value === "string")
        .map(normalizeAddress)
        .filter(Boolean)
    )).slice(0, 180);

    const prices: Record<string, number> = {};
    for (let offset = 0; offset < addresses.length; offset += 30) {
      const batch = addresses.slice(offset, offset + 30);
      const response = await fetch(
        `https://api.dexscreener.com/tokens/v1/starknet/${batch.map((address) => encodeURIComponent(String(address))).join(",")}`,
        { headers: { Accept: "application/json" }, next: { revalidate: 30 } }
      );
      if (!response.ok) continue;
      const pairs: DexPair[] = await response.json();
      const liquidityByAddress = new Map<string, number>();
      for (const pair of Array.isArray(pairs) ? pairs : []) {
        if (pair.chainId?.toLowerCase() !== "starknet") continue;
        const address = normalizeAddress(String(pair.baseToken?.address || ""));
        const price = Number(pair.priceUsd);
        const liquidity = Number(pair.liquidity?.usd || 0);
        if (!address || !Number.isFinite(price) || price <= 0) continue;
        if (liquidity >= (liquidityByAddress.get(address) ?? -1)) {
          liquidityByAddress.set(address, liquidity);
          prices[address] = price;
        }
      }
    }
    return Response.json({ success: true, prices });
  } catch (error) {
    console.error("Portfolio token price lookup failed:", error);
    return Response.json({ success: false, error: "Could not retrieve token prices.", prices: {} }, { status: 200 });
  }
}
