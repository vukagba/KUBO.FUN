"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import Image from "next/image";
import BrandLogo from "./BrandLogo";
import Link from "next/link";
const CreateToken = dynamic(() => import("./CreateToken"), {
  ssr: false,
  loading: () => <div className="h-11 w-36 animate-pulse rounded-xl border border-[#B58A3B]/30 bg-[#B58A3B]/10" aria-label="Loading token launch form" />,
});

type FactoryLaunch = {
  token: string;
  name: string;
  symbol: string;
  creator: string;
  quoteAsset: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  transactionHash: string;
  blockNumber: number;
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
  trades: RecentTrade[];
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

function formatTokenPrice(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumSignificantDigits: 6,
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
  const [showCreateToken, setShowCreateToken] = useState(false);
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

        // One lightweight verified pool-summary request supplies both the
        // market cards and the recent-trade strip. Full chart history stays
        // on the token detail page.
        const statsResults = await mapWithConcurrency(factoryLaunches, 2, async (launch) => {
          try {
            const query = new URLSearchParams({
              token: launch.token,
              quoteAsset: launch.quoteSymbol || "USDC",
              interval: "300",
              summary: "1",
              positionId: launch.positionId,
            });
            const response = await fetch(`/api/kubo/pool?${query.toString()}`, {
              cache: "no-store",
              signal: controller.signal,
            });
            const data: any = await response.json().catch(() => null);
            if (!response.ok || !data?.success || !Number.isFinite(Number(data.tradeCount))) {
              return [launch.token.toLowerCase(), null] as const;
            }
            const trades: RecentTrade[] = Array.isArray(data.trades)
              ? data.trades.map((trade: any) => ({
                  side: trade.side,
                  tokenAmount: String(trade.tokenAmount ?? "0"),
                  quoteAmount: String(trade.quoteAmount ?? "0"),
                  timestamp: Number(trade.timestamp ?? 0),
                  transactionHash: String(trade.transactionHash ?? ""),
                  trader: null,
                  token: launch.token,
                  tokenName: launch.name,
                  tokenSymbol: launch.symbol,
                  logoUrl: launch.logoUrl ?? null,
                  quoteSymbol: launch.quoteSymbol || "USDC",
                }))
              : [];
            return [launch.token.toLowerCase(), {
              tradeCount: Math.max(0, Number(data.tradeCount)),
              volume24h: Number.isFinite(Number(data.volume24h)) ? Math.max(0, Number(data.volume24h)) : 0,
              liquidityUsd: data.liquidityUsd == null ? null : Number(data.liquidityUsd),
              currentPrice: data.currentPrice == null ? null : Number(data.currentPrice),
              priceChange24h: typeof data.priceChange24h === "number" && Number.isFinite(data.priceChange24h) ? data.priceChange24h : null,
              trades,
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
        setRecentMarketsChecked(successfulStats);

        const mergedTrades = Object.values(nextStats)
          .flatMap((stats) => stats?.trades ?? [])
          .sort((left, right) => right.timestamp - left.timestamp)
          .slice(0, 7);
        setRecentFeedAvailable(factoryLaunches.length === 0 || successfulStats > 0);
        setRecentTrades(mergedTrades);
        setRecentLoading(false);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setLaunchError(friendlyMessage(error, "Could not load KuboFun homepage data."));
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
                <span className="font-bold text-[var(--foreground)]">{trade.tokenSymbol}<VerifiedBadge address={trade.token} /></span>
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
            Create tokens on KuboFun and trade through Ekubo liquidity pools on Starknet. KuboFun&apos;s TWAP integration with AVNU is also live, extending its trading infrastructure across the ecosystem.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <div className="kubo-home-launch">
              {showCreateToken ? (
                <CreateToken />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateToken(true);
                    window.location.hash = "create-token";
                  }}
                  onMouseEnter={() => { void import("./CreateToken"); }}
                  onFocus={() => { void import("./CreateToken"); }}
                  className="kubo-primary-cta rounded-xl px-6 py-3 text-sm transition"
                >
                  <span className="mr-2 text-[#F4F0E6]">+</span>
                  Create a token
                </button>
              )}
            </div>
            <Link href="/markets" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-semibold text-[var(--foreground)] transition hover:border-[#B58A3B]/60 hover:text-[#B58A3B]">Explore markets <span className="ml-2" aria-hidden="true">→</span></Link>
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]">Starknet Mainnet · Ekubo-powered markets</p>
        </div>

        <div className="kubofun-ecosystem-card relative overflow-hidden rounded-[28px] border border-[#D8B66C]/25 bg-gradient-to-br from-[#263A53] via-[#17263A] to-[#101A2A] p-6 text-[#F4F0E6] shadow-[0_24px_70px_rgba(10,18,30,0.22)] sm:p-8">
          <div className="kubofun-ecosystem-glow absolute -right-12 -top-16 h-48 w-48 rounded-full bg-[#D8B66C]/10 blur-3xl" />
          <div className="relative">
            <p className="kubofun-ecosystem-eyebrow text-[10px] font-bold uppercase tracking-[0.22em] text-[#D8B66C]">The KuboFun ecosystem</p>
            <div className="mt-8 flex items-center gap-3">
              <span className="kubofun-ecosystem-mark flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/35 !bg-transparent p-0.5"><BrandLogo width={96} height={96} className="h-full w-full object-contain" /></span>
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

      {/* Ecosystem integrations: compact floating partner surfaces. */}
      <section className="mx-auto max-w-6xl px-5 pb-12 pt-2" aria-labelledby="ecosystem-integrations-title">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--muted)]">Built with Starknet ecosystem leaders</p>
            <h2 id="ecosystem-integrations-title" className="mt-1 text-xl font-bold tracking-tight text-[var(--foreground)] sm:text-2xl">The technology behind KuboFun</h2>
          </div>
          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-600">2 live integrations</span>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <article className="kubofun-partner-float kubofun-partner-avnu group relative overflow-hidden rounded-[24px] border p-5 sm:p-6">
            <div className="kubofun-partner-orb kubofun-partner-orb-avnu" aria-hidden="true" />
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-600">Live · TWAP</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">Trading infrastructure</span>
              </div>
              <div className="kubofun-partner-logos mt-7 flex items-center gap-3">
                <div className="kubofun-partner-logo kubofun-partner-kubo"><Image src="/kubofun-logo-clear.png" alt="KuboFun" width={64} height={64} className="h-10 w-10 object-contain" /></div>
                <span className="text-xl font-light text-[var(--muted)]">×</span>
                <div className="kubofun-partner-logo kubofun-partner-avnu-mark" aria-label="AVNU logo"><img src="https://miro.medium.com/v2/1%2AjF1gnxIb47lAsNi_hoSLJw.png" alt="AVNU" /></div>
              </div>
              <h3 className="mt-5 text-lg font-extrabold tracking-tight text-[var(--foreground)]">KuboFun × AVNU</h3>
              <p className="mt-2 max-w-md text-sm leading-6 text-[var(--muted)]">AVNU’s TWAP integration is live on KuboFun, bringing time-weighted execution capabilities into the trading experience.</p>
              <div className="mt-5 flex items-center justify-between border-t border-[var(--border)] pt-4">
                <span className="text-xs font-medium text-[var(--muted)]">Time-weighted order execution</span>
                <a href="https://avnu.fi" target="_blank" rel="noreferrer" className="text-xs font-bold text-[#8C6B2D] transition hover:translate-x-0.5">Explore AVNU ↗</a>
              </div>
            </div>
          </article>
          <article className="kubofun-partner-float kubofun-partner-ekubo group relative overflow-hidden rounded-[24px] border p-5 sm:p-6">
            <div className="kubofun-partner-orb kubofun-partner-orb-ekubo" aria-hidden="true" />
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-600">Live · Liquidity</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">Market infrastructure</span>
              </div>
              <div className="kubofun-partner-logos mt-7 flex items-center gap-3">
                <div className="kubofun-partner-logo kubofun-partner-kubo"><Image src="/kubofun-logo-clear.png" alt="KuboFun" width={64} height={64} className="h-10 w-10 object-contain" /></div>
                <span className="text-xl font-light text-[var(--muted)]">×</span>
                <div className="kubofun-partner-logo kubofun-partner-ekubo-mark" aria-label="Ekubo logo"><img className="kubofun-ekubo-wordmark-dark" src="/ekubo-wordmark-dark.svg" alt="Ekubo" /><img className="kubofun-ekubo-wordmark-light" src="/ekubo-wordmark-light.svg" alt="Ekubo" /></div>
              </div>
              <h3 className="mt-5 text-lg font-extrabold tracking-tight text-[var(--foreground)]">KuboFun × Ekubo</h3>
              <p className="mt-2 max-w-md text-sm leading-6 text-[var(--muted)]">KuboFun markets are powered by Ekubo liquidity pools, supporting on-chain swaps and market activity across Starknet.</p>
              <div className="mt-5 flex items-center justify-between border-t border-[var(--border)] pt-4">
                <span className="text-xs font-medium text-[var(--muted)]">Ekubo-powered token markets</span>
                <a href="https://ekubo.org" target="_blank" rel="noreferrer" className="text-xs font-bold text-[#8C6B2D] transition hover:translate-x-0.5">Explore Ekubo ↗</a>
              </div>
            </div>
          </article>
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
      <section className="mx-auto max-w-7xl px-5 pb-12 pt-2">
        <div className="mb-6 max-w-3xl">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#B58A3B]">Why KuboFun</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--foreground)] sm:text-3xl">A real market from launch. No bonding-curve graduation.</h2>
          <p className="mt-3 text-sm leading-6 text-[var(--muted)]">Launch fixed-supply tokens into configured Ekubo liquidity, then use the same platform to discover markets, trade and track creator economics.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { title: "Direct Ekubo markets", body: "Tokens launch into their configured Ekubo market. There is no bonding-curve phase or graduation step." },
            { title: "Fixed-supply launches", body: "A clear one-billion-token supply and published opening-price model make launch economics easier to understand." },
            { title: "Transparent fee split", body: "The 1% pool fee is allocated 40% to creators, 40% to KuboFun and 20% to Ekubo." },
            { title: "Live AVNU TWAP integration", body: "KuboFun’s time-weighted average price (TWAP) integration with AVNU is live, adding another layer to its Starknet trading infrastructure." },
          ].map((item) => (
            <article key={item.title} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="text-sm font-bold text-[var(--foreground)]">{item.title}</h3>
              <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{item.body}</p>
            </article>
          ))}
        </div>
        <p className="mt-4 text-[11px] leading-5 text-[var(--muted)]">The 50 STRK token-launch fee is separate from Ekubo pool swap fees and network fees. No creator liquidity deposit is required for the configured one-sided launch market.</p>
      </section>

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
                    <span className="block truncate text-sm font-bold text-[var(--foreground)] group-hover:text-[#B58A3B]">{market.name || market.symbol}<VerifiedBadge address={market.token} /></span>
                    <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">{market.symbol} · {!market.stats ? "Stats updating" : market.stats.tradeCount === 0 ? "No trades today" : `${formatCount(market.stats.tradeCount)} ${market.stats.tradeCount === 1 ? "trade" : "trades"}`}</span>
                    <span className="mt-1 flex items-center gap-2 text-[11px] font-semibold tabular-nums">
                      <span className="text-[var(--foreground)]">{formatTokenPrice(market.stats?.currentPrice)}</span>
                      <span className={market.stats?.priceChange24h == null ? "text-[var(--muted)]" : market.stats.priceChange24h < 0 ? "kubofun-negative-change" : "kubofun-positive-change"}>
                        {market.stats?.priceChange24h == null ? "24h —" : `${market.stats.priceChange24h > 0 ? "+" : ""}${market.stats.priceChange24h.toFixed(2)}%`}
                      </span>
                    </span>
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
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{launchLoading || factoryConfigured === null ? "—" : factoryConfigured ? formatCount(launches.length) : "Unavailable"}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Tokens launched through KuboFun</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Successful swaps · 24h</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{statsLoading ? "—" : totalTrades24h == null ? "Updating" : formatCount(totalTrades24h)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{totalTrades24h === 0 ? "Quiet right now. Be the first to trade." : "Across indexed KuboFun pools"}</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Factory volume · 24h</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{statsLoading ? "—" : totalVolume24h == null ? "Updating" : formatUsd(totalVolume24h)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">USD volume from KuboFun pools</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Indexed factory pools</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-[var(--foreground)]">{statsLoading ? "—" : `${formatCount(indexedMarkets)} / ${formatCount(launches.length)}`}</p>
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
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {launches.slice(0, 8).map((launch, index) => {
              const stats = poolStats[launch.token.toLowerCase()] ?? null;
              const hasLogo = Boolean(launch.logoUrl && /^https?:\/\//i.test(launch.logoUrl));
              return (
                <Link key={launch.token} href={tokenHref(launch.token)} className="group relative flex min-h-[280px] flex-col overflow-hidden rounded-2xl border border-[#B58A3B]/30 bg-[#101A2A] p-4 text-center transition hover:-translate-y-1 hover:border-[#D6B66C]/70 hover:shadow-xl">
                  {hasLogo ? <Image src={launch.logoUrl!} alt="" fill unoptimized sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105" /> : <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#26364B] via-[#101A2A] to-[#6D5428]"><span className="text-[140px] font-black text-[#D6B66C]/20">{launch.symbol.slice(0, 1) || "K"}</span></div>}
                  <span className="absolute inset-0 bg-gradient-to-t from-[#080D16]/95 via-[#101A2A]/45 to-[#101A2A]/25" />
                  <span className="relative z-10 mb-4 flex items-center justify-between gap-2">
                    <span className="rounded-full border border-[#D6B66C]/50 bg-[#101A2A]/75 px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#F1D99C] backdrop-blur-sm">{isOfficial(launch.token) ? "OFFICIAL KUBO" : `NEW LAUNCH · #${index + 1}`}</span>
                    <span className="rounded-full border border-white/20 bg-[#101A2A]/65 px-2.5 py-1 text-[10px] font-semibold text-white/90 backdrop-blur-sm">{launch.quoteSymbol || "USDC"} pair</span>
                  </span>
                  <span className="relative z-10 mt-auto block truncate text-xl font-black text-white drop-shadow-lg group-hover:text-[#F1D99C]">{launch.name || "Unknown token"}<VerifiedBadge address={launch.token} /></span>
                  <span className="relative z-10 mt-1 block text-sm font-semibold text-white/80 drop-shadow">{launch.symbol || "UNKNOWN"} · {launch.launchedAt ? new Date(launch.launchedAt * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "KuboFun factory launch"}</span>
                  <span className="relative z-10 mt-4 grid grid-cols-2 gap-2 text-left">
                    <span className="rounded-lg border border-white/15 bg-[#101A2A]/75 px-2.5 py-1.5 backdrop-blur-sm"><span className="block text-[9px] font-semibold uppercase tracking-wider text-white/60">24h trades</span><span className="mt-1 block text-sm font-bold tabular-nums text-white">{stats ? formatCount(stats.tradeCount) : "—"}</span></span>
                    <span className="rounded-xl border border-white/15 bg-[#101A2A]/75 px-3 py-2 backdrop-blur-sm"><span className="block text-[9px] font-semibold uppercase tracking-wider text-white/60">24h volume</span><span className="mt-1 block text-sm font-bold tabular-nums text-white">{stats ? formatUsd(stats.volume24h) : "—"}</span></span>
                  </span>
                  <span className="relative z-10 mt-4 inline-flex items-center justify-center gap-2 text-xs font-bold text-[#F1D99C]">View token <span aria-hidden="true">→</span></span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

    </div>
  );
}
