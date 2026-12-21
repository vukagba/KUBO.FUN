type TokenRecord = {
  name: string;
  symbol: string;
  address: string;
  decimals: number;
  logo_url: string | null;
  fdv_usd: number | null;
  usd_price: number | null;
  total_supply: number | string | null;
  volume24hRaw: string;
  volume24hUsd: number;
  liquidityUsd: number;
  trades24h: number;
  views24h: number;
  dexes: Set<string>;
  sources: Set<string>;
  factoryLaunch: boolean;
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
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
  liquidity?: { usd?: number };
  fdv?: number;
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
      usd_price: details.usd_price ?? null,
      total_supply: details.total_supply ?? null,
      volume24hRaw: "0",
      volume24hUsd: 0,
      liquidityUsd: 0,
      trades24h: 0,
      views24h: 0,
      dexes: new Set<string>(),
      sources: new Set<string>(),
      factoryLaunch: false,
    };
    map.set(key, token);
  } else {
    if ((token.name === "Unknown token" || !token.name) && details.name) token.name = details.name;
    if ((token.symbol === "UNKNOWN" || !token.symbol) && details.symbol) token.symbol = details.symbol;
    if ((!token.logo_url || !token.logo_url.trim()) && details.logo_url) token.logo_url = details.logo_url;
    if ((!token.usd_price || token.usd_price <= 0) && details.usd_price && details.usd_price > 0 && !token.factoryLaunch && source !== "Kubofun factory") token.usd_price = details.usd_price;
    if ((!token.fdv_usd || token.fdv_usd <= 0) && details.fdv_usd && details.fdv_usd > 0 && !token.factoryLaunch && source !== "Kubofun factory") token.fdv_usd = details.fdv_usd;
    if ((!token.total_supply || Number(token.total_supply) <= 0) && details.total_supply != null) token.total_supply = details.total_supply;
  }
  if (source === "Kubofun factory") {
    token.factoryLaunch = true;
    token.usd_price =
      details.usd_price != null && details.usd_price > 0
        ? details.usd_price
        : null;
    token.fdv_usd =
      details.fdv_usd != null && details.fdv_usd > 0
        ? details.fdv_usd
        : null;
  }
  if (source) token.sources.add(source);
  return token;
}

async function loadKubofunFactoryIndex(map: Map<string, TokenRecord>) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseKey) return 0;

  let added = 0;
  const factoryAddresses = new Set<string>();
  const pageSize = 1000;

  for (let offset = 0; offset < 10000; offset += pageSize) {
    const url = new URL("/rest/v1/kubo_factory_launches", supabaseUrl);
    url.searchParams.set(
      "select",
      "token_address,token_name,token_symbol,token_decimals,token_supply_raw,current_price_usd,price_status",
    );
    url.searchParams.set("order", "block_number.desc");
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("offset", String(offset));

    const response = await fetch(url.toString(), {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      throw new Error(`Kubofun factory market index returned HTTP ${response.status}.`);
    }

    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) break;

    for (const row of rows) {
      const address = String(row.token_address || "");
      if (!validAddress(address)) continue;
      factoryAddresses.add(address);

      const decimals = Number(row.token_decimals);
      const safeDecimals =
        Number.isInteger(decimals) && decimals >= 0 && decimals <= 36
          ? decimals
          : 18;

      const price = row.price_status === "available"
        ? Number(row.current_price_usd)
        : 0;

      let supply: number | null = null;
      try {
        if (row.token_supply_raw != null) {
          const rawSupply = BigInt(String(row.token_supply_raw));
          const parsedSupply = Number(rawSupply) / 10 ** safeDecimals;
          if (Number.isFinite(parsedSupply) && parsedSupply > 0) {
            supply = parsedSupply;
          }
        }
      } catch {
        supply = null;
      }

      const token = ensureToken(map, address, {
        name: String(row.token_name || "Unknown token"),
        symbol: String(row.token_symbol || "UNKNOWN"),
        decimals: safeDecimals,
        total_supply: supply,
        usd_price: Number.isFinite(price) && price > 0 ? price : null,
        fdv_usd:
          Number.isFinite(price) && price > 0 && supply != null
            ? price * supply
            : null,
      }, "Kubofun factory");

      if (token) added++;
    }

    if (rows.length < pageSize) break;
  }

  // Fetch saved token logos. This lookup must never break market data.
  const addresses = Array.from(factoryAddresses);

  for (let i = 0; i < addresses.length; i += 100) {
    const batch = addresses.slice(i, i + 100);

    try {
      const metadataUrl = new URL("/rest/v1/token_metadata", supabaseUrl);
      metadataUrl.searchParams.set("select", "token_address,logo_url");
      metadataUrl.searchParams.set("token_address", `in.(${batch.join(",")})`);

      const metadataResponse = await fetch(metadataUrl.toString(), {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });

      if (!metadataResponse.ok) continue;

      const metadataRows = await metadataResponse.json();
      if (!Array.isArray(metadataRows)) continue;

      for (const row of metadataRows) {
        const address = String(row.token_address || "");
        const logoUrl = typeof row.logo_url === "string" ? row.logo_url.trim() : "";

        if (!validAddress(address) || !logoUrl) continue;

        const token = map.get(normalizeAddress(address));
        if (token && !token.logo_url) token.logo_url = logoUrl;
      }
    } catch {
      // Missing metadata must not interrupt market data.
    }
  }

  return added;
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
  const [tokensData, volumeData, tvlData] = await Promise.all([
    fetchJson(`https://prod-api.ekubo.org/tokens?chainId=${chainId}&pageSize=1000&includePrices=true`),
    fetchJson(`https://prod-api.ekubo.org/overview/volume?chainId=${chainId}`),
    fetchJson(`https://prod-api.ekubo.org/overview/tvl?chainId=${chainId}`).catch(() => null),
  ]);
  const ekuboTokens = Array.isArray(tokensData) ? tokensData : Array.isArray(tokensData?.tokens) ? tokensData.tokens : [];
  const volumeItems = Array.isArray(volumeData?.volumeByToken_24h) ? volumeData.volumeByToken_24h : [];
  const tvlItems = Array.isArray(tvlData?.tvlByToken) ? tvlData.tvlByToken : [];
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
      usd_price: Number(item.usd_price) > 0 ? Number(item.usd_price) : null,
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
  return ekuboTokens.length;
}

