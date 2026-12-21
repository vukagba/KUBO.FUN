"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import CreateToken from "./CreateToken";
import TokenLogo from "./TokenLogo";

type FactoryLaunch = {
  token: string;
  name: string;
  symbol: string;
  creator: string;
  quoteAsset: string;
  quoteSymbol: "STRK" | "USDC";
  transactionHash: string;
  blockNumber: number;
  logoUrl?: string | null;
  logo_url?: string | null;
};

type LaunchResponse = {
  success: boolean;
  configured?: boolean;
  launches?: FactoryLaunch[];
  error?: string;
};

type PoolStats = {
  tradeCount: number;
  volume24h: number;
  liquidityUsd: number | null;
  currentPriceUsd: number | null;
  priceChange24h: number | null;
};

type RecentTrade = {
  side: "BUY" | "SELL";
  tokenAmount: string;
  quoteAmount: string;
  timestamp: number;
  transactionHash: string;
  trader: string | null;
  token: string;
  tokenName: string;
  tokenSymbol: string;
  quoteSymbol: string;
};

type TradeResponse = {
  success: boolean;
  trades?: Array<{
    side: "BUY" | "SELL";
    tokenAmount: string;
    quoteAmount: string;
    timestamp: number;
    transactionHash: string;
    trader: string | null;
  }>;
};

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= items.length) return;
        results[index] = await worker(items[index]);
      }
    }),
  );

  return results;
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

function formatUsd(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: value >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: value >= 1 ? 2 : 6,
  }).format(value);
}

function formatTokenPrice(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "Price unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumSignificantDigits: 6,
    minimumSignificantDigits: 2,
  }).format(value);
}

function formatAmount(value: string) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 5 }).format(numeric);
}

function shortAddress(value: string | null | undefined) {
  if (!value) return "Trader unavailable";
  return `${value.slice(0, 7)}…${value.slice(-5)}`;
}

