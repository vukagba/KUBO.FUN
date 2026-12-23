"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import CreateToken from "./CreateToken";

type FactoryLaunch = {
  token: string;
  name: string;
  symbol: string;
  creator: string;
  quoteAsset: string;
  quoteSymbol: "STRK" | "USDC";
  transactionHash: string;
  blockNumber: number;
  tokenSupply?: string;
  logoUrl?: string | null;
  launchedAt?: number | null;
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
  currentPrice: number | null;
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
  logoUrl?: string | null;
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

function timeAgo(timestamp: number) {
  const minutes = Math.max(1, Math.floor((Date.now() / 1000 - timestamp) / 60));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

// The KUBO platform token, so visitors can tell it apart from similar names.
const isOfficial = (token: string) =>
  BigInt(token) === BigInt("0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4");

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
        const statsResults = await mapWithConcurrency(factoryLaunches, 2, async (launch) => {
          try {
            const query = new URLSearchParams({
              token: launch.token,
              quoteAsset: launch.quoteSymbol || "USDC",
              interval: "300",
            });
            let response!: Response;
            let data: any = null;
            // A busy data provider can reject a request, so try up to three times.
            for (let attempt = 1; attempt <= 3; attempt++) {
              response = await fetch(`/api/kubo/pool?${query.toString()}`, {
                cache: "no-store",
                signal: controller.signal,
              });
              data = await response.json().catch(() => null);
              if (response.ok && data?.success) break;
              if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
            }
            if (!response.ok || !data?.success || !Number.isFinite(Number(data.tradeCount))) {
              return [launch.token.toLowerCase(), null] as const;
            }

            return [launch.token.toLowerCase(), {
              tradeCount: Math.max(0, Number(data.tradeCount)),
              volume24h: Number.isFinite(Number(data.volume24h)) ? Math.max(0, Number(data.volume24h)) : 0,
              liquidityUsd: data.liquidityUsd == null ? null : Number(data.liquidityUsd),
              currentPrice: data.currentPrice == null ? null : Number(data.currentPrice),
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

        // Latest swaps across factory markets, busiest first, including older ones.
        const activityMarkets = [...factoryLaunches]
          .sort((left, right) => (nextStats[right.token.toLowerCase()]?.tradeCount ?? 0) - (nextStats[left.token.toLowerCase()]?.tradeCount ?? 0))
          .slice(0, 12);

        const tradeResults = await mapWithConcurrency(activityMarkets, 3, async (launch) => {
          try {
            const query = new URLSearchParams({
              token: launch.token,
              quoteAsset: launch.quoteSymbol || "USDC",
            });
            let response!: Response;
            let data: TradeResponse | null = null;
            // A busy data provider can reject a request, so try up to three times.
            for (let attempt = 1; attempt <= 3; attempt++) {
              response = await fetch(`/api/trades?${query.toString()}`, {
                cache: "no-store",
                signal: controller.signal,
              });
              data = (await response.json().catch(() => null)) as TradeResponse | null;
              if (response.ok && data?.success) break;
              if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
            }
            if (!response.ok || !data?.success || !Array.isArray(data.trades)) {
              return { ok: false, trades: [] as RecentTrade[] };
            }
            return {
              ok: true,
              trades: data.trades.map((trade) => ({
                ...trade,
                token: launch.token,
                tokenName: launch.name,
                tokenSymbol: launch.symbol,
                logoUrl: launch.logoUrl ?? null,
                quoteSymbol: launch.quoteSymbol || "USDC",
              })),
            };
          } catch {
            return { ok: false, trades: [] as RecentTrade[] };
          }
        });

        if (!active) return;
        const successfulFeeds = tradeResults.filter((result) => result.ok).length;
        const mergedTrades = tradeResults
          .flatMap((result) => result.trades)
          .sort((left, right) => right.timestamp - left.timestamp)
          .slice(0, 7);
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

  // Every token: most traded first, then newest (the list already arrives newest first).
  const rankedMarkets = useMemo(() => {
    return launches
      .map((launch) => ({ ...launch, stats: poolStats[launch.token.toLowerCase()] ?? null }))
      .sort((left, right) => (right.stats?.tradeCount ?? 0) - (left.stats?.tradeCount ?? 0) || (right.stats?.volume24h ?? 0) - (left.stats?.volume24h ?? 0))
      .slice(0, 12);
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
      {/* Latest swaps, as a slim moving strip. It pauses on hover. */}
      {recentTrades.length > 0 && (
        <div className="kubofun-trending-viewport overflow-hidden border-b border-[var(--border)] bg-[var(--surface)] py-2" aria-label="Latest KuboFun trades">
          <div className={`kubofun-trending-track flex w-max gap-2 px-2 ${recentTrades.length < 5 ? "kubofun-trending-static" : ""}`}>
            {(recentTrades.length < 5 ? recentTrades : [...recentTrades, ...recentTrades]).map((trade, index) => (
              <Link
                key={`${trade.transactionHash}-${index}`}
                href={tokenHref(trade.token)}
                aria-hidden={index >= recentTrades.length ? true : undefined}
                tabIndex={index >= recentTrades.length ? -1 : 0}
                className="flex shrink-0 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs hover:border-[#B58A3B]/60"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)] text-[10px] font-bold text-[var(--foreground)]">
                  {trade.logoUrl && (trade.logoUrl.startsWith("https://") || trade.logoUrl.startsWith("http://")) ? <Image src={trade.logoUrl} alt="" width={24} height={24} unoptimized className="h-full w-full object-cover" /> : trade.tokenSymbol.slice(0, 1) || "?"}
                </span>
                <span className="font-bold text-[var(--foreground)]">{trade.tokenSymbol}</span>
                <span className={`font-bold ${trade.side === "BUY" ? "text-emerald-600" : "text-rose-500"}`}>{trade.side}</span>
                <span className="tabular-nums text-[var(--foreground)]">{formatAmount(trade.quoteAmount)} {trade.quoteSymbol}</span>
                <span className="text-[var(--muted)]">{timeAgo(trade.timestamp)}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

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
            <div className="mt-8 flex items-center gap-3">
              <span className="kubofun-ecosystem-mark flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/35 bg-white p-0.5"><Image src="/kubofun-logo.png" alt="KuboFun logo" width={96} height={96} unoptimized className="h-full w-full object-contain" /></span>
              <div>
                <p className="kubofun-ecosystem-wordmark text-2xl font-black tracking-tight">KUBO<span className="kubofun-ecosystem-fun text-[#E2C47D]">FUN</span></p>
                <p className="kubofun-ecosystem-tagline mt-0.5 text-xs text-slate-300">Launch · Discover · Trade</p>
              </div>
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

      {/* Simple explanation of the actual KuboFun launch-to-market flow. */}
      <section className="mx-auto max-w-7xl px-5 pb-14">
        <div className="mb-5 max-w-2xl">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--muted)]">HOW IT WORKS</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--foreground)] sm:text-3xl">From idea to an on-chain market.</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">A clear path for creators and traders, built around Starknet and Ekubo.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            { number: "01", title: "Create your token", body: "Connect your wallet, then choose a name, symbol and picture. The launch fee is 50 STRK, plus the network fee." },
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

      {/* Trending includes factory launches only. */}
      <section id="trending" className="mx-auto max-w-7xl px-5 pb-8 pt-8 lg:pt-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--muted)]">KUBOFUN FACTORY MARKETS</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-[var(--foreground)] sm:text-2xl">Trending tokens</h2>
            <p className="mt-1 text-xs text-[var(--muted)] sm:text-sm">Most traded in the last 24 hours first, then the newest.</p>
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
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#B58A3B]/35 bg-[#B58A3B]/10 text-sm font-black text-[#B58A3B]">#{(index % rankedMarkets.length) + 1}</span>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)] text-sm font-bold text-[var(--foreground)]">
                    {market.logoUrl && /^https?:\/\//i.test(market.logoUrl) ? <Image src={market.logoUrl} alt="" width={40} height={40} unoptimized className="h-full w-full object-cover" /> : market.symbol.slice(0, 1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-[var(--foreground)] group-hover:text-[#B58A3B]">{market.name || market.symbol}{isOfficial(market.token) ? " · Official" : ""}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">{market.symbol} · {!market.stats ? "Stats updating" : market.stats.tradeCount === 0 ? "No trades today" : `${formatCount(market.stats.tradeCount)} ${market.stats.tradeCount === 1 ? "trade" : "trades"}`}</span>
                    <span className="mt-1 block text-[10px] font-medium text-[var(--muted)]">{market.stats && market.stats.tradeCount > 0 ? `24h volume ${formatUsd(market.stats.volume24h)}` : "Be the first to trade"}</span>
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

      {/* Only verified KuboFun factory and pool figures are shown here. */}
      <section className="mx-auto max-w-7xl px-5 pb-14">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Factory launches</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{launchLoading || factoryConfigured === null ? "—" : launchError || !factoryConfigured ? "Unavailable" : formatCount(launches.length)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Tokens launched through KuboFun</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Successful swaps · 24h</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{launchError || factoryConfigured !== true ? "Unavailable" : statsLoading ? "—" : totalTrades24h == null ? "Updating" : formatCount(totalTrades24h)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{launchError || factoryConfigured !== true ? "Factory data unavailable" : totalTrades24h === 0 ? "Quiet right now. Be the first to trade." : "Across indexed KuboFun pools"}</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Factory volume · 24h</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{launchError || factoryConfigured !== true ? "Unavailable" : statsLoading ? "—" : totalVolume24h == null ? "Updating" : formatUsd(totalVolume24h)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">USD volume from KuboFun pools</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Indexed factory pools</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{launchError || factoryConfigured !== true ? "Unavailable" : statsLoading ? "—" : `${formatCount(indexedMarkets)} / ${formatCount(launches.length)}`}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Pool data successfully verified</p>
          </div>
        </div>
        {!statsLoading && launches.length > 0 && statsCoverage < launches.length && (
          <p className="mt-2 text-[11px] text-[var(--muted)]">Some KuboFun pools have not returned verified statistics yet. Totals will show once every pool has reported.</p>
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
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {launches.map((launch) => {
              const stats = poolStats[launch.token.toLowerCase()] ?? null;
              const tokenPrice = stats?.currentPrice;
              const rawSupply = String(launch.tokenSupply ?? "");
              const supply = /^\d+$/.test(rawSupply) ? Number(BigInt(rawSupply)) / 1e18 : 0;
              const marketCap = tokenPrice != null && tokenPrice > 0 && supply > 0 ? tokenPrice * supply : null;
              return (
                <Link
                  key={launch.token}
                  href={tokenHref(launch.token)}
                  className="group relative flex min-h-[310px] flex-col items-center overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center transition hover:-translate-y-1 hover:border-[#B58A3B]/60 hover:shadow-xl"
                >
                  <span className="absolute right-4 top-4 rounded-full border border-[#B58A3B]/35 bg-[#B58A3B]/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#B58A3B]">Factory launch</span>
                  <span className="mt-5 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border border-[#B58A3B]/30 bg-[var(--background)] text-3xl font-black text-[#B58A3B] shadow-lg shadow-[#B58A3B]/10 sm:h-28 sm:w-28">
                    {launch.logoUrl && /^https?:\/\//i.test(launch.logoUrl)
                      ? <Image src={launch.logoUrl} alt={launch.name + " logo"} width={112} height={112} unoptimized className="h-full w-full object-cover" />
                      : launch.symbol.slice(0, 1) || "K"}
                  </span>
                  <h3 className="mt-5 max-w-full truncate text-xl font-black text-[var(--foreground)] group-hover:text-[#B58A3B]">{launch.name || "Unknown token"}</h3>
                  <p className="mt-1 text-sm font-semibold text-[var(--muted)]">{launch.symbol} · {shortAddress(launch.token)}</p>
                  <div className="mt-6 grid w-full grid-cols-3 gap-2 rounded-2xl border border-[var(--border)] bg-[var(--background)] p-3 text-left">
                    <div className="min-w-0"><p className="text-[9px] font-bold uppercase tracking-wider text-[var(--muted)]">Market cap</p><p className="mt-1 truncate text-xs font-bold text-[var(--foreground)]">{formatUsd(marketCap)}</p></div>
                    <div className="min-w-0"><p className="text-[9px] font-bold uppercase tracking-wider text-[var(--muted)]">24h volume</p><p className="mt-1 truncate text-xs font-bold text-[var(--foreground)]">{stats ? formatUsd(stats.volume24h) : "Unavailable"}</p></div>
                    <div className="min-w-0"><p className="text-[9px] font-bold uppercase tracking-wider text-[var(--muted)]">24h swaps</p><p className="mt-1 truncate text-xs font-bold text-[var(--foreground)]">{stats ? formatCount(stats.tradeCount) : "Unavailable"}</p></div>
                  </div>
                  <span className="mt-5 text-xs font-bold text-[#B58A3B]">View token <span aria-hidden="true">→</span></span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <section className="border-t border-[var(--border)] bg-[var(--surface)] px-5 py-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-lg font-black tracking-tight text-[var(--foreground)]">KUBO<span className="text-[#B58A3B]">FUN</span></p>
            <p className="mt-1 text-xs text-[var(--muted)]">A home for token creators and traders on Starknet.</p>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-[var(--muted)]">
            <Link href="/markets" className="hover:text-[#B58A3B]">Markets</Link>
            <Link href="/swap" className="hover:text-[#B58A3B]">Swap</Link>
            <Link href="/creator" className="hover:text-[#B58A3B]">Creator</Link>
            <Link href="/metrics" className="hover:text-[#B58A3B]">Metrics</Link>
          </div>
          <p className="w-full text-[10px] text-[var(--muted)] sm:w-auto">© {new Date().getFullYear()} KuboFun · Starknet Mainnet</p>
        </div>
      </section>
    </div>
  );
}
