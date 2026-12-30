"use client";

import { useEffect, useMemo, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import Link from "next/link";

type MarketToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url: string | null;
  fdv_usd: number | null;
  market_cap_usd: number | null;
  usd_price: number | null;
  price_strk?: number | null;
  market_cap_strk?: number | null;
  liquidity_strk?: number | null;
  volume24hUsd: number;
  liquidityUsd: number | null;
  trades24h: number;
  buys24h: number;
  trendScore?: number;
  lastBuyAt?: number | null;
  dexes: string[];
  sources: string[];
  created_at?: string | null;
  source?: string;
  isOurLaunch?: boolean;
  quoteSymbol?: "STRK" | "USDC";
  positionId?: string;
  creator?: string;
  blockNumber?: number;
  change24h?: number | null;
};

// The official KUBO token is always listed first, and labelled as pinned.
const KUBO = BigInt("0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4");
const isKubo = (address: string) => BigInt(address) === KUBO;
const HIDDEN_TOKEN = "0x3d81270cf581b79e34e0d30cc499d92a4c16bb47a6fa475416f068ddf3843cd";
const isHiddenToken = (address: string) => address.toLowerCase() === HIDDEN_TOKEN;
const tabs = [["trending", "Trending"], ["all", "All markets"], ["new", "New launches"], ["kubofun", "KuboFun"]] as const;
type View = (typeof tabs)[number][0];
type LayoutMode = "showcase" | "cards" | "list";
const layoutOptions: Array<[LayoutMode, string]> = [["showcase", "Showcase"], ["cards", "Cards"], ["list", "List"]];
const sortOptions = [["trending", "Trending"], ["volume", "Volume"], ["gainers", "Gainers"], ["losers", "Losers"], ["liquidity", "Liquidity"], ["trades", "Trades"], ["newest", "Newest"], ["mc", "Market cap"]] as const;

async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
) {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        await worker(items[index]);
      }
    },
  );
  await Promise.all(workers);
}

function Change({ value }: { value?: number | null }) {
  if (value == null) return <span className="text-slate-500">—</span>;
  return <span className={value < 0 ? "kubofun-negative-change" : "kubofun-positive-change"}>{value > 0 ? "+" : ""}{value.toFixed(2)}%</span>;
}

function shortAddress(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value;
}

function money(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1_000_000_000) return "$" + (value / 1_000_000_000).toFixed(2) + "B";
  if (value >= 1_000_000) return "$" + (value / 1_000_000).toFixed(2) + "M";
  if (value >= 1_000) return "$" + (value / 1_000).toFixed(2) + "K";
  return "$" + value.toFixed(2);
}

function tokenPrice(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumSignificantDigits: 6,
  }).format(value);
}

