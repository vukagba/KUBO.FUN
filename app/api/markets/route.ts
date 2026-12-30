import { getPairPriceCandidates, isBetterPairPrice, type PairPriceCandidate } from "@/lib/kubo/market-pricing";

type TokenRecord = {
  name: string;
  symbol: string;
  address: string;
  decimals: number;
  logo_url: string | null;
  fdv_usd: number | null;
  market_cap_usd: number | null;
  usd_price: number | null;
  price_strk?: number | null;
  total_supply: number | string | null;
  volume24hRaw: string;
  volume24hUsd: number;
  liquidityUsd: number;
  trades24h: number;
  buys24h: number;
  trendScore: number;
  lastBuyAt: number | null;
  views24h: number;
  change1h?: number;
  change24h?: number;
  dexes: Set<string>;
  sources: Set<string>;
};

type Resource = {
  id?: string;
  attributes?: Record<string, any>;
  relationships?: Record<string, { data?: { id?: string } | null }>;
};

type DexPair = {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  priceNative?: string;
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
  liquidity?: { usd?: number };
  priceChange?: { h1?: number; h24?: number };
  fdv?: number;
  marketCap?: number;
  info?: { imageUrl?: string };
};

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
  marketCapUsd?: number;
  volume24hUsd?: number;
  tradeCount24h?: number;
  trendScore?: number;
  change24hPct?: number;
  lastBuyAt?: number;
  liquidityUsd?: number | null;
  priceHistory?: [number, number][];
  totalSupplyFormatted?: string;
};

function normalizeAddress(value: string) {
  return value.toLowerCase().replace(/^0x0+/, "0x");
}

function addressFromId(id?: string) {
  if (!id) return "";
  const value = id.includes("_") ? id.slice(id.indexOf("_") + 1) : id;
  return value.startsWith("0x") ? value : "";
}

function validAddress(value?: string) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value);
}

function ensureToken(
  map: Map<string, TokenRecord>,
  address: string,
  details: Partial<TokenRecord> = {},
  source?: string
) {
  if (!validAddress(address)) return null;
  const key = normalizeAddress(address);
  let token = map.get(key);
  if (!token) {
    token = {
      name: details.name || "Unknown token",
      symbol: details.symbol || "UNKNOWN",
      address,
      decimals: Number.isInteger(details.decimals) ? Number(details.decimals) : 18,
      logo_url: details.logo_url || null,
      fdv_usd: details.fdv_usd ?? null,
      market_cap_usd: details.market_cap_usd ?? null,
      usd_price: details.usd_price ?? null,
      price_strk: details.price_strk ?? null,
      total_supply: details.total_supply ?? null,
      volume24hRaw: "0",
      volume24hUsd: Number(details.volume24hUsd) || 0,
      liquidityUsd: Number(details.liquidityUsd) || 0,
      trades24h: Number(details.trades24h) || 0,
      buys24h: Number(details.buys24h) || 0,
      trendScore: Number(details.trendScore) || 0,
      lastBuyAt: Number(details.lastBuyAt) > 0 ? Number(details.lastBuyAt) : null,
      views24h: 0,
      change1h: details.change1h,
      change24h: details.change24h,
      dexes: new Set<string>(),
      sources: new Set<string>(),
    };
    map.set(key, token);
  } else {
    if ((token.name === "Unknown token" || !token.name) && details.name) token.name = details.name;
    if ((token.symbol === "UNKNOWN" || !token.symbol) && details.symbol) token.symbol = details.symbol;
    if ((!token.logo_url || !token.logo_url.trim()) && details.logo_url) token.logo_url = details.logo_url;
    if ((!token.usd_price || token.usd_price <= 0) && details.usd_price && details.usd_price > 0) token.usd_price = details.usd_price;
    if ((!token.price_strk || token.price_strk <= 0) && details.price_strk && details.price_strk > 0) token.price_strk = details.price_strk;
    if ((!token.fdv_usd || token.fdv_usd <= 0) && details.fdv_usd && details.fdv_usd > 0) token.fdv_usd = details.fdv_usd;
    if ((!token.market_cap_usd || token.market_cap_usd <= 0) && details.market_cap_usd && details.market_cap_usd > 0) token.market_cap_usd = details.market_cap_usd;
    if ((!token.total_supply || Number(token.total_supply) <= 0) && details.total_supply != null) token.total_supply = details.total_supply;
    token.volume24hUsd = Math.max(token.volume24hUsd, Number(details.volume24hUsd) || 0);
    token.liquidityUsd = Math.max(token.liquidityUsd, Number(details.liquidityUsd) || 0);
    token.trades24h = Math.max(token.trades24h, Number(details.trades24h) || 0);
    token.buys24h = Math.max(token.buys24h, Number(details.buys24h) || 0);
    token.trendScore = Math.max(token.trendScore, Number(details.trendScore) || 0);
    if (token.change24h == null && typeof details.change24h === "number") token.change24h = details.change24h;
    if (Number(details.lastBuyAt) > Number(token.lastBuyAt || 0)) token.lastBuyAt = Number(details.lastBuyAt);
  }
  if (source) token.sources.add(source);
  return token;
}

