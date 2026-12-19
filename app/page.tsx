
"use client";
import CreateToken from "./components/CreateToken";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type EkuboToken = {
  name: string;
  symbol: string;
  address: string;
  decimals: number;
  logo_url?: string | null;
  total_supply?: number | string | null;
  usd_price?: number | null;
};

type TrendingToken = EkuboToken & {
  volume24hRaw: string;
  fees24hRaw?: string;
  volume24hUsd?: number | null;
  fdv_usd?: number | null;
  market_cap_strk?: number | null;
  liquidityUsd?: number | null;
  trades24h?: number;
  views24h?: number;
  dexes?: string[];
};

type LiquidityToken = EkuboToken & {
  liquidityRaw: string;
  liquidityToken: number | null;
  liquidityUsd: number | null;
};

type SortOption = "volume" | "trades" | "views" | "liquidity" | "supply" | "fdv";

type NewToken = EkuboToken & {
  fdv_usd?: number | null;
  price_strk?: number | null;
  market_cap_strk?: number | null;
  liquidityUsd?: number | null;
  created_at?: string | null;
  source?: string;
};

type HomeMarketToken = {
  decimals?: number;
  volume24hRaw?: string;
  address: string;
  name: string;
  symbol: string;
  logo_url?: string | null;
  usd_price?: number | null;
  price_strk?: number | null;
  fdv_usd?: number | null;
  market_cap_strk?: number | null;
  volume24hUsd?: number | null;
  liquidityUsd?: number | null;
  sources?: string[];
};

function formatUsd(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 6 : 2,
  }).format(value);
}

function formatCompactUsd(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  if (value === 0) return "$0";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCompactStrk(value?: number | null) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "Unavailable";
  return `${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value)} STRK`;
}

function formatTokenPrice(usd?: number | null, strk?: number | null) {
  if (usd != null && Number.isFinite(Number(usd)) && Number(usd) > 0) return formatUsd(Number(usd));
  if (strk != null && Number.isFinite(Number(strk)) && Number(strk) > 0) {
    return `${Number(strk).toLocaleString("en-US", { maximumSignificantDigits: 7 })} STRK`;
  }
  return "Unavailable";
}

function formatTokenValuation(usd?: number | null, strk?: number | null) {
  if (usd != null && Number.isFinite(Number(usd)) && Number(usd) > 0) return formatCompactUsd(Number(usd));
  return formatCompactStrk(strk);
}

function formatSupply(value?: number | string | null) {
  if (value == null) return "Unavailable";

  const number = Number(value);

  if (!Number.isFinite(number)) return "Unavailable";

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(number);
}

function shortAddress(address: string) {
  return `${address.slice(0, 8)}...${address.slice(-6)}`;
}

function getVolumeUsd(token: TrendingToken | HomeMarketToken) {
  if (token.volume24hUsd != null && Number.isFinite(Number(token.volume24hUsd))) {
    return Number(token.volume24hUsd);
  }

  if (
    !token.volume24hRaw ||
    token.usd_price == null ||
    !Number.isFinite(Number(token.usd_price))
  ) {
    return null;
  }

  try {
    const rawVolume = Number(BigInt(token.volume24hRaw));
    const decimals = Number(token.decimals);

    if (!Number.isFinite(rawVolume) || !Number.isFinite(decimals)) {
      return null;
    }

    const tokenVolume = rawVolume / Math.pow(10, decimals);
    const usdVolume = tokenVolume * Number(token.usd_price);

    return Number.isFinite(usdVolume) ? usdVolume : null;
  } catch {
    return null;
  }
}

function getSupplyValuation(token: EkuboToken) {
  if (token.total_supply == null || token.usd_price == null) {
    return null;
  }

  const supply = Number(token.total_supply);
  const price = Number(token.usd_price);

  if (
    !Number.isFinite(supply) ||
    !Number.isFinite(price) ||
    supply <= 0 ||
    price <= 0
  ) {
    return null;
  }

  return supply * price;
}

function tokenDetailsLink(address: string) {
  return `/token/${encodeURIComponent(address)}`;
}

