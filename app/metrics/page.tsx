"use client";

import { useEffect, useMemo, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import VerifiedBadge from "@/app/components/VerifiedBadge";

type Launch = {
  token: string;
  name: string;
  symbol: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  tokenSupply: string;
  tokenAmountInPool: string;
  launchFeeStrk: string;
  blockNumber: number;
};

type PoolStats = { volume24h?: number | null; tradeCount?: number | null };

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
    <p className="text-sm text-slate-400">{label}</p>
    <p className="mt-3 text-2xl font-bold">{value}</p>
    <p className="mt-2 text-xs text-slate-500">{detail}</p>
  </div>;
}

export default function MetricsPage() {
  const [launches, setLaunches] = useState<Launch[]>([]);
  const [poolStats, setPoolStats] = useState<PoolStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/launches", { cache: "no-store" });
        const data: unknown = await response.json();
        if (!response.ok || !data || typeof data !== "object" || !("success" in data) || data.success !== true || !("launches" in data) || !Array.isArray(data.launches)) {
          throw new Error("KuboFun Mainnet factory data is unavailable.");
        }
        const rows = data.launches as Launch[];
        const stats = await Promise.all(rows.map(async (launch) => {
          try {
            const query = new URLSearchParams({ token: launch.token, quoteAsset: launch.quoteSymbol, interval: "300" });
            const poolResponse = await fetch(`/api/kubo/pool?${query.toString()}`, { cache: "no-store" });
            const poolData = await poolResponse.json();
            return poolResponse.ok && poolData?.success ? { volume24h: Number(poolData.volume24h), tradeCount: Number(poolData.tradeCount) } : {};
          } catch { return {}; }
        }));
        if (active) { setLaunches(rows); setPoolStats(stats); }
      } catch (cause) {
        if (active) setError(friendlyMessage(cause, "KuboFun metrics could not be loaded."));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const timer = window.setInterval(() => { setLoading(true); void load(); }, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const totals = useMemo(() => ({
    launchFees: launches.reduce((sum, launch) => sum + (Number(launch.launchFeeStrk) || 0), 0),
    poolVolume: poolStats.reduce((sum, item) => sum + (Number.isFinite(item.volume24h) ? Number(item.volume24h) : 0), 0),
    volumeCoverage: poolStats.filter((item) => item.volume24h != null && Number.isFinite(item.volume24h)).length,
    poolTrades: poolStats.reduce((sum, item) => sum + (Number(item.tradeCount) || 0), 0),
  }), [launches, poolStats]);

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8 kubofun-theme-page">
      <div className="mx-auto max-w-7xl">
        <header className="border-b border-white/10 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">KuboFun · Mainnet analytics</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">Platform metrics</h1>
          <p className="mt-2 text-sm text-slate-400">Metrics are sourced from KuboFun factory launch events and Ekubo pool data. Legacy bonding-curve activity is excluded.</p>
        </header>
        {error && <p className="mt-6 rounded-xl border border-red-400/20 bg-red-400/5 p-4 text-sm text-red-200">{error}</p>}
        <section className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="KuboFun launches" value={loading ? "—" : launches.length.toLocaleString()} detail="Confirmed KuboFun Mainnet TokenLaunched events" />
          <Stat label="Launch fees paid" value={loading ? "—" : `${totals.launchFees.toLocaleString(undefined, { maximumFractionDigits: 4 })} STRK`} detail="Separate 50 STRK creation fee per launch" />
          <Stat label="24h Ekubo volume" value={loading || totals.volumeCoverage === 0 ? "Unavailable" : money(totals.poolVolume)} detail={`${totals.volumeCoverage} of ${launches.length} KuboFun pools returned volume data`} />
          <Stat label="24h pool trades" value={loading || totals.volumeCoverage === 0 ? "—" : totals.poolTrades.toLocaleString()} detail="Ekubo indexed pair activity; not KuboFun fee revenue" />
        </section>
        <section className="mt-7 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
          <div className="border-b border-white/10 p-5">
            <h2 className="font-semibold">KuboFun launches</h2>
            <p className="mt-1 text-xs text-slate-400">The launch fee is separate from pool swap fees.</p>
          </div>
          {loading ? <p className="p-6 text-sm text-slate-400">Loading Mainnet metrics…</p> : launches.length === 0 ? <p className="p-6 text-sm text-slate-400">No launches indexed yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead className="bg-[#101A2A] text-xs text-slate-400"><tr><th className="px-5 py-3">Token</th><th className="px-5 py-3">Quote</th><th className="px-5 py-3">Position</th><th className="px-5 py-3">Launch fee</th><th className="px-5 py-3">Block</th></tr></thead>
                <tbody className="divide-y divide-white/10">{launches.map((launch) => <tr key={launch.token}><td className="px-5 py-3 font-semibold">{launch.name}<VerifiedBadge address={launch.token} /> <span className="text-xs text-slate-400">${launch.symbol}</span></td><td className="px-5 py-3">{launch.quoteSymbol}</td><td className="px-5 py-3">#{launch.positionId}</td><td className="px-5 py-3">{launch.launchFeeStrk} STRK</td><td className="px-5 py-3">{launch.blockNumber.toLocaleString()}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </section>
        <p className="mt-5 text-xs leading-5 text-slate-500">Creator fee distributions, KuboFun treasury swap-fee receipts, and Ekubo protocol fees are not presented as collected revenue here: those require verified collection-event indexing. Legacy sale-contract and bonding-curve metrics are excluded.</p>
      </div>
    </main>
  );
}