async function fetchJson(url: string, revalidate = 60) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    next: { revalidate },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
  return response.json();
}

async function loadEkubo(map: Map<string, TokenRecord>) {
  const chainId = "23448594291968334";
  const [tokensData, volumeData, tvlData, priceData] = await Promise.all([
    fetchJson(`https://prod-api.ekubo.org/tokens?chainId=${chainId}&pageSize=1000&includePrices=true&minVisibilityPriority=-100`),
    fetchJson(`https://prod-api.ekubo.org/overview/volume?chainId=${chainId}`),
    fetchJson(`https://prod-api.ekubo.org/overview/tvl?chainId=${chainId}`).catch(() => null),
    fetchJson(`https://prod-api.ekubo.org/tokens/prices?chainId=${chainId}&minVisibilityPriority=-100`).catch(() => null),
  ]);
  const ekuboTokens = Array.isArray(tokensData) ? tokensData : Array.isArray(tokensData?.tokens) ? tokensData.tokens : [];
  const volumeItems = Array.isArray(volumeData?.volumeByToken_24h) ? volumeData.volumeByToken_24h : [];
  const tvlItems = Array.isArray(tvlData?.tvlByToken) ? tvlData.tvlByToken : [];
  const priceMap = new Map<string, number>();
  if (priceData && typeof priceData === "object" && !Array.isArray(priceData)) {
    for (const [address, rawPrice] of Object.entries(priceData as Record<string, unknown>)) {
      const price = Number(rawPrice);
      if (validAddress(address) && Number.isFinite(price) && price > 0) {
        priceMap.set(normalizeAddress(address), price);
      }
    }
  }
  const volumeMap = new Map<string, bigint>();
  const tvlMap = new Map<string, bigint>();

  for (const item of volumeItems) {
    if (!validAddress(String(item?.token || "")) || item.volume == null) continue;
    try {
      const key = normalizeAddress(String(item.token));
      volumeMap.set(key, (volumeMap.get(key) || BigInt(0)) + BigInt(String(item.volume)));
    } catch {}
  }

  for (const item of tvlItems) {
    if (!validAddress(String(item?.token || "")) || item.balance == null) continue;
    try {
      const key = normalizeAddress(String(item.token));
      tvlMap.set(key, (tvlMap.get(key) || BigInt(0)) + BigInt(String(item.balance)));
    } catch {}
  }

  for (const item of ekuboTokens) {
    const address = String(item.address || "");
    if (!validAddress(address)) continue;
    const token = ensureToken(map, address, {
      name: item.name,
      symbol: item.symbol,
      decimals: Number(item.decimals ?? 18),
      logo_url: item.logo_url || item.logoUrl || null,
      usd_price: Number(item.usd_price) > 0
        ? Number(item.usd_price)
        : priceMap.get(normalizeAddress(address)) ?? null,
      total_supply: item.total_supply ?? null,
    }, "Ekubo");
    if (!token) continue;
    const key = normalizeAddress(address);
    const raw = volumeMap.get(key) || BigInt(0);
    const volume = Number(raw) / Math.pow(10, token.decimals);
    if (Number.isFinite(volume) && token.usd_price && token.usd_price > 0) {
      token.volume24hUsd = Math.max(token.volume24hUsd, volume * token.usd_price);
    }
    const tvlRaw = tvlMap.get(key) || BigInt(0);
    const tvlTokenAmount = Number(tvlRaw) / Math.pow(10, token.decimals);
    if (Number.isFinite(tvlTokenAmount) && token.usd_price && token.usd_price > 0) {
      token.liquidityUsd = Math.max(token.liquidityUsd, tvlTokenAmount * token.usd_price);
    }
    if (raw > BigInt(0) && token.volume24hRaw === "0") token.volume24hRaw = raw.toString();
  }
  return {
    count: ekuboTokens.length,
    volume24hUsd: Number(volumeData?.totals?.volumeUsd24h) > 0
      ? Number(volumeData.totals.volumeUsd24h)
      : null,
  };
}

