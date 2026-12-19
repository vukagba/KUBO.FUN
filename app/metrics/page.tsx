"use client";

import { useEffect, useMemo, useState } from "react";

type Launch = {
  token: string;
  sale: string;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: string;
  blockNumber: number;
  usd_price?: number | null;
  price_strk?: number | null;
  liquidity_strk?: number | null;
  liquidityUsd?: number | null;
  fdv_usd?: number | null;
  logoUrl?: string | null;
};

type Trade = {
  type: "buy" | "sell";
  trader: string;
  strkAmount?: string;
  grossStrkAmount?: string;
  tokenAmount: string;
  fee: string;
  feeCurrency: "STRK" | "TOKEN";
  transactionHash: string;
  blockNumber: number;
};

type TokenMetrics = {
  launch: Launch;
  trades: Trade[];
  volumeUsd: number | null;
  feesUsd: number | null;
  traderCount: number;
  tradeCount: number;
};

const STRK_ADDRESS = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

function formatUsd(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: value >= 100000 ? "compact" : "standard",
    maximumFractionDigits: value > 0 && value < 0.01 ? 8 : 2,
  }).format(value);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US", { notation: value >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);
}

function formatRaw(raw: string | undefined, decimals: number) {
  if (!raw) return 0;
  try {
    return Number(BigInt(raw)) / Math.pow(10, decimals);
  } catch {
    return 0;
  }
}

function shortAddress(value: string) {
  return value ? `${value.slice(0, 8)}…${value.slice(-5)}` : "Unknown";
}

function MetricCard({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-400">{label}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F3F4F6] text-sm font-bold text-[#F4F0E6]">{icon}</span>
      </div>
      <p className="mt-4 text-2xl font-bold tracking-tight text-[#F4F0E6] sm:text-3xl">{value}</p>
      <p className="mt-2 text-xs text-slate-400">{detail}</p>
    </div>
  );
}