function formatTradeTime(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "Time unavailable";
  return new Date(timestamp * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function tokenHref(address: string) {
  return `/token/${encodeURIComponent(address)}`;
}

export default function HomepageRedesign() {
  const [launches, setLaunches] = useState<FactoryLaunch[]>([]);
  const [poolStats, setPoolStats] = useState<Record<string, PoolStats | null>>({});
  const [recentTrades, setRecentTrades] = useState<RecentTrade[]>([]);
  const [factoryConfigured, setFactoryConfigured] = useState<boolean | null>(null);
  const [launchLoading, setLaunchLoading] = useState(true);
  const [statsLoading, setStatsLoading] = useState(true);
  const [recentLoading, setRecentLoading] = useState(true);
  const [launchError, setLaunchError] = useState("");
  const [statsCoverage, setStatsCoverage] = useState(0);
  const [recentMarketsChecked, setRecentMarketsChecked] = useState(0);
  const [recentFeedAvailable, setRecentFeedAvailable] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadHomepageData() {
      try {
        setLaunchLoading(true);
        setStatsLoading(true);
        setRecentLoading(true);
        setLaunchError("");

        // The factory event endpoint is the single source of truth for KuboFun launches.
        const launchResponse = await fetch("/api/launches", {
          cache: "no-store",
          signal: controller.signal,
        });
        const launchData = (await launchResponse.json()) as LaunchResponse;

        if (!launchResponse.ok || !launchData.success) {
          throw new Error(launchData.error || "KuboFun factory data is temporarily unavailable.");
        }

        if (!active) return;
        setFactoryConfigured(launchData.configured !== false);
        const factoryLaunches = Array.isArray(launchData.launches)
          ? launchData.launches
          : [];
        setLaunches(factoryLaunches);
        setLaunchLoading(false);

        if (launchData.configured === false || factoryLaunches.length === 0) {
          setPoolStats({});
          setStatsCoverage(0);
          setStatsLoading(false);
          setRecentTrades([]);
          setRecentMarketsChecked(0);
          setRecentFeedAvailable(true);
          setRecentLoading(false);
          return;
        }

        // Pool stats provide verified 24h Ekubo swap counts and USD volume.
        // Limit concurrency so a larger launch list does not stampede the RPC/indexer.
        const statsResults = await mapWithConcurrency(factoryLaunches, 3, async (launch) => {
          try {
            const query = new URLSearchParams({
              token: launch.token,
              quoteAsset: launch.quoteSymbol || "USDC",
              interval: "300",
            });
            const response = await fetch(`/api/kubo/pool?${query.toString()}`, {
              cache: "no-store",
              signal: controller.signal,
            });
            const data = await response.json();
            if (!response.ok || !data.success || !Number.isFinite(Number(data.tradeCount))) {
              return [launch.token.toLowerCase(), null] as const;
            }

            return [launch.token.toLowerCase(), {
              tradeCount: Math.max(0, Number(data.tradeCount)),
              volume24h: Number.isFinite(Number(data.volume24h)) ? Math.max(0, Number(data.volume24h)) : 0,
              liquidityUsd: data.liquidityUsd == null ? null : Number(data.liquidityUsd),
              currentPriceUsd: data.currentPrice == null ? null : Number(data.currentPrice),
              priceChange24h: data.priceChange24h == null || !Number.isFinite(Number(data.priceChange24h)) ? null : Number(data.priceChange24h),
            }] as const;
          } catch {
            return [launch.token.toLowerCase(), null] as const;
          }
        });

        if (!active) return;
        const nextStats: Record<string, PoolStats | null> = {};
        let successfulStats = 0;
        for (const [address, stats] of statsResults) {
          nextStats[address] = stats;
          if (stats) successfulStats++;
        }
        setPoolStats(nextStats);
        setStatsCoverage(successfulStats);
        setStatsLoading(false);

        const activeMarkets = factoryLaunches
          .filter((launch) => (nextStats[launch.token.toLowerCase()]?.tradeCount ?? 0) > 0)
          .sort((left, right) => {
            const leftStats = nextStats[left.token.toLowerCase()]!;
            const rightStats = nextStats[right.token.toLowerCase()]!;
            return rightStats.tradeCount - leftStats.tradeCount || rightStats.volume24h - leftStats.volume24h;
          });

        // The activity feed checks the eight busiest verified factory markets.
        // The latest swaps from those markets are merged by on-chain event timestamp.
        const activityMarkets = activeMarkets.slice(0, 8);
        setRecentMarketsChecked(activityMarkets.length);

        const tradeResults = await mapWithConcurrency(activityMarkets, 3, async (launch) => {
          try {
            const query = new URLSearchParams({
              token: launch.token,
              quoteAsset: launch.quoteSymbol || "USDC",
            });
            const response = await fetch(`/api/trades?${query.toString()}`, {
              cache: "no-store",
              signal: controller.signal,
            });
            const data = (await response.json()) as TradeResponse;
            if (!response.ok || !data.success || !Array.isArray(data.trades)) {
              return { ok: false, trades: [] as RecentTrade[] };
            }
            return {
              ok: true,
              trades: data.trades.map((trade) => ({
                ...trade,
                token: launch.token,
                tokenName: launch.name,
                tokenSymbol: launch.symbol,
                quoteSymbol: launch.quoteSymbol || "USDC",
              })),
            };
          } catch {
            return { ok: false, trades: [] as RecentTrade[] };
          }
        });

        if (!active) return;
        const successfulFeeds = tradeResults.filter((result) => result.ok).length;
        const recentCutoff = Math.floor(Date.now() / 1000) - 86_400;
        const mergedTrades = tradeResults
          .flatMap((result) => result.trades)
          .filter((trade) => trade.timestamp >= recentCutoff)
          .sort((left, right) => right.timestamp - left.timestamp)
          .slice(0, 10);
        setRecentFeedAvailable(activityMarkets.length === 0 || successfulFeeds > 0);
        setRecentTrades(mergedTrades);
        setRecentLoading(false);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setLaunchError(error instanceof Error ? error.message : "Could not load KuboFun homepage data.");
        setLaunchLoading(false);
        setStatsLoading(false);
        setRecentLoading(false);
        setRecentFeedAvailable(false);
      }
    }

    void loadHomepageData();
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  // Refresh live prices and 24-hour changes without reloading the rest of the homepage.
  useEffect(() => {
    if (launches.length === 0) return;
    let active = true;
    const refreshPrices = async () => {
      const results = await mapWithConcurrency(launches, 2, async (launch) => {
        try {
          const query = new URLSearchParams({ token: launch.token, quoteAsset: launch.quoteSymbol || "USDC", interval: "900" });
          const response = await fetch("/api/kubo/pool?" + query.toString(), { cache: "no-store" });
          const data = await response.json();
          if (!response.ok || !data.success) return null;
          return { address: launch.token.toLowerCase(), currentPriceUsd: data.currentPrice == null ? null : Number(data.currentPrice), priceChange24h: data.priceChange24h == null || !Number.isFinite(Number(data.priceChange24h)) ? null : Number(data.priceChange24h) };
        } catch { return null; }
      });
      if (!active) return;
      setPoolStats((current) => {
        const next = { ...current };
        for (const result of results) {
          if (!result) continue;
          const previous = next[result.address];
          if (!previous) continue;
          next[result.address] = { ...previous, currentPriceUsd: result.currentPriceUsd, priceChange24h: result.priceChange24h };
        }
        return next;
      });
    };
    const timer = window.setInterval(() => void refreshPrices(), 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [launches]);
  const rankedMarkets = useMemo(() => {
    const ranked: Array<FactoryLaunch & { stats: PoolStats }> = [];
    for (const launch of launches) {
      const stats = poolStats[launch.token.toLowerCase()];
      if (stats && stats.tradeCount > 0) ranked.push({ ...launch, stats });
    }
    return ranked.sort((left, right) => {
      const officialOrder = Number(right.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4") - Number(left.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4");
      if (officialOrder !== 0) return officialOrder;
      return right.stats.tradeCount - left.stats.tradeCount || right.stats.volume24h - left.stats.volume24h;
    });
  }, [launches, poolStats]);

  const statsComplete = launches.length === 0 || statsCoverage === launches.length;
  const totalTrades24h = statsComplete
    ? Object.values(poolStats).reduce((sum, stats) => sum + (stats?.tradeCount ?? 0), 0)
    : null;
  const totalVolume24h = statsComplete
    ? Object.values(poolStats).reduce((sum, stats) => sum + (stats?.volume24h ?? 0), 0)
    : null;
  const indexedMarkets = Object.values(poolStats).filter((stats) => stats !== null).length;

  return (
    <div className="kubofun-home min-h-screen pb-16">
      {/* Trending is intentionally the first homepage section. It includes factory launches only. */}
      <section id="trending" className="mx-auto max-w-7xl px-5 pb-8 pt-8 lg:pt-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--muted)]">KUBOFUN FACTORY MARKETS</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-[var(--foreground)] sm:text-2xl">Trending tokens</h2>
            <p className="mt-1 text-xs text-[var(--muted)] sm:text-sm">Ranked by successful Ekubo swaps in the latest 24-hour window.</p>
          </div>
          <Link href="/markets" className="text-xs font-semibold text-[#B58A3B] transition hover:text-[#D8B66C]">Explore all markets <span aria-hidden="true">→</span></Link>
        </div>

        {launchError ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-7 text-sm text-[var(--muted)]">Factory market data is temporarily unavailable. Trending rankings will return when verified data is available.</div>
        ) : launchLoading || statsLoading ? (
          <div className="flex gap-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
            {[0, 1, 2].map((item) => <div key={item} className="h-24 min-w-[250px] flex-1 animate-pulse rounded-xl bg-[var(--background)]" />)}
          </div>
        ) : factoryConfigured === false ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-7 text-sm text-[var(--muted)]">KuboFun factory data is not configured in this environment.</div>
        ) : launches.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-7 text-sm text-[var(--muted)]">No KuboFun tokens have launched yet. Once a factory token is launched and begins trading on Ekubo, it will appear here.</div>
        ) : rankedMarkets.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-7 text-sm text-[var(--muted)]">{statsCoverage < launches.length ? "Some factory pools are still awaiting verified Ekubo indexing. Trending rankings will appear when their activity can be confirmed." : "No successful Ekubo swaps have been indexed for KuboFun factory tokens in the latest 24-hour window."}</div>
        ) : (
          <div className="kubofun-trending-viewport overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] py-3" aria-label="Trending KuboFun factory tokens">
            <div className={`kubofun-trending-track flex w-max gap-3 px-3 ${rankedMarkets.length < 2 ? "kubofun-trending-static" : ""}`}>
              {(rankedMarkets.length > 1 ? [...rankedMarkets, ...rankedMarkets] : rankedMarkets).map((market, index) => (
                <Link
                  key={`${market.token}-${index}`}
                  href={tokenHref(market.token)}
                  aria-hidden={index >= rankedMarkets.length ? true : undefined}
                  tabIndex={index >= rankedMarkets.length ? -1 : 0}
                  className="group flex w-[270px] shrink-0 items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--background)] p-3 transition hover:border-[#B58A3B]/60 hover:shadow-lg sm:w-[300px]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#B58A3B]/35 bg-[#B58A3B]/10 text-[10px] font-black text-[#B58A3B]">{market.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4" ? "OFFICIAL" : `#${(index % rankedMarkets.length) + 1}`}</span>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)] text-sm font-bold text-[var(--foreground)]">
                    <TokenLogo src={market.logoUrl || market.logo_url} symbol={market.symbol} className="h-full w-full" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5"><span className="block truncate text-sm font-bold text-[var(--foreground)] group-hover:text-[#B58A3B]">{market.name || market.symbol}</span>{market.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4" && <span title="Official Kubofun token — verified" aria-label="Official Kubofun token — verified" className="text-xs font-black text-[#D6B66C]">✓</span>}</span>
                    <span className="mt-1 block text-sm font-semibold tabular-nums text-[var(--foreground)]">{formatTokenPrice(market.stats.currentPriceUsd)}</span>
                    <span className={"mt-1 inline-flex items-center gap-1 text-xs font-bold tabular-nums " + (market.stats.priceChange24h == null ? "text-[var(--muted)]" : market.stats.priceChange24h > 0 ? "text-emerald-500" : market.stats.priceChange24h < 0 ? "text-rose-500" : "text-[var(--muted)]")}>
                      {market.stats.priceChange24h == null ? "24h change unavailable" : (market.stats.priceChange24h > 0 ? "+" : "") + market.stats.priceChange24h.toFixed(2) + "% · 24h"}
                    </span>
                  </span>
                  <span className="text-sm text-[#B58A3B]" aria-hidden="true">↗</span>
                </Link>
              ))}
            </div>
          </div>
        )}
        {!launchError && launches.length > 0 && statsCoverage < launches.length && !statsLoading && (
          <p className="mt-2 text-[11px] text-[var(--muted)]">Ranking currently includes {statsCoverage} of {launches.length} factory pools with verified data.</p>
        )}
      </section>

      {/* Hero: concise product promise and clear next steps. */}
      <section className="mx-auto grid max-w-7xl gap-8 px-5 pb-10 pt-4 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:gap-12 lg:pb-16 lg:pt-8">
        <div>
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#B58A3B]/35 bg-[#B58A3B]/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#B58A3B]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#B58A3B]" /> Built for Starknet
          </div>
          <h1 className="max-w-3xl text-4xl font-black leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-5xl lg:text-6xl">
            Launch your token.
            <span className="block text-[#B58A3B]">Build your market.</span>
          </h1>
          <p className="mt-5 max-w-2xl text-base leading-7 text-[var(--muted)] sm:text-lg sm:leading-8">
            Create tokens on KuboFun and trade through Ekubo liquidity pools on Starknet. Everything you need to bring a token community to market, in one place.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <div className="kubo-home-launch"><CreateToken /></div>
            <Link href="/markets" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-semibold text-[var(--foreground)] transition hover:border-[#B58A3B]/60 hover:text-[#B58A3B]">Explore markets <span className="ml-2" aria-hidden="true">→</span></Link>
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]">Starknet Mainnet · Ekubo-powered markets</p>
        </div>

        <div className="kubofun-ecosystem-card relative overflow-hidden rounded-[28px] border border-[#D8B66C]/25 bg-gradient-to-br from-[#263A53] via-[#17263A] to-[#101A2A] p-6 text-[#F4F0E6] shadow-[0_24px_70px_rgba(10,18,30,0.22)] sm:p-8">
          <div className="kubofun-ecosystem-glow absolute -right-12 -top-16 h-48 w-48 rounded-full bg-[#D8B66C]/10 blur-3xl" />
          <div className="relative">
            <p className="kubofun-ecosystem-eyebrow text-[10px] font-bold uppercase tracking-[0.22em] text-[#D8B66C]">The KuboFun ecosystem</p>
            <div className="mt-8 flex flex-col items-start gap-2">
              <Image
                src="/kubofun-logo-transparent.png"
                alt="Official KuboFun logo"
                width={64}
                height={64}
                className="h-16 w-16 object-contain"
              />
              <p className="kubofun-ecosystem-tagline text-xs text-slate-300">Launch · Discover · Trade</p>
            </div>
            <div className="kubofun-ecosystem-divider my-7 h-px bg-white/10" />
            <div className="grid grid-cols-2 gap-4">
              <div><p className="kubofun-ecosystem-field-label text-[10px] font-semibold uppercase tracking-wider text-slate-400">Network</p><p className="kubofun-ecosystem-field-value mt-1 text-sm font-semibold">Starknet</p></div>
              <div><p className="kubofun-ecosystem-field-label text-[10px] font-semibold uppercase tracking-wider text-slate-400">Liquidity</p><p className="kubofun-ecosystem-field-value mt-1 text-sm font-semibold">Ekubo pools</p></div>
              <div><p className="kubofun-ecosystem-field-label text-[10px] font-semibold uppercase tracking-wider text-slate-400">Launch source</p><p className="kubofun-ecosystem-field-value mt-1 text-sm font-semibold">KuboFun Factory</p></div>
              <div><p className="kubofun-ecosystem-field-label text-[10px] font-semibold uppercase tracking-wider text-slate-400">Market data</p><p className="kubofun-ecosystem-field-value mt-1 text-sm font-semibold">On-chain activity</p></div>
            </div>
          </div>
        </div>
      </section>

      {/* Only verified KuboFun factory and pool figures are shown here. */}
      <section className="mx-auto max-w-7xl px-5 pb-14">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Factory launches</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{launchLoading || factoryConfigured === null ? "—" : factoryConfigured ? formatCount(launches.length) : "Unavailable"}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Tokens launched through KuboFun</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Successful swaps · 24h</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{statsLoading ? "—" : totalTrades24h == null ? "Unavailable" : formatCount(totalTrades24h)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Across indexed KuboFun pools</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Factory volume · 24h</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{statsLoading ? "—" : totalVolume24h == null ? "Unavailable" : formatUsd(totalVolume24h)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">USD volume from KuboFun pools</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Indexed factory pools</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{statsLoading ? "—" : `${formatCount(indexedMarkets)} / ${formatCount(launches.length)}`}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Pool data successfully verified</p>
          </div>
        </div>
        {!statsLoading && launches.length > 0 && statsCoverage < launches.length && (
          <p className="mt-2 text-[11px] text-[var(--muted)]">Some KuboFun pools have not returned verified statistics yet. Platform totals are marked unavailable rather than estimated.</p>
        )}
      </section>

      {/* New launches are factory-only, with an explicit empty state. */}
      <section id="newly-launched" className="mx-auto max-w-7xl px-5 pb-14">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--muted)]">FRESH FROM THE FACTORY</p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--foreground)] sm:text-3xl">Newly launched KuboFun tokens</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">The latest tokens created through the KuboFun factory.</p>
          </div>
          <Link href="/markets" className="text-xs font-semibold text-[#B58A3B] hover:text-[#D8B66C]">Browse markets <span aria-hidden="true">→</span></Link>
        </div>

        {launchError ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-7 text-sm text-[var(--muted)]">{launchError}</div>
        ) : launchLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="h-24 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />)}</div>
        ) : factoryConfigured === false ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-7 text-sm text-[var(--muted)]">Factory launch data is not configured in this environment.</div>
        ) : launches.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-6 py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[#B58A3B]/30 bg-[#B58A3B]/10 text-xl text-[#B58A3B]">✦</div>
            <h3 className="mt-4 text-base font-bold text-[var(--foreground)]">Your first KuboFun token starts here.</h3>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-[var(--muted)]">There are no factory launches yet. When a token is created on KuboFun, it will appear in this section automatically.</p>
            <div className="mt-5 flex justify-center"><Link href="/creator" className="inline-flex items-center rounded-xl border border-[var(--border)] px-4 py-2.5 text-xs font-semibold text-[var(--foreground)] transition hover:border-[#B58A3B]/60">Learn about launching <span className="ml-2">→</span></Link></div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {launches.slice(0, 8).map((launch, index) => (
              <Link key={launch.token} href={tokenHref(launch.token)} className="group flex min-w-0 items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 transition hover:-translate-y-0.5 hover:border-[#B58A3B]/60 hover:shadow-lg">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#B58A3B]/25 bg-[#B58A3B]/10 text-sm font-black text-[#B58A3B]"><TokenLogo src={launch.logo_url || launch.logoUrl} symbol={launch.symbol || "K"} className="h-full w-full" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-[var(--foreground)] group-hover:text-[#B58A3B]">{launch.name || "Unknown token"}</span>
                  <span className="mt-1 block truncate text-xs text-[var(--muted)]">{launch.symbol || "UNKNOWN"} · {launch.quoteSymbol || "USDC"} pair</span>
                  <span className="mt-1 block text-[10px] text-[var(--muted)]">Factory launch {index + 1}</span>
                </span>
                <span className="text-sm text-[#B58A3B]" aria-hidden="true">↗</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Simple explanation of the actual KuboFun launch-to-market flow. */}
      <section className="mx-auto max-w-7xl px-5 pb-14">
        <div className="mb-5 max-w-2xl">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--muted)]">HOW IT WORKS</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--foreground)] sm:text-3xl">From idea to an on-chain market.</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">A clear path for creators and traders, built around Starknet and Ekubo.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            { number: "01", title: "Create your token", body: "Set your token name, symbol and launch details through the KuboFun creator flow." },
            { number: "02", title: "Launch on Starknet", body: "The KuboFun factory creates the token and its configured Ekubo market." },
            { number: "03", title: "Discover and trade", body: "Your market becomes discoverable, and swaps execute through Ekubo liquidity." },
          ].map((step) => (
            <div key={step.number} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-black tracking-[0.18em] text-[#B58A3B]">{step.number}</p>
              <h3 className="mt-4 text-base font-bold text-[var(--foreground)]">{step.title}</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Recent activity is sourced from Ekubo swap events for KuboFun factory pools. */}
      <section id="recent-activity" className="mx-auto max-w-7xl px-5 pb-16">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--muted)]">ON-CHAIN ACTIVITY</p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--foreground)] sm:text-3xl">Recent market activity</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">Recent Ekubo swaps across KuboFun factory markets.</p>
          </div>
          <Link href="/my-trades" className="text-xs font-semibold text-[#B58A3B] hover:text-[#D8B66C]">My trades <span aria-hidden="true">→</span></Link>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          {recentLoading ? (
            <div className="space-y-3 p-6">{[0, 1, 2].map((item) => <div key={item} className="h-10 animate-pulse rounded-lg bg-[var(--background)]" />)}</div>
          ) : launchError ? (
            <div className="p-7 text-sm text-[var(--muted)]">Recent market activity is temporarily unavailable.</div>
          ) : recentMarketsChecked === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold text-[var(--foreground)]">No KuboFun trades to show yet.</p>
              <p className="mt-2 text-xs text-[var(--muted)]">Successful swaps from KuboFun factory markets will appear here once trading begins.</p>
            </div>
          ) : !recentFeedAvailable ? (
            <div className="p-7 text-sm text-[var(--muted)]">The latest swap events could not be retrieved. Please check back shortly.</div>
          ) : recentTrades.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold text-[var(--foreground)]">No recent swaps found.</p>
              <p className="mt-2 text-xs text-[var(--muted)]">The indexed KuboFun markets have no recent swap events to display.</p>
            </div>
          ) : (
            <>
              <div className="hidden grid-cols-[1.1fr_0.7fr_1fr_1fr_1fr_0.8fr] gap-4 border-b border-[var(--border)] px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)] md:grid">
                <span>Token</span><span>Type</span><span>Amount</span><span>Trader</span><span>Time</span><span>Transaction</span>
              </div>
              <div className="divide-y divide-[var(--border)]">
                {recentTrades.map((trade) => (
                  <div key={`${trade.transactionHash}-${trade.token}`} className="grid gap-2 px-4 py-4 md:grid-cols-[1.1fr_0.7fr_1fr_1fr_1fr_0.8fr] md:items-center md:gap-4 md:px-5">
                    <Link href={tokenHref(trade.token)} className="min-w-0 truncate text-sm font-semibold text-[var(--foreground)] hover:text-[#B58A3B]">{trade.tokenName} <span className="text-xs text-[var(--muted)]">{trade.tokenSymbol}</span></Link>
                    <span className={`text-xs font-bold ${trade.side === "BUY" ? "text-emerald-600" : "text-rose-500"}`}>{trade.side}</span>
                    <span className="text-xs tabular-nums text-[var(--foreground)]">{formatAmount(trade.quoteAmount)} {trade.quoteSymbol}</span>
                    <span className="truncate text-xs text-[var(--muted)]">{shortAddress(trade.trader)}</span>
                    <span className="text-xs text-[var(--muted)]">{formatTradeTime(trade.timestamp)}</span>
                    <a href={`https://voyager.online/tx/${encodeURIComponent(trade.transactionHash)}`} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-[#B58A3B] hover:underline">View transaction ↗</a>
                  </div>
                ))}
              </div>
              <p className="border-t border-[var(--border)] px-5 py-3 text-[10px] text-[var(--muted)]">Feed coverage: the eight most active KuboFun factory markets with verified 24-hour swap activity.</p>
            </>
          )}
        </div>
      </section>

    </div>
  );
}
