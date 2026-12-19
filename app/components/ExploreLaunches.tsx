"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

type KuboLaunch = {
  token: string;
  name: string;
  symbol: string;
  creator: string;
  quoteAsset: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  initialTick: string;
  tokenSupply: string;
  tokenAmountInPool: string;
  launchFeeStrk: string;
  transactionHash: string;
  blockNumber: number;
};

function shortAddress(value: string) {
  return value ? `${value.slice(0, 8)}…${value.slice(-6)}` : "—";
}

function compact(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
}

function formatSupply(raw: string) {
  try {
    return compact(Number(BigInt(raw)) / 1e18);
  } catch {
    return "—";
  }
}

export default function ExploreLaunches() {
  const [launches, setLaunches] = useState<KuboLaunch[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const loadLaunches = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/launches", { cache: "no-store" });
      const data: unknown = await response.json();
      if (!response.ok || !data || typeof data !== "object") {
        throw new Error("Kubo launch index is unavailable.");
      }
      const result = data as { success?: boolean; configured?: boolean; launches?: KuboLaunch[]; error?: string };
      if (result.success !== true || !Array.isArray(result.launches)) {
        throw new Error(result.error || "Could not load confirmed Kubo factory launches.");
      }
      setConfigured(result.configured === true);
      setLaunches(result.launches);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load Kubo launches.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void loadLaunches(), 0);
    const interval = window.setInterval(() => void loadLaunches(true), 60000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [loadLaunches]);

  const visibleLaunches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return [...launches]
      .filter((launch) => !query || [launch.name, launch.symbol, launch.token, launch.creator].some((value) => String(value || "").toLowerCase().includes(query)))
      .sort((a, b) => Number(b.blockNumber) - Number(a.blockNumber));
  }, [launches, search]);

  const creatorCount = useMemo(() => new Set(launches.map((launch) => launch.creator.toLowerCase())).size, [launches]);
  const latestBlock = launches.reduce((latest, launch) => Math.max(latest, Number(launch.blockNumber) || 0), 0);

  return (
    <main className="min-h-screen bg-[#101A2A] text-[#F3F0E8]">
      <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8 lg:py-10">
        <header className="flex flex-col justify-between gap-5 border-b border-white/10 pb-7 md:flex-row md:items-end">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-slate-300"><span className="h-2 w-2 rounded-full bg-[#D6B66C]" /> Kubo launchpad · Starknet Mainnet</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Discover launches</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">Tokens created by the Kubo direct-Ekubo factory. Launch records are read from confirmed Mainnet factory events.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/#create-token" className="stark-primary-cta inline-flex h-10 items-center rounded-lg px-4 text-sm transition">+ Launch a token</Link>
            <button onClick={() => void loadLaunches(true)} disabled={refreshing} className="h-10 rounded-lg border border-white/15 bg-[#202E40] px-4 text-sm font-semibold text-slate-200 transition hover:border-[#D8B66C] disabled:opacity-50">{refreshing ? "Refreshing…" : "Refresh"}</button>
          </div>
        </header>

        <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Verified launches</p><p className="mt-2 text-2xl font-semibold tabular-nums">{loading ? "—" : launches.length.toLocaleString()}</p></div>
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Unique creators</p><p className="mt-2 text-2xl font-semibold tabular-nums">{loading ? "—" : creatorCount.toLocaleString()}</p></div>
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Latest launch block</p><p className="mt-2 text-2xl font-semibold tabular-nums">{loading || !latestBlock ? "—" : compact(latestBlock)}</p></div>
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Quote assets</p><p className="mt-2 text-2xl font-semibold">STRK · USDC</p></div>
        </section>

        <section className="mt-7 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold">Kubo factory launches</h2>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search token, ticker or creator" className="h-10 w-full rounded-lg border border-white/15 bg-[#202E40] px-3 text-sm outline-none transition focus:border-[#777] sm:w-72" />
        </section>

        {!configured && !loading && <div className="mt-5 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">The Kubo factory address and verified deployment block are not configured yet. Launches will appear here after the Mainnet factory configuration is completed.</div>}
        {error && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#202E40] p-4 text-sm text-rose-200"><span>{error}</span><button onClick={() => void loadLaunches()} className="font-semibold underline">Try again</button></div>}

        <section className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-[#202E40]">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-5"><div><h2 className="text-sm font-semibold">Verified Kubo tokens</h2><p className="mt-0.5 text-xs text-slate-400">Only confirmed Kubo factory events are listed.</p></div><span className="text-xs tabular-nums text-slate-400">{loading ? "Loading…" : `${visibleLaunches.length} results`}</span></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead className="bg-[#182333] text-[10px] font-bold uppercase tracking-wider text-slate-400"><tr><th className="px-5 py-3">Token</th><th className="px-4 py-3 text-right">Supply</th><th className="px-4 py-3">Creator</th><th className="px-4 py-3">Quote asset</th><th className="px-4 py-3 text-right">Block</th><th className="px-5 py-3 text-right">Action</th></tr></thead>
              <tbody className="divide-y divide-white/10">
                {visibleLaunches.map((launch) => <tr key={launch.token} className="transition hover:bg-[#182333]">
                  <td className="px-5 py-3.5"><Link href={`/token/${encodeURIComponent(launch.token)}`} className="block"><span className="block text-sm font-semibold">{launch.name}</span><span className="mt-0.5 block text-[11px] text-slate-400">{launch.symbol} · {shortAddress(launch.token)}</span></Link></td>
                  <td className="px-4 py-3.5 text-right text-sm tabular-nums">{formatSupply(launch.tokenSupply)}</td>
                  <td className="px-4 py-3.5 text-xs text-slate-300">{shortAddress(launch.creator)}</td>
                  <td className="px-4 py-3.5 text-xs text-slate-300">{launch.quoteSymbol}</td>
                  <td className="px-4 py-3.5 text-right text-sm tabular-nums">{Number(launch.blockNumber).toLocaleString()}</td>
                  <td className="px-5 py-3.5 text-right"><Link href={`/token/${encodeURIComponent(launch.token)}`} className="inline-flex h-8 items-center rounded-lg border border-white/15 px-3 text-xs font-semibold text-slate-200 transition hover:border-[#D6B66C] hover:bg-[#D6B66C] hover:text-[#101A2A]">View token</Link></td>
                </tr>)}
                {!loading && visibleLaunches.length === 0 && <tr><td colSpan={6} className="px-5 py-16 text-center text-sm text-slate-400">{configured ? "No Kubo launches have been indexed yet." : "Kubo Mainnet factory is not configured."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