export default function MetricsPage() {
  const [launches, setLaunches] = useState<Launch[]>([]);
  const [strkUsd, setStrkUsd] = useState<number | null>(null);
  const [tokenMetrics, setTokenMetrics] = useState<TokenMetrics[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let active = true;

    async function loadMetrics() {
      setLoading(true);
      setError("");
      try {
        const [launchResponse, tokenResponse] = await Promise.all([
          fetch("/api/launches", { cache: "no-store" }),
          fetch("/api/ekubo/tokens", { cache: "no-store" }),
        ]);
        const [launchData, tokenData] = await Promise.all([
          launchResponse.json(),
          tokenResponse.json().catch(() => null),
        ]);
        if (!launchResponse.ok || !launchData?.success || !Array.isArray(launchData.launches)) {
          throw new Error(launchData?.error || "Could not load StarkLaunch launch data.");
        }

        const indexedTokens = Array.isArray(tokenData) ? tokenData : Array.isArray(tokenData?.tokens) ? tokenData.tokens : [];
        const strk = indexedTokens.find((item: any) => String(item.address || "").toLowerCase() === STRK_ADDRESS);
        const strkPrice = Number(strk?.usd_price);
        const nextStrkUsd = Number.isFinite(strkPrice) && strkPrice > 0 ? strkPrice : null;
        const nextLaunches = launchData.launches as Launch[];

        const results: TokenMetrics[] = [];
        const concurrency = 6;
        for (let start = 0; start < nextLaunches.length; start += concurrency) {
          const batch = nextLaunches.slice(start, start + concurrency);
          const batchResults = await Promise.all(batch.map(async (launch) => {
            try {
              const response = await fetch(`/api/trades?sale=${encodeURIComponent(launch.sale)}`, { cache: "no-store" });
              const data = await response.json();
              const trades: Trade[] = response.ok && data?.success && Array.isArray(data.trades) ? data.trades : [];
              const tokenPrice = Number(launch.usd_price);
              const validTokenPrice = Number.isFinite(tokenPrice) && tokenPrice > 0 ? tokenPrice : null;
              const impliedStrkPrice = Number(launch.price_strk) > 0 && validTokenPrice != null
                ? validTokenPrice / Number(launch.price_strk)
                : null;
              const strkPriceForToken = nextStrkUsd ?? impliedStrkPrice;
              let volumeUsd = 0;
              let feesUsd = 0;
              const traders = new Set<string>();

              for (const trade of trades) {
                traders.add(String(trade.trader || "").toLowerCase());
                if (trade.type === "buy") {
                  const amountStrk = formatRaw(trade.strkAmount, 18);
                  const feeStrk = formatRaw(trade.fee, 18);
                  if (strkPriceForToken != null) volumeUsd += amountStrk * strkPriceForToken;
                  if (strkPriceForToken != null) feesUsd += feeStrk * strkPriceForToken;
                } else {
                  if (trade.feeCurrency === "TOKEN") {
                    const soldTokens = formatRaw(trade.tokenAmount, launch.decimals || 18);
                    const feeTokens = formatRaw(trade.fee, launch.decimals || 18);
                    if (validTokenPrice != null) {
                      volumeUsd += soldTokens * validTokenPrice;
                      feesUsd += feeTokens * validTokenPrice;
                    }
                  } else {
                    const grossStrk = formatRaw(trade.grossStrkAmount || trade.strkAmount, 18);
                    const feeStrk = formatRaw(trade.fee, 18);
                    if (strkPriceForToken != null) {
                      volumeUsd += grossStrk * strkPriceForToken;
                      feesUsd += feeStrk * strkPriceForToken;
                    }
                  }
                }
              }

              return {
                launch,
                trades,
                volumeUsd: (validTokenPrice != null || strkPriceForToken != null) ? volumeUsd : null,
                feesUsd: (validTokenPrice != null || strkPriceForToken != null) ? feesUsd : null,
                traderCount: traders.size,
                tradeCount: trades.length,
              } satisfies TokenMetrics;
            } catch {
              return { launch, trades: [], volumeUsd: null, feesUsd: null, traderCount: 0, tradeCount: 0 } satisfies TokenMetrics;
            }
          }));
          results.push(...batchResults);
        }

        if (!active) return;
        setLaunches(nextLaunches);
        setStrkUsd(nextStrkUsd ?? (results.find((item) => Number(item.launch.price_strk) > 0 && Number(item.launch.usd_price) > 0)
          ? Number(results.find((item) => Number(item.launch.price_strk) > 0 && Number(item.launch.usd_price) > 0)!.launch.usd_price) / Number(results.find((item) => Number(item.launch.price_strk) > 0 && Number(item.launch.usd_price) > 0)!.launch.price_strk)
          : null));
        setTokenMetrics(results);
        setUpdatedAt(new Date());
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Metrics could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadMetrics();
    const interval = window.setInterval(() => void loadMetrics(), 60000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const totals = useMemo(() => {
    const knownVolume = tokenMetrics.filter((item) => item.volumeUsd != null);
    const knownFees = tokenMetrics.filter((item) => item.feesUsd != null);
    const uniqueTraders = new Set<string>();
    for (const item of tokenMetrics) for (const trade of item.trades) uniqueTraders.add(String(trade.trader || "").toLowerCase());
    const curveStrk = launches.reduce((sum, launch) => sum + (Number(launch.liquidity_strk) || 0), 0);
    return {
      volume: knownVolume.length ? knownVolume.reduce((sum, item) => sum + (item.volumeUsd || 0), 0) : null,
      fees: knownFees.length ? knownFees.reduce((sum, item) => sum + (item.feesUsd || 0), 0) : null,
      curveStrk,
      curveUsd: strkUsd == null ? null : curveStrk * strkUsd,
      uniqueTraders: uniqueTraders.size,
      trades: tokenMetrics.reduce((sum, item) => sum + item.tradeCount, 0),
      volumeCoverage: knownVolume.length,
      feeCoverage: knownFees.length,
    };
  }, [launches, strkUsd, tokenMetrics]);

  const mostTraded = useMemo(
    () => [...tokenMetrics].sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1)).slice(0, 8),
    [tokenMetrics],
  );
  const biggestCurves = useMemo(
    () => [...launches].sort((a, b) => (Number(b.liquidityUsd) || 0) - (Number(a.liquidityUsd) || 0)).slice(0, 8),
    [launches],
  );
  const recentTrades = useMemo(
    () => tokenMetrics.flatMap((item) => item.trades.map((trade) => ({ ...trade, launch: item.launch })))
      .sort((a, b) => Number(b.blockNumber) - Number(a.blockNumber)).slice(0, 12),
    [tokenMetrics],
  );

  const maxVolume = Math.max(1, ...mostTraded.map((item) => item.volumeUsd ?? 0));

  return (
    <main className="min-h-screen bg-[#F7F7F8] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">StarkLaunch · On-chain data</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Ecosystem metrics</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-400">A live view of launches, trading activity, protocol fees and liquidity across our launchpad.</p>
          </div>
          <div className="text-right text-xs text-slate-400">
            <p>{loading ? "Updating metrics…" : updatedAt ? `Updated ${updatedAt.toLocaleTimeString()}` : "Waiting for data"}</p>
            <p className="mt-1">Auto-refreshes every minute</p>
          </div>
        </div>

        {error && <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

        <section className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <MetricCard label="Trading volume" value={loading ? "—" : formatUsd(totals.volume)} detail="All-time indexed launchpad buys and sells · USD estimate" icon="↗" />
          <MetricCard label="Protocol revenue" value={loading ? "—" : formatUsd(totals.fees)} detail="Recorded launchpad fees · converted at current token prices" icon="$" />
          <MetricCard label="Liquidity in curves" value={loading ? "—" : formatUsd(totals.curveUsd)} detail={strkUsd == null ? "Current real STRK reserves · USD unavailable" : `${formatNumber(totals.curveStrk)} STRK in live bonding curves`} icon="◈" />
          <MetricCard label="Tokens launched" value={loading ? "—" : formatNumber(launches.length)} detail="Factory-confirmed StarkLaunch launches" icon="◇" />
          <MetricCard label="Unique traders" value={loading ? "—" : formatNumber(totals.uniqueTraders)} detail="Distinct wallet addresses across indexed trades" icon="◎" />
          <MetricCard label="Confirmed trades" value={loading ? "—" : formatNumber(totals.trades)} detail="On-chain buy and sell events indexed" icon="≋" />
        </section>

        <section className="mt-8 grid gap-5 xl:grid-cols-[1.3fr_0.7fr]">
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">Most traded tokens</h2>
                <p className="mt-1 text-xs text-slate-400">Ranked by indexed all-time trading volume</p>
              </div>
              <span className="rounded-lg bg-[#F3F4F6] px-3 py-1.5 text-xs text-[#525252]">USD estimates</span>
            </div>
            <div className="mt-6 space-y-5">
              {mostTraded.length ? mostTraded.map((item, index) => (
                <a key={item.launch.token} href={`/token/${encodeURIComponent(item.launch.token)}`} className="group block">
                  <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="w-5 text-xs text-[#A3A3A3]">{index + 1}</span>
                      {item.launch.logoUrl ? <img src={item.launch.logoUrl} alt="" className="h-8 w-8 rounded-full object-cover" /> : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F3F4F6] text-xs font-bold">{item.launch.symbol?.slice(0, 1) || "?"}</span>}
                      <span className="min-w-0">
                        <span className="block truncate font-semibold group-hover:underline">{item.launch.name}</span>
                        <span className="text-xs text-slate-400">${item.launch.symbol}</span>
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{formatUsd(item.volumeUsd)}</span>
                  </div>
                  <div className="ml-8 h-2 overflow-hidden rounded-full bg-[#F0F0F1]">
                    <div className="h-full rounded-full bg-[#D8B66C]" style={{ width: `${Math.max(2, ((item.volumeUsd ?? 0) / maxVolume) * 100)}%` }} />
                  </div>
                </a>
              )) : <p className="py-8 text-center text-sm text-slate-400">{loading ? "Loading launchpad activity…" : "No confirmed launchpad trades yet."}</p>}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <h2 className="text-lg font-bold">Largest curve reserves</h2>
            <p className="mt-1 text-xs text-slate-400">Real STRK currently available on each bonding curve</p>
            <div className="mt-5 space-y-4">
              {biggestCurves.length ? biggestCurves.map((launch, index) => (
                <a key={launch.token} href={`/token/${encodeURIComponent(launch.token)}`} className="flex items-center justify-between gap-3 rounded-xl border border-[#F0F0F1] p-3 hover:border-[#A3A3A3]">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="text-xs text-[#A3A3A3]">{index + 1}</span>
                    {launch.logoUrl ? <img src={launch.logoUrl} alt="" className="h-8 w-8 rounded-full object-cover" /> : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F3F4F6] text-xs font-bold">{launch.symbol?.slice(0, 1) || "?"}</span>}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{launch.name}</span>
                      <span className="text-xs text-slate-400">${launch.symbol}</span>
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-semibold">{formatUsd(launch.liquidityUsd)}</span>
                    <span className="text-[10px] text-slate-400">{formatNumber(Number(launch.liquidity_strk) || 0)} STRK</span>
                  </span>
                </a>
              )) : <p className="py-8 text-center text-sm text-slate-400">{loading ? "Loading curve reserves…" : "No launch curves found."}</p>}
            </div>
          </div>
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-5">
            <div>
              <h2 className="text-lg font-bold">Latest on-chain activity</h2>
              <p className="mt-1 text-xs text-slate-400">Recent confirmed trades from StarkLaunch bonding curves</p>
            </div>
            <span className="rounded-lg bg-[#F3F4F6] px-3 py-1.5 text-xs text-[#525252]">Live indexed events</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-[#FAFAFA] text-xs text-slate-400">
                <tr><th className="px-5 py-3 font-medium">Token</th><th className="px-5 py-3 font-medium">Side</th><th className="px-5 py-3 font-medium">Wallet</th><th className="px-5 py-3 font-medium">Block</th><th className="px-5 py-3 text-right font-medium">Transaction</th></tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F1]">
                {recentTrades.map((trade) => (
                  <tr key={trade.transactionHash} className="hover:bg-[#FAFAFA]">
                    <td className="px-5 py-3">
                      <a href={`/token/${encodeURIComponent(trade.launch.token)}`} className="font-semibold hover:underline">{trade.launch.name} <span className="text-xs font-normal text-slate-400">${trade.launch.symbol}</span></a>
                    </td>
                    <td className="px-5 py-3"><span className={`rounded-md px-2 py-1 text-xs font-semibold ${trade.type === "buy" ? "bg-[#F0FDF4] text-[#166534]" : "bg-[#FEF2F2] text-[#991B1B]"}`}>{trade.type.toUpperCase()}</span></td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-400">{shortAddress(trade.trader)}</td>
                    <td className="px-5 py-3 text-xs text-slate-400">#{formatNumber(Number(trade.blockNumber) || 0)}</td>
                    <td className="px-5 py-3 text-right"><a href={`https://voyager.online/tx/${trade.transactionHash}`} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline underline-offset-2">View tx ↗</a></td>
                  </tr>
                ))}
                {!recentTrades.length && <tr><td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-400">{loading ? "Loading recent activity…" : "No confirmed trades have been indexed yet."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <p className="mt-5 text-xs leading-5 text-slate-400">
          Metrics cover Factory-confirmed StarkLaunch launches and their indexed on-chain bonding-curve trades. USD volume and protocol revenue are estimates converted using current token/STRK prices, not historical execution-time prices. Curve liquidity reflects live real STRK reserves. Locked liquidity and daily active traders are not shown until those values can be independently verified from on-chain data. Failed or unavailable token price feeds are excluded rather than assigned fabricated USD values.
        </p>
      </div>
    </main>
  );
}
