type LaunchyToken = {
  address?: string;
  name?: string;
  symbol?: string;
  decimals?: number;
  logoImageUrl?: string | null;
  imageUrl?: string | null;
  fdv?: number;
  marketCap?: number;
  priceUsd?: number;
  createdAt?: string;
  created_at?: string;
  deployedAt?: string;
  timestamp?: string | number;
};

function validAddress(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value);
}

function tokenTime(value: unknown): string | null {
  if (value == null) return null;
  const date = typeof value === "number"
    ? new Date(value < 10_000_000_000 ? value * 1000 : value)
    : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function fetchJson(url: string) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    next: { revalidate: 45 },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
  return response.json();
}

export async function GET() {
  try {
    const byAddress = new Map<string, any>();
    let launchyCount = 0;

    // Launchy's newest-first feed is the primary launch discovery source.
    let cursor = "";
    for (let page = 0; page < 5; page++) {
      try {
        const url = new URL("https://starklaunchy.fun/api/ui/tokens");
        url.searchParams.set("sort", "newest");
        url.searchParams.set("status", "all");
        url.searchParams.set("pair", "all");
        if (cursor) url.searchParams.set("cursor", cursor);
        const result = await fetchJson(url.toString());
        const items: LaunchyToken[] = Array.isArray(result.items) ? result.items : [];
        for (const item of items) {
          if (!validAddress(item.address)) continue;
          const key = item.address.toLowerCase();
          const createdAt = tokenTime(item.createdAt ?? item.created_at ?? item.deployedAt ?? item.timestamp);
          byAddress.set(key, {
            name: item.name || "Unknown token",
            symbol: item.symbol || "UNKNOWN",
            address: item.address,
            decimals: Number(item.decimals ?? 18),
            logo_url: item.logoImageUrl || item.imageUrl || null,
            fdv_usd: Number(item.fdv ?? item.marketCap) || null,
            usd_price: Number(item.priceUsd) || null,
            created_at: createdAt,
            source: "Launchy",
            sourceOrder: launchyCount++,
          });
        }
        if (!result.nextCursor || result.nextCursor === cursor) break;
        cursor = String(result.nextCursor);
      } catch {
        break;
      }
    }
const tokens = Array.from(byAddress.values()).filter((token) => token.address.toLowerCase() !== "0x3d81270cf581b79e34e0d30cc499d92a4c16bb47a6fa475416f068ddf3843cd")
      .sort((a, b) => {
        const timeA = a.created_at ? Date.parse(a.created_at) : null;
        const timeB = b.created_at ? Date.parse(b.created_at) : null;
        if (timeA != null && timeB != null && timeA !== timeB) return timeB - timeA;
        if (a.source === "Launchy" && b.source === "Launchy") return a.sourceOrder - b.sourceOrder;
        if (a.source === "Launchy") return -1;
        if (b.source === "Launchy") return 1;
        return a.sourceOrder - b.sourceOrder;
      })
      .slice(0, 48)
      .map(({ sourceOrder, ...token }) => token);

    return Response.json({
      success: true,
      network: "Starknet",
      source: "Launchy newest feed",
      count: tokens.length,
      sourceStatus: { launchyEntries: launchyCount },
      tokens,
    });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Unable to load newly launched Starknet tokens.",
    }, { status: 502 });
  }
}