async function loadLaunchy(map: Map<string, TokenRecord>) {
  let cursor = "";
  let added = 0;
  for (let page = 0; page < 5; page++) {
    const url = new URL("https://starklaunchy.fun/api/ui/tokens");
    url.searchParams.set("sort", "newest");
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
        fdv_usd: Number(item.fdv || item.marketCap) > 0 ? Number(item.fdv || item.marketCap) : null,
        usd_price: Number(item.priceUsd) > 0 ? Number(item.priceUsd) : null,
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
  // Enrich the most active and newly discovered addresses without making an
  // unbounded number of requests to the public API.
  const candidates = Array.from(map.values())
    .sort((a, b) => (b.volume24hUsd + b.liquidityUsd * 0.001) - (a.volume24hUsd + a.liquidityUsd * 0.001))
    .slice(0, 180)
    .map((token) => token.address);

  for (let index = 0; index < candidates.length; index += 30) {
    const batch = candidates.slice(index, index + 30);
    try {
      const pairs: DexPair[] = await fetchJson(
        `https://api.dexscreener.com/tokens/v1/starknet/${batch.map(encodeURIComponent).join(",")}`,
        60
      );
      for (const pair of Array.isArray(pairs) ? pairs : []) {
        if (pair.chainId?.toLowerCase() !== "starknet") continue;
        const volume = Math.max(0, Number(pair.volume?.h24 || 0) || 0);
        const liquidity = Math.max(0, Number(pair.liquidity?.usd || 0) || 0);
        const trades = Math.max(0, Number(pair.txns?.h24?.buys || 0) + Number(pair.txns?.h24?.sells || 0));
        const entries = [
          { data: pair.baseToken, price: Number(pair.priceUsd), image: pair.info?.imageUrl, fdv: Number(pair.fdv) > 0 ? Number(pair.fdv) : null },
          { data: pair.quoteToken, price: 0, image: undefined, fdv: null },
        ];
        for (const entry of entries) {
          const address = String(entry.data?.address || "");
          if (!validAddress(address)) continue;
          const token = ensureToken(map, address, {
            name: entry.data?.name,
            symbol: entry.data?.symbol,
            logo_url: entry.image || null,
            usd_price: entry.price > 0 ? entry.price : null,
            fdv_usd: entry.fdv,
          }, "DEX Screener");
          if (!token) continue;
          // Factory launches must not inherit price/activity from unrelated
          // third-party pools. Their own pool index supplies those metrics.
          if (token.factoryLaunch) continue;
          token.volume24hUsd = Math.max(token.volume24hUsd, volume);
          token.liquidityUsd = Math.max(token.liquidityUsd, liquidity);
          token.trades24h = Math.max(token.trades24h, trades);
          if (pair.dexId) token.dexes.add(pair.dexId);
        }
      }
    } catch {
      // Keep other source data if a batch fails or is rate-limited.
    }
  }
}

export async function GET() {
  try {
    const map = new Map<string, TokenRecord>();
    const sourceStatus: Record<string, string | number> = {};

    const [ekuboCount, launchyCount, dexDiscoveryCount, kubofunFactoryCount] = await Promise.all([
      loadEkubo(map).catch(() => 0),
      loadLaunchy(map).catch(() => 0),
      loadDexScreenerDiscovery(map).catch(() => 0),
      loadKubofunFactoryIndex(map).catch((error) => {
        sourceStatus.kubofunFactoryIndexError =
          error instanceof Error ? error.message : "Factory index unavailable.";
        return 0;
      }),
    ]);

    sourceStatus.ekuboTokens = ekuboCount;
    sourceStatus.launchyEntries = launchyCount;
    sourceStatus.dexScreenerDiscovered = dexDiscoveryCount;
    sourceStatus.kubofunFactoryLaunches = kubofunFactoryCount;

    await enrichWithDexScreener(map);

    const tokens = Array.from(map.values());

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
          Math.log1p(token.trades24h) * 2 +
          Math.log1p(token.views24h) * 2.5 +
          Math.log1p(token.liquidityUsd) * 0.35;
        return score(b) - score(a);
      });

    return Response.json({
      success: true,
      network: "Starknet",
      source: "Ekubo token registry + Launchy + DEX Screener",
      coverage: "Broad Starknet token registry and market discovery. Includes the available Ekubo token catalogue, Launchy listings and DEX Screener discoveries; coverage is limited by provider indexing and is not a guarantee of every token or DEX.",
      count: output.length,
      viewCountsAvailable,
      sourceStatus,
      tokens: output,
    });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Unable to load Starknet token activity.",
    }, { status: 502 });
  }
}