export default function ExploreMarkets({
  initialView = "trending",
  factoryOnly = false,
}: {
  initialView?: View;
  factoryOnly?: boolean;
}) {
  const [tokens, setTokens] = useState<MarketToken[]>([]);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState("");
  const [view, setView] = useState<View>(initialView);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("cards");
  const [sort, setSort] = useState<(typeof sortOptions)[number][0]>(factoryOnly ? "newest" : "trending");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sourceCount, setSourceCount] = useState(0);
  const [marketVolume24hUsd, setMarketVolume24hUsd] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const TOKENS_PER_PAGE = 20;

  useEffect(() => {
    let active = true;
    async function loadMarkets() {
      setLoading(true);
      setError("");
      try {
        const [marketResponse, launchResponse, newestResponse] = await Promise.all([
          fetch("/api/markets", { cache: "no-store" }),
          fetch("/api/launches", { cache: "no-store" }),
          fetch("/api/new-tokens", { cache: "no-store" }),
        ]);
        const [marketData, launchData, newestData] = await Promise.all([
          marketResponse.json(),
          launchResponse.json(),
          newestResponse.json(),
        ]);
        if (!marketResponse.ok || marketData.success === false) {
          throw new Error(marketData.error || "Market index is temporarily unavailable.");
        }
        if (factoryOnly && (!launchResponse.ok || launchData?.success !== true || !Array.isArray(launchData.launches))) {
          throw new Error(launchData?.error || "KuboFun factory launches are temporarily unavailable.");
        }
        setMarketVolume24hUsd(
          Number(marketData.volume24hUsd) > 0 ? Number(marketData.volume24hUsd) : null,
        );

        const merged = new Map<string, MarketToken>();
        for (const item of (Array.isArray(marketData.tokens) ? marketData.tokens : [])) {
          const address = String(item.address || "");
          if (!address) continue;
          merged.set(address.toLowerCase(), {
            address,
            name: item.name || "Unknown token",
            symbol: item.symbol || "UNKNOWN",
            decimals: Number(item.decimals ?? 18),
            logo_url: item.logo_url || null,
            fdv_usd: Number(item.fdv_usd) > 0 ? Number(item.fdv_usd) : null,
            market_cap_usd: Number(item.market_cap_usd) > 0 ? Number(item.market_cap_usd) : null,
            usd_price: Number(item.usd_price) > 0 ? Number(item.usd_price) : null,
            price_strk: Number(item.price_strk) > 0 ? Number(item.price_strk) : null,
            volume24hUsd: Number(item.volume24hUsd) || 0,
            liquidityUsd: Number(item.liquidityUsd) || 0,
            trades24h: Number(item.trades24h) || 0,
            buys24h: Number(item.buys24h) || 0,
            trendScore: Number(item.trendScore) || 0,
            lastBuyAt: Number(item.lastBuyAt) || null,
            change24h: item.change24h ?? null,
            dexes: Array.isArray(item.dexes) ? item.dexes : [],
            sources: Array.isArray(item.sources) ? item.sources : [],
            created_at: item.created_at || null,
          });
        }

        const newestTokens = Array.isArray(newestData?.tokens) ? newestData.tokens : [];
        for (const item of newestTokens) {
          const address = String(item.address || "");
          if (!address) continue;
          const key = address.toLowerCase();
          const existing = merged.get(key);
          merged.set(key, {
            address,
            name: item.name || existing?.name || "Unknown token",
            symbol: item.symbol || existing?.symbol || "UNKNOWN",
            decimals: Number(item.decimals ?? existing?.decimals ?? 18),
            logo_url: item.logo_url || existing?.logo_url || null,
            fdv_usd: Number(item.fdv_usd) > 0 ? Number(item.fdv_usd) : existing?.fdv_usd ?? null,
            market_cap_usd: Number(item.market_cap_usd) > 0 ? Number(item.market_cap_usd) : existing?.market_cap_usd ?? null,
            usd_price: Number(item.usd_price) > 0 ? Number(item.usd_price) : existing?.usd_price ?? null,
            price_strk: existing?.price_strk ?? null,
            volume24hUsd: existing?.volume24hUsd ?? 0,
            liquidityUsd: existing?.liquidityUsd ?? 0,
            trades24h: existing?.trades24h ?? 0,
            buys24h: existing?.buys24h ?? 0,
            trendScore: existing?.trendScore ?? 0,
            lastBuyAt: existing?.lastBuyAt ?? null,
            dexes: existing?.dexes ?? [],
            sources: Array.from(new Set([...(existing?.sources ?? []), "Launchy"])),
            created_at: item.created_at || existing?.created_at || null,
            source: "Launchy",
            isOurLaunch: existing?.isOurLaunch ?? false,
          });
        }

        const launches = Array.isArray(launchData?.launches) ? launchData.launches : [];
        for (const launch of launches) {
          const address = String(launch.token || "");
          if (!address) continue;
          const key = address.toLowerCase();
          const existing = merged.get(key);
          merged.set(key, {
            address,
            name: launch.name || existing?.name || "Unknown token",
            symbol: launch.symbol || existing?.symbol || "UNKNOWN",
            decimals: Number(launch.decimals ?? existing?.decimals ?? 18),
            logo_url: launch.logoUrl || existing?.logo_url || null,
            fdv_usd: Number(launch.fdv_usd) > 0 ? Number(launch.fdv_usd) : null,
            market_cap_usd: Number(launch.market_cap_usd) > 0 ? Number(launch.market_cap_usd) : null,
            usd_price: Number(launch.usd_price) > 0 ? Number(launch.usd_price) : null,
            price_strk: Number(launch.price_strk) > 0 ? Number(launch.price_strk) : null,
            market_cap_strk: Number(launch.market_cap_strk) > 0 ? Number(launch.market_cap_strk) : null,
            liquidity_strk: Number(launch.liquidity_strk) > 0 ? Number(launch.liquidity_strk) : null,
            volume24hUsd: existing?.volume24hUsd ?? 0,
            liquidityUsd: Number(launch.liquidityUsd) > 0 ? Number(launch.liquidityUsd) : null,
            trades24h: existing?.trades24h ?? 0,
            buys24h: existing?.buys24h ?? 0,
            trendScore: existing?.trendScore ?? 0,
            lastBuyAt: existing?.lastBuyAt ?? null,
            dexes: existing?.dexes ?? [],
            sources: Array.from(new Set([...(existing?.sources ?? []), "KuboFun Factory"])),
            created_at: existing?.created_at ?? null,
            source: "KuboFun Factory",
            isOurLaunch: true,
            change24h: existing?.change24h ?? null,
            positionId: launch.positionId,
            creator: launch.creator,
            blockNumber: Number(launch.blockNumber) || undefined,
          });
        }

        // Always include the official KUBO token on the factory Launches page.
        // It must remain visible even when the market index does not return it.
        const kuboEntry = [...merged.entries()].find(([, token]) => isKubo(token.address));
        const existingKubo = kuboEntry?.[1];
        if (kuboEntry) merged.delete(kuboEntry[0]);
        const kuboAddress = `0x${KUBO.toString(16)}`;
        merged.set(kuboAddress, {
          address: existingKubo?.address || kuboAddress,
          name: "KuboFun",
          symbol: "KUBO",
          decimals: 18,
          logo_url: existingKubo?.logo_url || "/kubofun-logo-clear.png",
          fdv_usd: existingKubo?.fdv_usd ?? null,
          market_cap_usd: existingKubo?.market_cap_usd ?? null,
          usd_price: existingKubo?.usd_price ?? null,
          price_strk: existingKubo?.price_strk ?? null,
          market_cap_strk: existingKubo?.market_cap_strk ?? null,
          liquidity_strk: existingKubo?.liquidity_strk ?? null,
          volume24hUsd: existingKubo?.volume24hUsd ?? 0,
          liquidityUsd: existingKubo?.liquidityUsd ?? null,
          trades24h: existingKubo?.trades24h ?? 0,
          buys24h: existingKubo?.buys24h ?? 0,
          trendScore: existingKubo?.trendScore ?? 0,
          lastBuyAt: existingKubo?.lastBuyAt ?? null,
          dexes: existingKubo?.dexes ?? [],
          sources: Array.from(new Set([...(existingKubo?.sources ?? []), "KuboFun"])),
          created_at: existingKubo?.created_at || "2026-12-21",
          source: "KuboFun",
          isOurLaunch: true,
          change24h: existingKubo?.change24h ?? null,
        });

        // Render the base market list immediately. Pool summaries enrich it
        // in the background, so slow external market data never blocks the page.
        if (!active) return;
        setTokens(Array.from(merged.values()));
        const activeMarketFeeds = Object.values(marketData.sourceStatus || {}).filter((count) => Number(count) > 0).length;
        setSourceCount(activeMarketFeeds + (launchData?.success && launches.length > 0 ? 1 : 0));
        if (!marketData.success && !launchData?.success) setError("Market sources did not return token data.");
        setLoading(false);

        // Fill price and 24h volume for KuboFun launches from their own pools.
        await mapWithConcurrency(launches.slice(0, 12), 3, async (launch: any) => {
          const row = merged.get(String(launch.token).toLowerCase());
          if (!row) return;
          const query = new URLSearchParams({
            token: row.address,
            quoteAsset: launch.quoteSymbol || "STRK",
            interval: "300",
            summary: "1",
            positionId: String(launch.positionId ?? ""),
          });
          const stats = await fetch(`/api/kubo/pool?${query}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
          if (!stats?.success) return;
          if (Number(stats.currentPrice) > 0) {
            row.usd_price = Number(stats.currentPrice);
            const rawSupply = Number(launch.tokenSupply ?? launch.totalSupply);
            const decimals = Number(row.decimals ?? launch.decimals ?? 18);
            const totalSupply = Number.isFinite(rawSupply) && rawSupply > 0 && Number.isFinite(decimals) && decimals >= 0
              ? rawSupply / Math.pow(10, decimals)
              : 0;
            if (totalSupply > 0) {
              row.market_cap_usd = Number(stats.currentPrice) * totalSupply;
            }
          }
          if (Number(stats.currentPriceQuote) > 0 && launch.quoteSymbol === "STRK") {
            row.price_strk = Number(stats.currentPriceQuote);
          }
          if (Number(stats.volume24h) > 0) row.volume24hUsd = Number(stats.volume24h);
          if (Number(stats.tradeCount) > 0) row.trades24h = Number(stats.tradeCount);
          if (typeof stats.priceChange24h === "number" && Number.isFinite(stats.priceChange24h)) {
            row.change24h = stats.priceChange24h;
          }
        });

        if (!active) return;
        setTokens(Array.from(merged.values()));
      } catch (cause) {
        if (active) setError(friendlyMessage(cause, "Could not load Starknet markets."));
      } finally {
        if (active) setLoading(false);
      }
    }
    loadMarkets();
    const interval = window.setInterval(loadMarkets, 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let rows = tokens.filter((token) => {
      // Factory launches must remain visible even if an address is hidden from general market discovery.
      if (!factoryOnly && isHiddenToken(token.address)) return false;
      if (factoryOnly && !token.isOurLaunch && !isKubo(token.address)) return false;
      if (view === "new" && !token.isOurLaunch && !token.sources.includes("Launchy")) return false;
      if (view === "kubofun" && !token.isOurLaunch && !isKubo(token.address)) return false;
      if (view === "trending" && !isKubo(token.address) && (token.trendScore ?? 0) <= 0 && token.buys24h <= 0 && !(token.isOurLaunch && token.trades24h > 0)) return false;
      if (needle && ![token.name, token.symbol, token.address, ...token.sources].some((value) => value?.toLowerCase().includes(needle))) return false;
      return true;
    });
    rows = [...rows].sort((a, b) => {
      const pinned = Number(isKubo(b.address)) - Number(isKubo(a.address));
      if (pinned !== 0) return pinned;
      if (sort === "newest") {
        const newest = (token: MarketToken) =>
          token.lastBuyAt || Date.parse(token.created_at || "") || token.blockNumber || 0;
        return newest(b) - newest(a);
      }
      if (sort === "volume") return b.volume24hUsd - a.volume24hUsd;
      if (sort === "liquidity") return (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0);
      if (sort === "trades") return b.trades24h - a.trades24h;
      if (sort === "gainers" || sort === "losers") {
        if (a.change24h == null && b.change24h == null) return 0;
        if (a.change24h == null) return 1;
        if (b.change24h == null) return -1;
        return sort === "gainers" ? b.change24h - a.change24h : a.change24h - b.change24h;
      }
      if (sort === "mc") return (b.market_cap_usd || 0) - (a.market_cap_usd || 0);
      const score = (token: MarketToken) => (token.trendScore ?? 0) * 1000 + Math.log1p(token.volume24hUsd) * 3 + Math.log1p(token.buys24h) * 2 + Math.log1p(token.trades24h) * 0.75;
      return score(b) - score(a) || b.volume24hUsd - a.volume24hUsd || b.buys24h - a.buys24h || Date.parse(b.created_at || "") - Date.parse(a.created_at || "");
    });
    return rows;
  }, [tokens, query, view, sort, factoryOnly]);

  const totalVolume = marketVolume24hUsd;
  const totalPages = Math.max(1, Math.ceil(filtered.length / TOKENS_PER_PAGE));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedTokens = filtered.slice((safeCurrentPage - 1) * TOKENS_PER_PAGE, safeCurrentPage * TOKENS_PER_PAGE);

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F3F0E8] sm:px-6 lg:px-10 kubofun-explore-page">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col gap-5 border-b border-white/10 pb-7 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-slate-400">{factoryOnly ? "KuboFun factory · Starknet Mainnet" : "Starknet ecosystem"}</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{factoryOnly ? "Launches" : "Markets"}</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">{factoryOnly ? "Tokens deployed directly through the KuboFun factory. KUBO stays pinned at the top." : "Explore Starknet tokens and KuboFun launches with direct Ekubo liquidity."}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/#create-token" className="kubo-primary-cta rounded-xl px-4 py-2.5 text-sm transition-colors">Launch a Token</Link>
          </div>
        </div>

        {!factoryOnly && <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Source feeds</span>
          <Link href="/markets/sources/ekubo" className="rounded-full border border-white/15 bg-[#202E40] px-3 py-1.5 text-xs font-medium hover:bg-[#26364B]">Ekubo</Link>
          <Link href="/markets/sources/dex-screener" className="rounded-full border border-white/15 bg-[#202E40] px-3 py-1.5 text-xs font-medium hover:bg-[#26364B]">DEX Screener</Link>
          <Link href="/markets/sources/launchy" className="rounded-full border border-white/15 bg-[#202E40] px-3 py-1.5 text-xs font-medium hover:bg-[#26364B]">Launchy</Link>
        </div>}

        <div className="mt-7 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {!factoryOnly && <div className="flex flex-wrap gap-2">
            {tabs.map(([item, label]) => (
              <button key={item} onClick={() => { setView(item); setCurrentPage(1); }} className={`rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${view === item ? "border-[#D8B66C] bg-[#D8B66C] text-[#101A2A]" : "border-white/15 bg-[#202E40] text-slate-300"}`}>
                {label}
              </button>
            ))}
          </div>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <input value={query} onChange={(event) => { setQuery(event.target.value); setCurrentPage(1); }} placeholder="Search name, ticker or address" className="min-w-0 rounded-xl border border-white/15 bg-[#202E40] px-4 py-2.5 text-sm outline-none focus:border-[#D6B66C] sm:w-72" />
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#182333] p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">View</span>
            {layoutOptions.map(([mode, label]) => (
              <button key={mode} type="button" onClick={() => { setLayoutMode(mode); setCurrentPage(1); }} aria-pressed={layoutMode === mode} className={`rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${layoutMode === mode ? "border-[#D6B66C] bg-[#D6B66C] text-[#101A2A]" : "border-white/15 bg-[#202E40] text-slate-300 hover:border-[#D6B66C]/60"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">Sort by</span>
            {sortOptions.map(([value, label]) => (
              <button key={value} type="button" onClick={() => { setSort(value); setCurrentPage(1); }} aria-pressed={sort === value} className={`rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${sort === value ? "border-[#D6B66C] bg-[#D6B66C] text-[#101A2A]" : "border-white/15 bg-[#202E40] text-slate-300 hover:border-[#D6B66C]/60"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#202E40] px-5 py-16 text-center text-sm text-slate-400">Loading Starknet markets…</div>
        ) : error && tokens.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#202E40] px-5 py-16 text-center text-sm text-slate-400">{error}</div>
        ) : filtered.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#202E40] px-5 py-16 text-center text-sm text-slate-400">No tokens match this search.</div>
        ) : (
          <>
            {layoutMode === "list" ? (
              <div className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-[#202E40]">
                <div className="hidden grid-cols-[minmax(0,2fr)_repeat(5,minmax(80px,1fr))_auto] gap-4 border-b border-white/10 bg-[#182333] px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:grid">
                  <span>Token</span><span>Price</span><span>24h</span><span>Market cap</span><span>24h volume</span><span>24h trades</span><span></span>
                </div>
                {paginatedTokens.map((token, index) => {
                  const href = `/token/${encodeURIComponent(token.address)}`;
                  const pinned = isKubo(token.address);
                  const rank = (safeCurrentPage - 1) * TOKENS_PER_PAGE + index + 1;
                  return (
                    <div key={token.address} className={`grid grid-cols-1 gap-3 border-b border-white/5 px-4 py-3 last:border-b-0 sm:grid-cols-[minmax(0,2fr)_repeat(5,minmax(80px,1fr))_auto] sm:items-center sm:gap-4 ${pinned ? "bg-[#26364B]" : "hover:bg-[#26364B]/60"}`}>
                      <Link href={href} className="flex min-w-0 items-center gap-3">
                        {token.logo_url ? <img src={token.logo_url} alt={`${token.name} logo`} className="h-10 w-10 shrink-0 rounded-full border border-white/10 bg-[#182333] object-cover" /> : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#182333] text-sm font-bold">{token.symbol.slice(0, 1)}</span>}
                        <span className="min-w-0"><span className="block truncate text-sm font-bold text-[#F3F0E8]">{token.name}<VerifiedBadge address={token.address} /> <span className="text-slate-400">{token.symbol}</span></span><span className="block truncate text-[11px] text-slate-500">{pinned ? "OFFICIAL · PINNED" : `#${rank}`} · {shortAddress(token.address)}</span></span>
                      </Link>
                      <div className="flex items-center justify-between sm:block"><span className="text-[10px] text-slate-500 sm:hidden">Price</span><span className="text-sm font-semibold tabular-nums">{tokenPrice(token.usd_price)}</span></div>
                      <div className="flex items-center justify-between sm:block"><span className="text-[10px] text-slate-500 sm:hidden">24h</span><span className="text-sm font-semibold tabular-nums"><Change value={token.change24h} /></span></div>
                      <div className="flex items-center justify-between sm:block"><span className="text-[10px] text-slate-500 sm:hidden">Market cap</span><span className="text-sm font-semibold tabular-nums">{money(token.market_cap_usd)}</span></div>
                      <div className="flex items-center justify-between sm:block"><span className="text-[10px] text-slate-500 sm:hidden">24h volume</span><span className="text-sm font-semibold tabular-nums">{money(token.volume24hUsd)}</span></div>
                      <div className="flex items-center justify-between sm:block"><span className="text-[10px] text-slate-500 sm:hidden">24h trades</span><span className="text-sm font-semibold tabular-nums">{token.trades24h.toLocaleString()}</span></div>
                      <div className="flex items-center justify-end gap-2">
                        <button type="button" title={token.address} onClick={() => { void navigator.clipboard.writeText(token.address).then(() => setCopied(token.address)); }} className="rounded-lg border border-white/15 px-2.5 py-2 text-xs font-semibold text-slate-300 transition hover:border-[#D6B66C]">{copied === token.address ? "Copied" : "Copy CA"}</button>
                        <Link href={href} className="rounded-lg bg-[#D6B66C] px-3 py-2 text-xs font-bold text-[#101A2A] transition hover:bg-[#E8CB82]">Trade</Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={`mt-4 grid grid-cols-1 gap-3 ${layoutMode === "showcase" ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
                {paginatedTokens.map((token, index) => {
                  const href = `/token/${encodeURIComponent(token.address)}`;
                  const pinned = isKubo(token.address);
                  const rank = (safeCurrentPage - 1) * TOKENS_PER_PAGE + index + 1;
                  const showcase = layoutMode === "showcase";
                  return (
                    <article key={token.address} className={showcase ? "relative isolate flex min-h-[300px] flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#101A2A] p-4 transition hover:border-[#D6B66C]/60 hover:shadow-xl " + (pinned ? "border-[#D6B66C]/60" : "") : "rounded-2xl border border-white/10 bg-[#202E40] p-4 transition hover:border-[#D6B66C]/50 hover:shadow-lg " + (pinned ? "border-[#D6B66C]/50 bg-[#26364B]" : "")}>
                      {showcase && token.logo_url ? <img src={token.logo_url} alt="" className="absolute inset-0 -z-20 h-full w-full object-cover transition duration-500 hover:scale-105" /> : null}
                      {showcase && !token.logo_url ? <div className="absolute inset-0 -z-20 flex items-center justify-center bg-gradient-to-br from-[#26364B] via-[#101A2A] to-[#6D5428]"><span className="text-[180px] font-black text-[#D6B66C]/20">{token.symbol.slice(0, 1)}</span></div> : null}
                      {showcase ? <div className="absolute inset-0 -z-10 bg-gradient-to-t from-[#080D16]/95 via-[#101A2A]/45 to-[#101A2A]/25" /> : null}
                      {showcase ? (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${pinned ? "border-[#D6B66C]/50 bg-[#101A2A]/75 text-[#F1D99C]" : "border-white/20 bg-[#101A2A]/70 text-white/90"}`}>{pinned ? "OFFICIAL · PINNED" : `#${rank}`}</span>
                            <Link href={href} className="rounded-full border border-white/25 bg-[#101A2A]/70 px-3 py-1.5 text-[10px] font-bold text-white backdrop-blur-sm">View token ↗</Link>
                          </div>
                          <div className="mt-auto">
                            <Link href={href} className="block text-left">
                              <span className="block truncate text-2xl font-black text-white drop-shadow-lg">{token.name}<VerifiedBadge address={token.address} /></span>
                              <span className="mt-1 block text-sm font-semibold text-white/80">{token.symbol} · {shortAddress(token.address)}</span>
                            </Link>
                            <div className="mt-5 grid grid-cols-2 xl:grid-cols-4 gap-2 rounded-xl border border-white/15 bg-[#101A2A]/75 p-3 text-left backdrop-blur-sm">
                              <div><p className="text-[9px] font-semibold uppercase tracking-wider text-white/60">Price</p><p className="mt-1 truncate text-sm font-bold tabular-nums text-white">{tokenPrice(token.usd_price)}</p></div>
                              <div><p className="text-[9px] font-semibold uppercase tracking-wider text-white/60">Market cap</p><p className="mt-1 truncate text-sm font-bold tabular-nums text-white">{money(token.market_cap_usd)}</p></div>
                              <div><p className="text-[9px] font-semibold uppercase tracking-wider text-white/60">24h volume</p><p className="mt-1 truncate text-sm font-bold tabular-nums text-white">{money(token.volume24hUsd)}</p></div>
                              <div><p className="text-[9px] font-semibold uppercase tracking-wider text-white/60">24h trades</p><p className="mt-1 truncate text-sm font-bold tabular-nums text-white">{token.trades24h.toLocaleString()}</p></div>
                            </div>
                            <div className="mt-3 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white/90">24H <Change value={token.change24h} /></span>
                              <div className="flex shrink-0 items-center gap-2">
                                <button type="button" title={token.address} onClick={() => { void navigator.clipboard.writeText(token.address).then(() => setCopied(token.address)); }} className="rounded-lg border border-white/25 bg-[#101A2A]/70 px-2.5 py-2 text-xs font-semibold text-white backdrop-blur-sm">{copied === token.address ? "Copied" : "Copy CA"}</button>
                                <Link href={href} className="rounded-lg bg-[#D6B66C] px-3 py-2 text-xs font-bold text-[#101A2A] transition hover:bg-[#E8CB82]">Trade</Link>
                              </div>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-3">
                            <Link href={href} className="flex min-w-0 items-center gap-3">
                              {token.logo_url ? <img src={token.logo_url} alt={`${token.name} logo`} className="h-12 w-12 shrink-0 rounded-full border border-white/10 bg-[#182333] object-cover" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#182333] text-lg font-bold">{token.symbol.slice(0, 1)}</span>}
                              <span className="min-w-0"><span className="block truncate text-sm font-bold text-[#F3F0E8]">{token.name}<VerifiedBadge address={token.address} /></span><span className="mt-0.5 block truncate text-xs text-slate-400">{token.symbol} · {shortAddress(token.address)}</span></span>
                            </Link>
                            <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold ${pinned ? "border-[#D6B66C]/50 bg-[#D6B66C]/15 text-[#E8CB82]" : "border-white/10 bg-[#182333] text-slate-400"}`}>{pinned ? "OFFICIAL · PINNED" : `#${rank}`}</span>
                          </div>
                          <div className="mt-4 grid grid-cols-2 xl:grid-cols-4 gap-3 rounded-xl border border-white/5 bg-[#182333] p-3 text-left">
                            <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Price</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-slate-100">{tokenPrice(token.usd_price)}</p></div>
                            <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Market cap</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-slate-100">{money(token.market_cap_usd)}</p></div>
                            <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">24h volume</p><p className="mt-1 text-sm font-semibold tabular-nums text-slate-100">{money(token.volume24hUsd)}</p></div>
                            <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">24h trades</p><p className="mt-1 text-sm font-semibold tabular-nums text-slate-100">{token.trades24h.toLocaleString()}</p></div>
                          </div>
                          <div className="mt-3 flex items-center justify-between gap-2">
                            <div className="flex gap-3 text-xs font-semibold tabular-nums"><span>24H <Change value={token.change24h} /></span></div>
                            <div className="flex shrink-0 items-center gap-2">
                              <button type="button" title={token.address} onClick={() => { void navigator.clipboard.writeText(token.address).then(() => setCopied(token.address)); }} className="rounded-lg border border-white/15 px-2.5 py-2 text-xs font-semibold text-slate-300 transition hover:border-[#D6B66C]">{copied === token.address ? "Copied" : "Copy CA"}</button>
                              <Link href={href} className="rounded-lg bg-[#D6B66C] px-3 py-2 text-xs font-bold text-[#101A2A] transition hover:bg-[#E8CB82]">Trade</Link>
                            </div>
                          </div>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
            <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-400">Showing {(safeCurrentPage - 1) * TOKENS_PER_PAGE + 1}–{Math.min(safeCurrentPage * TOKENS_PER_PAGE, filtered.length)} of {filtered.length} tokens</p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} disabled={safeCurrentPage === 1} className="rounded-lg border border-[#BFB7A5] bg-[#202E40] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#B58A2A] hover:bg-[#26364B] disabled:cursor-not-allowed disabled:opacity-40">Previous</button>
                {Array.from({ length: totalPages }, (_, index) => index + 1).map((page) => (
                  <button key={page} type="button" onClick={() => setCurrentPage(page)} aria-current={safeCurrentPage === page ? "page" : undefined} className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${safeCurrentPage === page ? "border-[#D6B66C] bg-[#D6B66C] text-[#101A2A]" : "border-[#BFB7A5] bg-[#202E40] text-slate-200 hover:border-[#B58A2A] hover:bg-[#26364B]"}`}>{page}</button>
                ))}
                <button type="button" onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))} disabled={safeCurrentPage === totalPages} className="rounded-lg border border-[#BFB7A5] bg-[#202E40] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#B58A2A] hover:bg-[#26364B] disabled:cursor-not-allowed disabled:opacity-40">Next</button>
              </div>
            </div>
          </>
        )}
        <p className="mt-4 text-[11px] leading-5 text-[#9CA3AF]">{factoryOnly ? "Only tokens emitted by the configured KuboFun Mainnet factory are included. KUBO is pinned as the official ecosystem token. Market metrics appear only when supported data is available." : "Market coverage is based on the connected Starknet indexers and exchange feeds. Tokens without indexed activity or supported market pairs may not appear yet; prices and liquidity are shown only when a source provides them."}</p>
      </div>
    </main>
  );
}