async function loadLaunchy(map: Map<string, TokenRecord>) {
  let cursor = "";
  let added = 0;
  for (let page = 0; page < 5; page++) {
    const url = new URL("https://starklaunchy.fun/api/ui/tokens");
    url.searchParams.set("sort", "trending");
    url.searchParams.set("status", "all");
    url.searchParams.set("pair", "all");
    if (cursor) url.searchParams.set("cursor", cursor);
    const result = await fetchJson(url.toString());
    const items: LaunchyToken[] = [
      ...(Array.isArray(result.items) ? result.items : []),
      ...(page === 0 && Array.isArray(result.overview?.trending) ? result.overview.trending : []),
    ];
    for (const item of items) {
      const address = String(item.address || "");
      if (!validAddress(address)) continue;
      const token = ensureToken(map, address, {
        name: item.name,
        symbol: item.symbol,
        decimals: Number(item.decimals ?? 18),
        logo_url: item.logoImageUrl || item.imageUrl || null,
        fdv_usd: Number(item.fdv) > 0 ? Number(item.fdv) : null,
        market_cap_usd: Number(item.marketCapUsd || item.marketCap) > 0 ? Number(item.marketCapUsd || item.marketCap) : null,
        usd_price: Number(item.priceUsd) > 0 ? Number(item.priceUsd) : null,
        price_strk: Array.isArray(item.priceHistory) && Number(item.priceHistory[item.priceHistory.length - 1]?.[1]) > 0 ? Number(item.priceHistory[item.priceHistory.length - 1][1]) : null,
        total_supply: item.totalSupplyFormatted || null,
        volume24hUsd: Number(item.volume24hUsd) || 0,
        trades24h: Number(item.tradeCount24h) || 0,
        trendScore: Number(item.trendScore) || 0,
        change24h: typeof item.change24hPct === "number" ? item.change24hPct : undefined,
        lastBuyAt: Number(item.lastBuyAt) || null,
        liquidityUsd: Number(item.liquidityUsd) > 0 ? Number(item.liquidityUsd) : 0,
      }, "Launchy");
      if (token) added++;
    }
    if (!result.nextCursor || result.nextCursor === cursor) break;
    cursor = String(result.nextCursor);
  }
  return added;
}

async function loadDexScreenerDiscovery(map: Map<string, TokenRecord>) {
  const endpoints = [
    "https://api.dexscreener.com/token-profiles/latest/v1",
    "https://api.dexscreener.com/token-boosts/latest/v1",
  ];
  let discovered = 0;
  for (const endpoint of endpoints) {
    try {
      const data = await fetchJson(endpoint, 45);
      const items = Array.isArray(data) ? data : [];
      for (const item of items) {
        if (String(item.chainId || "").toLowerCase() !== "starknet") continue;
        const address = String(item.tokenAddress || "");
        if (!validAddress(address)) continue;
        const token = ensureToken(map, address, {
          logo_url: item.icon || null,
        }, "DEX Screener");
        if (token) discovered++;
      }
    } catch {
      // Discovery endpoints are optional.
    }
  }
  return discovered;
}

