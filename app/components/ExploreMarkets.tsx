"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import TokenLogo from "./TokenLogo";

type MarketToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url: string | null;
  fdv_usd: number | null;
  usd_price: number | null;
  price_strk?: number | null;
  market_cap_strk?: number | null;
  liquidity_strk?: number | null;
  volume24hUsd: number;
  liquidityUsd: number | null;
  trades24h: number;
  dexes: string[];
  sources: string[];
  created_at?: string | null;
  source?: string;
  isOurLaunch?: boolean;
  quoteSymbol?: "STRK" | "USDC";
  positionId?: string;
  creator?: string;
  blockNumber?: number;
};

function shortAddress(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value;
}

function money(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  return `$${value.toFixed(2)}`;
}

function price(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value < 0.000001) return value.toExponential(2);
  if (value < 0.01) return value.toFixed(8);
  if (value < 1) return value.toFixed(5);
  return value.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function strkAmount(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return `${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value)} STRK`;
}

function tokenPrice(usd: number | null | undefined, strk: number | null | undefined) {
  if (usd != null && Number.isFinite(usd) && usd > 0) return `${price(usd)}`;
  if (strk != null && Number.isFinite(strk) && strk > 0) return `${price(strk)} STRK`;
  return "—";
}

export default function ExploreMarkets({
  initialView = "all",
}: {
  initialView?: "all" | "trending" | "new";
}) {
  const [tokens, setTokens] = useState<MarketToken[]>([]);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"all" | "trending" | "new">(initialView);
  const [sort, setSort] = useState<"activity" | "volume" | "liquidity" | "fdv">("activity");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sourceCount, setSourceCount] = useState(0);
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
            usd_price: Number(item.usd_price) > 0 ? Number(item.usd_price) : null,
            volume24hUsd: Number(item.volume24hUsd) || 0,
            liquidityUsd: Number(item.liquidityUsd) || 0,
            trades24h: Number(item.trades24h) || 0,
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
            usd_price: Number(item.usd_price) > 0 ? Number(item.usd_price) : existing?.usd_price ?? null,
            volume24hUsd: existing?.volume24hUsd ?? 0,
            liquidityUsd: existing?.liquidityUsd ?? 0,
            trades24h: existing?.trades24h ?? 0,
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
            logo_url: launch.logo_url || launch.logoUrl || existing?.logo_url || null,
            fdv_usd: Number(launch.fdv_usd) > 0 ? Number(launch.fdv_usd) : null,
            usd_price: Number(launch.usd_price) > 0 ? Number(launch.usd_price) : null,
            price_strk: Number(launch.price_strk) > 0 ? Number(launch.price_strk) : null,
            market_cap_strk: Number(launch.market_cap_strk) > 0 ? Number(launch.market_cap_strk) : null,
            liquidity_strk: Number(launch.liquidity_strk) > 0 ? Number(launch.liquidity_strk) : null,
            volume24hUsd: existing?.volume24hUsd ?? 0,
            liquidityUsd: Number(launch.liquidityUsd) > 0 ? Number(launch.liquidityUsd) : null,
            trades24h: existing?.trades24h ?? 0,
            dexes: existing?.dexes ?? [],
            sources: Array.from(new Set([...(existing?.sources ?? []), "KuboFun Factory"])),
            created_at: existing?.created_at ?? null,
            source: "KuboFun Factory",
            isOurLaunch: true,
            positionId: launch.positionId,
            creator: launch.creator,
            blockNumber: Number(launch.blockNumber) || undefined,
          });
        }

        if (!active) return;
        const rows = Array.from(merged.values());
        setTokens(rows);
        const activeMarketFeeds = Object.values(marketData.sourceStatus || {}).filter((count) => Number(count) > 0).length;
        setSourceCount(activeMarketFeeds + (launchData?.success && launches.length > 0 ? 1 : 0));
        if (!marketData.success && !launchData?.success) setError("Market sources did not return token data.");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load Starknet markets.");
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
      if (view === "new" && !token.isOurLaunch && !token.sources.includes("Launchy")) return false;
      if (needle && ![token.name, token.symbol, token.address, ...token.sources].some((value) => value?.toLowerCase().includes(needle))) return false;
      return true;
    });
    rows = [...rows].sort((a, b) => {
      if (view === "new") return (b.blockNumber || 0) - (a.blockNumber || 0);
      if (sort === "volume") return b.volume24hUsd - a.volume24hUsd;
      if (sort === "liquidity") return (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0);
      if (sort === "fdv") return (b.fdv_usd || 0) - (a.fdv_usd || 0);
      return (b.volume24hUsd * 3 + (b.liquidityUsd ?? 0) + b.trades24h * 10) - (a.volume24hUsd * 3 + (a.liquidityUsd ?? 0) + a.trades24h * 10);
    });
    rows.sort((a, b) => Number(b.address.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4") - Number(a.address.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4"));
    return rows;
  }, [tokens, query, view, sort]);

  const totalVolume = tokens.reduce((sum, token) => sum + token.volume24hUsd, 0);
  const totalPages = Math.max(1, Math.ceil(filtered.length / TOKENS_PER_PAGE));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedTokens = filtered.slice((safeCurrentPage - 1) * TOKENS_PER_PAGE, safeCurrentPage * TOKENS_PER_PAGE);

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F3F0E8] sm:px-6 lg:px-10 kubofun-explore-page">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col gap-5 border-b border-white/10 pb-7 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-slate-400">Starknet ecosystem</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Markets</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">Explore Starknet tokens and KuboFun launches with direct Ekubo liquidity.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/discover" className="rounded-xl border border-white/15 bg-[#202E40] px-4 py-2.5 text-sm font-semibold text-slate-100 hover:bg-[#26364B]">Our launches</Link>
            <Link href="/#create-token" className="kubo-primary-cta rounded-xl px-4 py-2.5 text-sm transition-colors">Launch a Token</Link>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Source feeds</span>
          <Link href="/markets/sources/ekubo" className="rounded-full border border-white/15 bg-[#202E40] px-3 py-1.5 text-xs font-medium hover:bg-[#26364B]">Ekubo</Link>
          <Link href="/markets/sources/dex-screener" className="rounded-full border border-white/15 bg-[#202E40] px-3 py-1.5 text-xs font-medium hover:bg-[#26364B]">DEX Screener</Link>
          <Link href="/markets/sources/launchy" className="rounded-full border border-white/15 bg-[#202E40] px-3 py-1.5 text-xs font-medium hover:bg-[#26364B]">Launchy</Link>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-xs font-medium text-slate-400">Indexed tokens</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{tokens.length.toLocaleString()}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-xs font-medium text-slate-400">Combined 24h volume</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{money(totalVolume)}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-xs font-medium text-slate-400">Active data feeds</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{sourceCount}</p>
          </div>
        </div>

        <div className="mt-7 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {(["all", "trending", "new"] as const).map((item) => (
              <button key={item} onClick={() => { setView(item); setCurrentPage(1); }} className={`rounded-xl border px-4 py-2.5 text-sm font-semibold capitalize transition-colors ${view === item ? "border-[#D6B66C] bg-[#D6B66C] text-[#101A2A] shadow-sm" : "border-white/15 bg-[#202E40] text-slate-200 hover:border-[#D6B66C] hover:bg-[#26364B]"}`}>
                {item === "all" ? "All markets" : item === "new" ? "New launches" : "Trending"}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input value={query} onChange={(event) => { setQuery(event.target.value); setCurrentPage(1); }} placeholder="Search name, ticker or address" className="min-w-0 rounded-xl border border-white/15 bg-[#202E40] px-4 py-2.5 text-sm outline-none focus:border-[#555555] sm:w-72" />
            <select value={sort} onChange={(event) => { setSort(event.target.value as typeof sort); setCurrentPage(1); }} className="rounded-xl border border-white/15 bg-[#202E40] px-3 py-2.5 text-sm text-slate-200 outline-none">
              <option value="activity">Most active</option>
              <option value="volume">24h volume</option>
              <option value="liquidity">Liquidity</option>
              <option value="fdv">FDV</option>
            </select>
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
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {paginatedTokens.map((token) => (
                <Link key={token.address} href={`/token/${encodeURIComponent(token.address)}`} className="group min-w-0 rounded-xl border border-white/10 bg-[#202E40] p-4 shadow-[0_2px_10px_rgba(21,23,26,0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-[#D6B66C] hover:shadow-[0_10px_28px_rgba(21,23,26,0.09)]">
                  <div className="flex items-start gap-3">
                    <TokenLogo src={token.logo_url} symbol={token.symbol} className="h-10 w-10 border border-white/15 bg-[#202E40]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h2 className="truncate text-base font-bold text-[#F3F0E8] group-hover:text-[#E5C47D]">{token.name}</h2>
                        {token.address.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4" && <span title="Official Kubofun token — verified" aria-label="Official Kubofun token — verified" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#D6B66C] bg-[#D6B66C]/15 text-xs font-black text-[#E5C47D]">✓</span>}
                        {token.isOurLaunch && <span className="shrink-0 rounded-md border border-[#D6B66C] bg-[#D8B66C]/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#765713]">KuboFun</span>}
                      </div>
                      <p className="mt-1 truncate text-xs font-medium text-slate-400">{token.symbol} · {shortAddress(token.address)}</p>
                      <p className="mt-1 truncate text-[10px] text-slate-500">{token.sources.join(" · ") || token.source || "Starknet"}</p>
                    </div>
                    <span className="text-lg text-[#B58A2A] transition-transform group-hover:translate-x-0.5" aria-hidden="true">↗</span>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-white/10 pt-3">
                    <div><p className="text-[9px] font-semibold uppercase tracking-wider text-[#D6B66C]">Price</p><p className="mt-1 truncate text-xs font-semibold tabular-nums text-[#F3F0E8]">{tokenPrice(token.usd_price, token.price_strk)}</p></div>
                    <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#D6B66C]">FDV</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#F3F0E8]">{token.fdv_usd != null && token.fdv_usd > 0 ? money(token.fdv_usd) : strkAmount(token.market_cap_strk)}</p></div>
                    <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#D6B66C]">24h volume</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#F3F0E8]">{money(token.volume24hUsd)}</p></div>
                    <div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#D6B66C]">Liquidity</p><p className="mt-1 truncate text-sm font-semibold tabular-nums text-[#F3F0E8]">{token.liquidityUsd != null && token.liquidityUsd > 0 ? money(token.liquidityUsd) : strkAmount(token.liquidity_strk)}</p></div>
                  </div>
                </Link>
              ))}
            </div>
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
        <p className="mt-4 text-[11px] leading-5 text-[#9CA3AF]">Market coverage is based on the connected Starknet indexers and exchange feeds. Tokens without indexed activity or supported market pairs may not appear yet; prices and liquidity are shown only when a source provides them.</p>
      </div>
    </main>
  );
}