export default function Home() {
  const [tokens, setTokens] = useState<EkuboToken[]>([]);
  const [trendingTokens, setTrendingTokens] = useState<TrendingToken[]>([]);
  const [newTokens, setNewTokens] = useState<NewToken[]>([]);
  const [liquidityTokens, setLiquidityTokens] = useState<LiquidityToken[]>([]);
  const [marketPreview, setMarketPreview] = useState<HomeMarketToken[]>([]);
  const [marketPreviewLoading, setMarketPreviewLoading] = useState(true);
  const [marketPreviewError, setMarketPreviewError] = useState("");


  const [loading, setLoading] = useState(true);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [newTokensLoading, setNewTokensLoading] = useState(true);
  const [liquidityLoading, setLiquidityLoading] = useState(true);

  const [error, setError] = useState("");
  const [trendingError, setTrendingError] = useState("");
  const [newTokensError, setNewTokensError] = useState("");
  const [liquidityError, setLiquidityError] = useState("");

  const [filter, setFilter] = useState("");
  const [tokenPage, setTokenPage] = useState(1);
  const [trendingPage, setTrendingPage] = useState(1);
  const [newTokensPage, setNewTokensPage] = useState(1);
  const [dexSearchData, setDexSearchData] = useState<any>(null);
  const [externalSearchLoading, setExternalSearchLoading] = useState(false);

  const [sortBy, setSortBy] = useState<SortOption>("volume");
  const [minimumLiquidity, setMinimumLiquidity] = useState("0");
  const [hideStablecoins, setHideStablecoins] = useState(false);

  async function loadMarketPreview() {
    try {
      setMarketPreviewLoading(true);
      setMarketPreviewError("");
      const response = await fetch("/api/markets", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.success || !Array.isArray(data.tokens)) {
        throw new Error(data.error || "Could not load market listings.");
      }
      const ranked = [...data.tokens]
        .filter((token: HomeMarketToken) => token.address)
        .sort((a: HomeMarketToken, b: HomeMarketToken) => Number(b.volume24hUsd || 0) - Number(a.volume24hUsd || 0))
        .slice(0, 8);
      setMarketPreview(ranked);
    } catch (err) {
      setMarketPreviewError(err instanceof Error ? err.message : "Could not load market listings.");
    } finally {
      setMarketPreviewLoading(false);
    }
  }

  async function loadTokens() {
    try {
      setLoading(true);
      setError("");

      const response = await fetch("/api/markets", {
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not load tokens.");
      }

      setTokens(data.tokens || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadTrending() {
    try {
      setTrendingLoading(true);
      setTrendingError("");

      const response = await fetch("/api/trending", {
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not load trending tokens.");
      }

      const rankedTokens: TrendingToken[] = (data.tokens || [])
        .map((token: TrendingToken) => ({
          ...token,
          volume24hRaw: String(token.volume24hRaw || "0"),
        }))
        .filter((token: TrendingToken) => getVolumeUsd(token) !== null);

      setTrendingTokens(rankedTokens);
    } catch (err) {
      setTrendingError(
        err instanceof Error
          ? err.message
          : "Could not load trending tokens."
      );
    } finally {
      setTrendingLoading(false);
    }
  }

  async function loadNewTokens() {
    try {
      setNewTokensLoading(true);
      setNewTokensError("");

      const response = await fetch("/api/launches", { cache: "no-store" });
      const data = await response.json();

      if (!response.ok || !data.success || !Array.isArray(data.launches)) {
        throw new Error(data.error || "Could not load our Factory launches.");
      }

      const factoryTokens: NewToken[] = data.launches.map((launch: {
        token: string;
        name?: string;
        symbol?: string;
        decimals?: number;
        totalSupply: string;
        logoUrl?: string | null;
        usd_price?: number | null;
        price_strk?: number | null;
        fdv_usd?: number | null;
        market_cap_strk?: number | null;
        liquidityUsd?: number | null;
      }) => ({
        name: launch.name || "Unknown token",
        symbol: launch.symbol || "UNKNOWN",
        address: launch.token,
        decimals: launch.decimals ?? 18,
        total_supply: launch.totalSupply,
        source: "Our Launchpad",
        usd_price: launch.usd_price ?? null,
        price_strk: launch.price_strk ?? null,
        fdv_usd: launch.fdv_usd ?? null,
        market_cap_strk: launch.market_cap_strk ?? null,
        liquidityUsd: launch.liquidityUsd ?? null,
        logo_url: launch.logoUrl || null,
      }));

      setNewTokens(factoryTokens);
      setNewTokensPage(1);
    } catch (err) {
      setNewTokensError(
        err instanceof Error
          ? err.message
          : "Could not load our Factory launches."
      );
    } finally {
      setNewTokensLoading(false);
    }
  }

  async function loadLiquidity() {
    try {
      setLiquidityLoading(true);
      setLiquidityError("");

      const response = await fetch("/api/ekubo/liquidity", {
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Could not load liquidity.");
      }

      setLiquidityTokens(data.tokens || []);
    } catch (err) {
      setLiquidityError(
        err instanceof Error
          ? err.message
          : "Could not load liquidity data."
      );
    } finally {
      setLiquidityLoading(false);
    }
  }

  async function refreshAll() {
    await Promise.all([
      loadTokens(),
      loadMarketPreview(),
      loadTrending(),
      loadNewTokens(),
      loadLiquidity(),
    ]);
  }

  useEffect(() => {
    void refreshAll();
  }, []);
  useEffect(() => {
    const search = filter.trim();
    const isAddress = /^0x[0-9a-fA-F]{1,64}$/.test(search);
    const isNameSearch = search.length >= 2 && !search.startsWith("0x");

    if (!isAddress && !isNameSearch) {
      setDexSearchData(null);
      setExternalSearchLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;

    const timer = setTimeout(async () => {
      setExternalSearchLoading(true);
      setDexSearchData(null);

      const query = encodeURIComponent(search);
      const dexUrl = isAddress
        ? `/api/dexscreener/token?address=${query}`
        : `/api/dexscreener/token?q=${query}`;

      const requests: Promise<any>[] = [
        fetch(dexUrl, { cache: "no-store", signal: controller.signal })
          .then((response) => response.json()),
      ];
const results = await Promise.allSettled(requests);
      if (!active) return;

      setDexSearchData(
        results[0].status === "fulfilled"
          ? results[0].value
          : { success: false, found: false }
      );
setExternalSearchLoading(false);
    }, 500);

    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [filter]);

  const liquidityMap = useMemo(
    () =>
      new Map(
        liquidityTokens.map((token) => [
          token.address.toLowerCase(),
          token,
        ])
      ),
    [liquidityTokens]
  );

  function getTokenLiquidity(address: string) {
    return (
      marketPreview.find((token) => token.address.toLowerCase() === address.toLowerCase())?.liquidityUsd ??
      trendingTokens.find((token) => token.address.toLowerCase() === address.toLowerCase())?.liquidityUsd ??
      liquidityMap.get(address.toLowerCase())?.liquidityUsd ??
      null
    );
  }

  const filteredTrending = useMemo(() => {
    const minimum = Number(minimumLiquidity);

    const stablecoinSymbols = new Set(["USDC", "USDT", "DAI", "USDP", "USDE", "USDS", "FRAX", "LUSD"]);

    return [...trendingTokens]
      .filter((token) => {
        if (hideStablecoins && stablecoinSymbols.has((token.symbol || "").toUpperCase())) return false;
        const liquidity = getTokenLiquidity(token.address);

        if (minimum > 0) {
          if (liquidity == null || liquidity < minimum) return false;
        }

        return true;
      })
      .sort((a, b) => {
        let valueA: number | null = null;
        let valueB: number | null = null;

        if (sortBy === "volume") {
          valueA = getVolumeUsd(a);
          valueB = getVolumeUsd(b);
        }

        if (sortBy === "trades") {
          valueA = Number(a.trades24h ?? 0);
          valueB = Number(b.trades24h ?? 0);
        }

        if (sortBy === "views") {
          valueA = Number(a.views24h ?? 0);
          valueB = Number(b.views24h ?? 0);
        }

        if (sortBy === "liquidity") {
          valueA = getTokenLiquidity(a.address);
          valueB = getTokenLiquidity(b.address);
        }

        if (sortBy === "supply") {
          valueA = getSupplyValuation(a);
          valueB = getSupplyValuation(b);
        }

        if (sortBy === "fdv") {
          valueA = a.fdv_usd == null ? null : Number(a.fdv_usd);
          valueB = b.fdv_usd == null ? null : Number(b.fdv_usd);
        }

        return (valueB ?? -1) - (valueA ?? -1);
      });
  }, [trendingTokens, liquidityTokens, sortBy, minimumLiquidity, hideStablecoins]);
  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      alert("Could not copy address.");
    }
  }

  const filteredTokens = tokens.filter((token) => {
    const search = filter.toLowerCase();

    return (
      token.name?.toLowerCase().includes(search) ||
      token.symbol?.toLowerCase().includes(search) ||
      token.address?.toLowerCase().includes(search)
    );
  });

  const tokensPerPage = 20;
  const totalTokenPages = Math.max(1, Math.ceil(filteredTokens.length / tokensPerPage));
  const totalTrendingPages = Math.max(1, Math.ceil(filteredTrending.length / tokensPerPage));
  const currentTrendingPage = Math.min(trendingPage, totalTrendingPages);
  const paginatedTrending = filteredTrending.slice((currentTrendingPage - 1) * tokensPerPage, currentTrendingPage * tokensPerPage);
  const totalNewTokenPages = Math.max(1, Math.ceil(newTokens.length / tokensPerPage));
  const currentNewTokensPage = Math.min(newTokensPage, totalNewTokenPages);
  const paginatedNewTokens = newTokens.slice((currentNewTokensPage - 1) * tokensPerPage, currentNewTokensPage * tokensPerPage);
  const currentTokenPage = Math.min(tokenPage, totalTokenPages);
  const paginatedTokens = filteredTokens.slice((currentTokenPage - 1) * tokensPerPage, currentTokenPage * tokensPerPage);

  return (
    <div className="cosmic-home min-h-screen">



      <section id="discover" className="mx-auto max-w-7xl px-5 py-16 md:py-24">
        <div className="max-w-3xl">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#e8bd4b] bg-[#17263A] px-4 py-2 text-xs text-[#F4F0E6]">
            <span className="h-2 w-2 rounded-full bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16]" />
            BUILT FOR THE STARKNET ECOSYSTEM
          </div>

          <h1 className="text-5xl font-black leading-tight tracking-tight md:text-7xl">
            Discover the next
            <span className="block text-[#F4F0E6]">big thing on Starknet.</span>
          </h1>

          <p className="mt-6 max-w-xl text-lg leading-8 text-[#F4F0E6]">
            Discover Starknet tokens, explore promising projects, connect
            with the community, and launch your own token on Starknet.
            Create with STRK and trade through liquidity pools powered by Ekubo
            â€” all in one place.
          </p>

          <div className="cosmic-actions">
            <Link href="#create-token" className="cosmic-action">
              <span className="cosmic-action-icon">âœ¦</span>
              <span>
                <span className="cosmic-action-title block">Launch</span>
                <span className="cosmic-action-subtitle block mt-1">Create a token on Starknet</span>
              </span>
            </Link>
            <Link href="/swap" className="cosmic-action">
              <span className="cosmic-action-icon">â‡„</span>
              <span>
                <span className="cosmic-action-title block">Swap</span>
                <span className="cosmic-action-subtitle block mt-1">Trade tokens across markets</span>
              </span>
            </Link>
            <Link href="/markets" className="cosmic-action">
              <span className="cosmic-action-icon">â—Ž</span>
              <span>
                <span className="cosmic-action-title block">Explore</span>
                <span className="cosmic-action-subtitle block mt-1">Discover tokens and markets</span>
              </span>
            </Link>
          </div>

          <div id="create-token" className="mt-7 flex flex-wrap gap-4">
            <CreateToken />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 pb-10">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#F4F0E6]">Tracked tokens</p>
            <p className="mt-2 text-3xl font-black">{tokens.length.toLocaleString()}</p>
            <p className="mt-1 text-xs text-[#F4F0E6]">Tokens indexed by Ekubo</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#F4F0E6]">Trending tokens</p>
            <p className="mt-2 text-3xl font-black">{trendingTokens.length.toLocaleString()}</p>
            <p className="mt-1 text-xs text-[#F4F0E6]">Across available Starknet sources</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#F4F0E6]">Newly discovered</p>
            <p className="mt-2 text-3xl font-black">{newTokens.length.toLocaleString()}</p>
            <p className="mt-1 text-xs text-[#F4F0E6]">Launched by our Factory</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#F4F0E6]">24h tracked volume</p>
            <p className="mt-2 text-3xl font-black">{formatCompactUsd(trendingTokens.reduce((sum, token) => sum + (getVolumeUsd(token) || 0), 0))}</p>
            <p className="mt-1 text-xs text-[#F4F0E6]">Reported volume from indexed markets</p>
          </div>
        </div>


      </section>

      <section id="markets-preview" className="mx-auto max-w-7xl px-5 pb-16">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-widest text-slate-400">STARKNET ECOSYSTEM</p>
            <h2 className="mt-2 text-3xl font-bold">Markets</h2>
            <p className="mt-2 text-sm text-[#6B7280]">A live snapshot of tokens trading across Starknet, including Kubo launches.</p>
          </div>
          <Link href="/markets" className="stark-primary-cta rounded-xl px-5 py-3 text-sm shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C49A35]">View all markets <span aria-hidden="true">â†’</span></Link>
        </div>

        {marketPreviewLoading ? (
          <div className="rounded-2xl border border-[#D8C79F] bg-[#17263A] px-5 py-12 text-center text-sm text-slate-400">Loading Starknet marketsâ€¦</div>
        ) : marketPreviewError && marketPreview.length === 0 ? (
          <div className="rounded-2xl border border-[#D8C79F] bg-[#17263A] px-5 py-12 text-center text-sm text-slate-400">{marketPreviewError} <Link href="/markets" className="ml-1 font-semibold text-[#8A6718] underline">Open Markets</Link></div>
        ) : marketPreview.length === 0 ? (
          <div className="rounded-2xl border border-[#D8C79F] bg-[#17263A] px-5 py-12 text-center text-sm text-slate-400">No market tokens are available right now. <Link href="/markets" className="font-semibold text-[#8A6718] underline">Open Markets</Link></div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {marketPreview.map((token) => (
              <Link key={token.address} href={tokenDetailsLink(token.address)} className="group min-w-0 rounded-2xl border border-[#D8C79F] bg-[#17263A] p-4 shadow-[0_2px_10px_rgba(21,23,26,0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-[#C49A35] hover:shadow-[0_10px_28px_rgba(21,23,26,0.09)]">
                <div className="flex min-w-0 items-center gap-3">
                  {token.logo_url ? <img src={token.logo_url} alt="" className="h-11 w-11 shrink-0 rounded-full border border-[#E8E1D2] bg-[#17263A] object-cover" /> : <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E8E1D2] bg-[#F7F3E8] text-sm font-bold text-[#6D5520]">{token.symbol?.slice(0, 1) || "?"}</div>}
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold text-[#F4F0E6] group-hover:text-[#8A6718]">{token.name || "Unknown token"}</h3>
                    <p className="mt-1 truncate text-xs text-slate-400">{token.symbol || "UNKNOWN"} Â· {shortAddress(token.address)}</p>
                  </div>
                  <span className="text-base text-[#B58A2A]" aria-hidden="true">â†—</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-[#EEE9DE] pt-3">
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">Price</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatTokenPrice(token.usd_price, token.price_strk)}</p></div>
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">FDV</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatTokenValuation(token.fdv_usd, token.market_cap_strk)}</p></div>
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">24h volume</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatCompactUsd(token.volume24hUsd)}</p></div>
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">Liquidity</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatCompactUsd(token.liquidityUsd)}</p></div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section id="trending" className="mx-auto max-w-7xl px-5 pb-16">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-widest text-[#F4F0E6]">
              LIVE MARKET ACTIVITY
            </p>

            <h2 className="mt-2 text-3xl font-bold">
              Trending tokens
            </h2>

            <p className="mt-2 text-sm text-[#F4F0E6]">
              Cross-DEX activity with 24h volume, trades and on-site token views.
            </p>
          </div>

          <button
            onClick={() => void Promise.all([loadTrending(), loadLiquidity()])}
            disabled={trendingLoading || liquidityLoading}
            className="rounded-lg bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16] px-4 py-2 text-xs font-semibold hover:bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16] disabled:opacity-50"
          >
            {trendingLoading || liquidityLoading
              ? "Loading..."
              : "Refresh market data"}
          </button>
        </div>

        <div className="trending-ticker-shell mb-5 overflow-hidden rounded-2xl border border-[#D8C79F] py-4">
          <div className="flex min-w-max items-stretch gap-4 ticker-track px-4">
            {[...marketPreview.slice(0, 8), ...marketPreview.slice(0, 8)].map((token, index) => (
              <Link key={`${token.address}-${index}`} href={tokenDetailsLink(token.address)} className="group flex w-64 shrink-0 flex-col rounded-2xl border border-[#D8C79F] bg-[#17263A] p-4 shadow-[0_2px_10px_rgba(21,23,26,0.04)] transition hover:border-[#C49A35] hover:shadow-[0_8px_22px_rgba(21,23,26,0.09)]">
                <div className="flex min-w-0 items-center gap-3">
                  {token.logo_url ? <img src={token.logo_url} alt="" className="h-11 w-11 shrink-0 rounded-full border border-[#E8E1D2] bg-[#17263A] object-cover" /> : <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E8E1D2] bg-[#F7F3E8] text-sm font-bold text-[#6D5520]">{token.symbol?.slice(0, 1) || "?"}</div>}
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold text-[#F4F0E6] group-hover:text-[#8A6718]">{token.name}</h3>
                    <p className="mt-1 truncate text-xs text-slate-400">{token.symbol} Â· {shortAddress(token.address)}</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-[#EEE9DE] pt-3">
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">Price</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatTokenPrice(token.usd_price, null)}</p></div>
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">FDV</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatTokenValuation(token.fdv_usd, token.market_cap_strk)}</p></div>
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">24h volume</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatCompactUsd(token.volume24hUsd)}</p></div>
                  <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">Liquidity</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#222222]">{formatCompactUsd(token.liquidityUsd)}</p></div>
                </div>
              </Link>
            ))}
          </div>
        </div>


</section>


      <section id="newly-launched" className="mx-auto max-w-7xl px-5 pb-16">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-widest text-[#F4F0E6]">
              FRESH ON STARKNET
            </p>
            <h2 className="mt-2 text-3xl font-bold">Newly launched tokens</h2>
            <p className="mt-2 text-sm text-[#F4F0E6]">
              Tokens launched directly through our Starknet launchpad.
            </p>
          </div>
          <button
            onClick={() => void loadNewTokens()}
            disabled={newTokensLoading}
            className="rounded-lg border border-[#15171A] bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16] px-4 py-2 text-xs font-semibold text-[#F4F0E6] shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {newTokensLoading ? (
              <span className="text-[#FFD978]">Loading...</span>
            ) : (
              <>
                <span className="text-[#FFD978]">Refresh</span>
                <span className="text-[#F4F0E6]">new tokens</span>
              </>
            )}
          </button>
        </div>

        {newTokensLoading && (
          <div className="rounded-2xl border border-white/10 p-10 text-center text-[#F4F0E6]">
            Loading newly launched tokens...
          </div>
        )}
        {newTokensError && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            {newTokensError}
            <button onClick={loadNewTokens} className="ml-3 underline">Try again</button>
          </div>
        )}
        {!newTokensLoading && !newTokensError && (
          <>
            <div className="mb-4 text-xs text-[#F4F0E6]">
              Showing {newTokens.length === 0 ? 0 : (currentNewTokensPage - 1) * tokensPerPage + 1}Ã¢â‚¬â€œ{Math.min(currentNewTokensPage * tokensPerPage, newTokens.length)} of {newTokens.length} recently discovered tokens
            </div>
            {newTokens.length === 0 ? (
              <div className="rounded-2xl border border-white/10 p-10 text-center text-[#F4F0E6]">
                No tokens have been launched through our Factory yet.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {paginatedNewTokens.map((token) => (
                  <Link
                    key={token.address}
                    href={tokenDetailsLink(token.address)}
                    className="group flex min-w-0 items-center gap-3 rounded-2xl border border-[#D8C79F] bg-[#17263A] p-4 shadow-[0_2px_10px_rgba(21,23,26,0.04)] transition hover:-translate-y-0.5 hover:border-[#C49A35] hover:shadow-[0_10px_28px_rgba(21,23,26,0.09)]"
                  >
                    {token.logo_url ? (
                      <img src={token.logo_url} alt={token.symbol} className="h-11 w-11 shrink-0 rounded-full border border-[#E8E1D2] bg-[#17263A] object-cover" />
                    ) : (
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E8E1D2] bg-[#F7F3E8] text-sm font-bold text-[#6D5520]">
                        {token.symbol?.slice(0, 1) || "?"}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[#F4F0E6] group-hover:text-[#8A6718]">{token.name}</span>
                      <span className="mt-1 block text-xs text-slate-400">{token.symbol}</span>
                      <span className="mt-2 block text-[10px] font-semibold uppercase tracking-wider text-[#8B8170]">
                        {token.source || "Starknet"}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[10px] font-medium uppercase tracking-wider text-[#F4F0E6]">FDV</span>
                      <span className="mt-1 block text-sm font-bold text-[#F4F0E6]">{formatTokenValuation(token.fdv_usd, token.market_cap_strk)}</span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
                  {newTokens.length > tokensPerPage && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#F4F0E6]">Page {currentNewTokensPage} of {totalNewTokenPages}</p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setNewTokensPage((page) => Math.max(1, page - 1))} disabled={currentNewTokensPage === 1} className="rounded-lg border border-[#171717] px-3 py-2 text-xs font-semibold text-[#F4F0E6] hover:bg-[#17263A] disabled:opacity-40">Previous</button>
                  {Array.from({ length: totalNewTokenPages }, (_, index) => index + 1).map((page) => (
                    <button key={page} type="button" onClick={() => setNewTokensPage(page)} aria-current={currentNewTokensPage === page ? "page" : undefined} className={"rounded-lg border px-3 py-2 text-xs font-semibold " + (currentNewTokensPage === page ? "border-[#D6B66C] bg-[#D6B66C] text-[#F4F0E6]" : "border-[#171717] text-[#F4F0E6] hover:bg-[#17263A]")}>{page}</button>
                  ))}
                  <button type="button" onClick={() => setNewTokensPage((page) => Math.min(totalNewTokenPages, page + 1))} disabled={currentNewTokensPage === totalNewTokenPages} className="rounded-lg border border-[#171717] px-3 py-2 text-xs font-semibold text-[#F4F0E6] hover:bg-[#17263A] disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
</section>

      <section
        id="about"
        className="border-t border-[#171717] bg-[#17263A] px-5 py-12"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-5">
          <div>
            <p className="text-lg font-black">
              STARK<span className="text-[#F4F0E6]">LAUNCH</span>
            </p>

            <p className="mt-2 text-sm text-[#F4F0E6]">
              A new home for Starknet token communities.
            </p>
          </div>

          <p className="text-xs text-[#F4F0E6]">
            Early development preview Ã‚Â· Starknet
          </p>
        </div>
      </section>
    </div>
  );
}