async function enrichWithDexScreener(map: Map<string, TokenRecord>) {
  // Enrich every discovered Starknet token in bounded batches. The former
  // 180-token cutoff left active markets without a price simply because they
  // ranked below the shortlist.
  const candidates = Array.from(map.values())
    .sort((a, b) =>
      Number(b.sources.has("Launchy")) - Number(a.sources.has("Launchy")) ||
      (b.volume24hUsd + b.liquidityUsd * 0.001) - (a.volume24hUsd + a.liquidityUsd * 0.001)
    )
    .map((token) => token.address);

  const bestPrices = new Map<string, PairPriceCandidate>();
  for (let index = 0; index < candidates.length; index += 30) {
    const batch = candidates.slice(index, index + 30);
    try {
      const pairs: DexPair[] = await fetchJson(
        `https://api.dexscreener.com/tokens/v1/starknet/${batch.map(encodeURIComponent).join(",")}`,
        30
      );
      for (const pair of Array.isArray(pairs) ? pairs : []) {
        if (pair.chainId?.toLowerCase() !== "starknet") continue;
        const volume = Math.max(0, Number(pair.volume?.h24 || 0) || 0);
        const liquidity = Math.max(0, Number(pair.liquidity?.usd || 0) || 0);
        const trades = Math.max(0, Number(pair.txns?.h24?.buys || 0) + Number(pair.txns?.h24?.sells || 0));
        const baseAddress = String(pair.baseToken?.address || "");
        const baseToken = validAddress(baseAddress)
          ? ensureToken(map, baseAddress, {
              name: pair.baseToken?.name,
              symbol: pair.baseToken?.symbol,
              logo_url: pair.info?.imageUrl || null,
            }, "DEX Screener")
          : null;
        const quoteAddress = String(pair.quoteToken?.address || "");
        if (validAddress(quoteAddress)) {
          ensureToken(map, quoteAddress, {
            name: pair.quoteToken?.name,
            symbol: pair.quoteToken?.symbol,
          }, "DEX Screener");
        }

        for (const candidate of getPairPriceCandidates(pair)) {
          const current = bestPrices.get(candidate.address);
          if (isBetterPairPrice(candidate, current)) bestPrices.set(candidate.address, candidate);
        }

        for (const address of [baseAddress, quoteAddress]) {
          if (!validAddress(address)) continue;
          const token = map.get(normalizeAddress(address));
          if (!token) continue;
          token.volume24hUsd = Math.max(token.volume24hUsd, volume);
          token.liquidityUsd = Math.max(token.liquidityUsd, liquidity);
          token.trades24h = Math.max(token.trades24h, trades);
          if (address === baseAddress) {
            token.buys24h = Math.max(token.buys24h, Math.max(0, Number(pair.txns?.h24?.buys || 0)));
            if (typeof pair.priceChange?.h1 === "number") token.change1h ??= pair.priceChange.h1;
            if (typeof pair.priceChange?.h24 === "number") token.change24h ??= pair.priceChange.h24;
          }
          if (pair.dexId) token.dexes.add(pair.dexId);
        }
        // Keep the base-token metadata enrichment even if a provider returns
        // incomplete quote-token fields.
        if (baseToken && pair.info?.imageUrl && !baseToken.logo_url) baseToken.logo_url = pair.info.imageUrl;
      }
    } catch {
      // A failed/rate-limited batch must not erase prices from other feeds.
    }
  }

  for (const [address, candidate] of bestPrices) {
    const token = map.get(address);
    if (token) token.usd_price = candidate.priceUsd;
  }
}
export async function GET() {
  try {
    const map = new Map<string, TokenRecord>();
    const sourceStatus: Record<string, string | number> = {};

    const [ekuboStats, launchyCount, dexDiscoveryCount] = await Promise.all([
      loadEkubo(map).catch(() => ({ count: 0, volume24hUsd: null })),
      loadLaunchy(map).catch(() => 0),
      loadDexScreenerDiscovery(map).catch(() => 0),
    ]);

    sourceStatus.ekuboTokens = ekuboStats.count;
    sourceStatus.launchyEntries = launchyCount;
    sourceStatus.dexScreenerDiscovered = dexDiscoveryCount;

    await enrichWithDexScreener(map);

    const tokens = Array.from(map.values()).filter((token) => normalizeAddress(token.address) !== "0x3d81270cf581b79e34e0d30cc499d92a4c16bb47a6fa475416f068ddf3843cd");

    // Ekubo's token registry sometimes includes total supply but does not
    // calculate FDV. Derive it only when both supply and a valid USD price exist.
    for (const token of tokens) {
      if ((!token.fdv_usd || token.fdv_usd <= 0) && token.total_supply != null && token.usd_price != null && token.usd_price > 0) {
        const supply = Number(token.total_supply);
        const inferredFdv = supply * token.usd_price;
        if (Number.isFinite(inferredFdv) && inferredFdv > 0) token.fdv_usd = inferredFdv;
      }
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    let viewCountsAvailable = false;

    if (supabaseUrl && supabaseKey) {
      try {
        const response = await fetch(
          `${supabaseUrl}/rest/v1/rpc/get_token_view_counts`,
          {
            method: "POST",
            headers: {
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
            cache: "no-store",
          }
        );
        if (response.ok) {
          const rows: Array<{ token_address: string; view_count: number }> = await response.json();
          const counts = new Map(rows.map((row) => [normalizeAddress(String(row.token_address)), Number(row.view_count) || 0]));
          for (const token of tokens) token.views24h = counts.get(normalizeAddress(token.address)) || 0;
          viewCountsAvailable = true;
        }
      } catch {}
    }

    const output = tokens
      .map((token) => ({
        ...token,
        dexes: Array.from(token.dexes).sort(),
        sources: Array.from(token.sources).sort(),
      }))
      .sort((a, b) => {
        const score = (token: typeof a) =>
          Math.log1p(token.volume24hUsd) * 3 +
          Math.log1p(token.buys24h) * 2 +
          Math.log1p(token.trades24h) * 0.75;
        return score(b) - score(a) || b.volume24hUsd - a.volume24hUsd || b.buys24h - a.buys24h;
      });

    return Response.json({
      success: true,
      network: "Starknet",
      source: "Ekubo token registry + Launchy + DEX Screener",
      coverage: "Broad Starknet token registry and market discovery. Includes the available Ekubo token catalogue, Launchy listings and DEX Screener discoveries; coverage is limited by provider indexing and is not a guarantee of every token or DEX.",
      count: output.length,
      viewCountsAvailable,
      sourceStatus,
      volume24hUsd: ekuboStats.volume24hUsd,
      tokens: output,
    }, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" } });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Unable to load Starknet token activity.",
    }, { status: 502 });
  }
}
