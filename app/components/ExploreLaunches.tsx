"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import TokenLogo from "./TokenLogo";
type FactoryLaunch = {
  creator: string;
  token: string;
  quoteAsset: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  name: string;
  symbol: string;
  tokenSupply: string;
  tokenAmountInPool: string;
  launchFeeStrk: string;
  blockNumber: number;
  transactionHash: string;
  logo_url?: string | null;
  description?: string | null;
};



type Tab = "all" | "newest";

function shortAddress(value: string) {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

function compact(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
}

function formatSupply(raw: string, decimals: number) {
  try {
    const amount = Number(BigInt(raw)) / 10 ** decimals;
    return Number.isFinite(amount) ? compact(amount) : "—";
  } catch {
    return "—";
  }
}

export default function ExploreLaunches() {
  const [launches, setLaunches] = useState<FactoryLaunch[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");

  const loadLaunches = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/launches", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data?.success || !Array.isArray(data.launches)) {
        throw new Error(data?.error || "Could not load KuboFun factory launches.");
      }
      if (data.configured === false) {
        setLaunches([]);
        setError("KuboFun Mainnet factory is not configured yet. No legacy factory launches are shown.");
        return;
      }
      setLaunches(data.launches);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load KuboFun launches.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadLaunches();
    const interval = window.setInterval(() => void loadLaunches(true), 60000);
    return () => window.clearInterval(interval);
  }, [loadLaunches]);

  const visibleLaunches = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = launches.filter((launch) =>
      !query || [launch.name, launch.symbol, launch.token, launch.creator].some((value) =>
        String(value || "").toLowerCase().includes(query),
      ),
    );
    return [...filtered].sort((a, b) => {
      const officialOrder = Number(b.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4") - Number(a.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4");
      if (officialOrder !== 0) return officialOrder;
      return Number(b.blockNumber) - Number(a.blockNumber);
    });
  }, [launches, search, tab]);

  const creatorCount = useMemo(
    () => new Set(launches.map((launch) => launch.creator.toLowerCase())).size,
    [launches],
  );
  const latestBlock = launches.reduce((latest, launch) => Math.max(latest, Number(launch.blockNumber) || 0), 0);

  return (
    <main className="min-h-screen bg-[#101A2A] text-[#F3F0E8] kubofun-explore-page">
      <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8 lg:py-10">
        <header className="flex flex-col justify-between gap-5 border-b border-white/10 pb-7 md:flex-row md:items-end">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-slate-300">
              <span className="h-2 w-2 rounded-full bg-[#D6B66C]" />
              KuboFun factory
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Discover launches</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">
              Every token shown here comes from KuboFun’s direct Ekubo factory on Starknet Mainnet.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/#create-token" className="kubo-primary-cta inline-flex h-10 items-center rounded-lg px-4 text-sm transition">
              + Launch a token
            </Link>
            <button onClick={() => void loadLaunches(true)} disabled={refreshing} className="h-10 rounded-lg border border-white/15 bg-[#202E40] px-4 text-sm font-semibold text-slate-200 transition hover:border-[#D8B66C] disabled:opacity-50">
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </header>

        <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Verified launches</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{loading ? "—" : launches.length.toLocaleString()}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Unique creators</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{loading ? "—" : creatorCount.toLocaleString()}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Latest launch block</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{loading || !latestBlock ? "—" : compact(latestBlock)}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#202E40] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Network</p>
            <p className="mt-2 text-2xl font-semibold">Starknet</p>
          </div>
        </section>

        <section className="mt-7 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1 border-b border-white/10 lg:border-0">
            <button onClick={() => setTab("all")} className={`border-b-2 px-3 py-3 text-sm font-semibold transition ${tab === "all" ? "border-[#D6B66C] text-[#F3F0E8]" : "border-transparent text-slate-400 hover:text-slate-200"}`}>All launches</button>
            <button onClick={() => setTab("newest")} className={`border-b-2 px-3 py-3 text-sm font-semibold transition ${tab === "newest" ? "border-[#D6B66C] text-[#F3F0E8]" : "border-transparent text-slate-400 hover:text-slate-200"}`}>Newest</button>
          </div>
          <div className="relative">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></svg>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search token, ticker or creator" className="h-10 w-full rounded-lg border border-white/15 bg-[#202E40] pl-9 pr-3 text-sm outline-none transition focus:border-[#777] sm:w-72" />
          </div>
        </section>

        {error && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#202E40] p-4 text-sm text-rose-200"><span>{error}</span><button onClick={() => void loadLaunches()} className="font-semibold underline">Try again</button></div>}

        <section className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-[#202E40]">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-5">
            <div>
              <h2 className="text-sm font-semibold">KuboFun launches</h2>
              <p className="mt-0.5 text-xs text-slate-400">KuboFun TokenLaunched events are the source of truth. Unindexed market metrics are not fabricated.</p>
            </div>
            <span className="text-xs tabular-nums text-slate-400">{loading ? "Loading…" : `${visibleLaunches.length} results`}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] border-collapse text-left">
              <thead className="bg-[#182333] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-5 py-3">Token</th>
                  <th className="px-4 py-3 text-right">Supply</th>
                  <th className="px-4 py-3">Creator</th>
                  <th className="px-4 py-3 text-right">Launch block</th>
                  <th className="px-4 py-3">Ekubo position</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {loading && launches.length === 0 ? Array.from({ length: 6 }).map((_, index) => (
                  <tr key={index}><td colSpan={6} className="px-5 py-5"><div className="h-8 animate-pulse rounded bg-[#26364B]" /></td></tr>
                )) : visibleLaunches.map((launch, index) => (
                  <tr key={launch.token} className="group transition hover:bg-[#182333]">
                    <td className="px-5 py-3.5">
                      <Link href={`/token/${encodeURIComponent(launch.token)}`} className="flex min-w-0 items-center gap-3">
                        <span className="w-5 text-xs tabular-nums text-slate-500">{index + 1}</span>
                        <TokenLogo
                          src={launch.logo_url}
                          symbol={launch.symbol}
                          alt={`${launch.name} logo`}
                          className="h-9 w-9 border border-white/10 bg-[#26364B]"
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5"><span className="block max-w-[220px] truncate text-sm font-semibold text-[#F3F0E8]">{launch.name}</span>{launch.token.toLowerCase() === "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4" && <span title="Official Kubofun token — verified" aria-label="Official Kubofun token — verified" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#D6B66C] bg-[#D6B66C]/15 text-xs font-black text-[#E5C47D]">✓</span>}</span>
                          <span className="mt-0.5 block text-[11px] font-medium text-slate-400">{launch.symbol} · {shortAddress(launch.token)}</span>
                          {launch.description && (
                            <span className="mt-1 block max-w-[420px] truncate text-[11px] text-slate-400">{launch.description}</span>
                          )}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-right text-sm tabular-nums text-slate-200">{formatSupply(launch.tokenSupply, 18)}</td>
                    <td className="px-4 py-3.5 text-xs text-slate-300">{shortAddress(launch.creator)}</td>
                    <td className="px-4 py-3.5 text-right text-sm tabular-nums text-slate-200">{Number(launch.blockNumber).toLocaleString()}</td>
                    <td className="px-4 py-3.5 text-xs text-slate-300">{launch.quoteSymbol} · #{launch.positionId}</td>
                    <td className="px-5 py-3.5 text-right"><div className="flex items-center justify-end gap-2"><Link href={`/token/${encodeURIComponent(launch.token)}`} className="inline-flex h-8 items-center rounded-lg border border-white/15 px-3 text-xs font-semibold text-slate-200 transition hover:border-[#D6B66C] hover:bg-[#D6B66C] hover:text-white">Trade</Link></div></td>
                  </tr>
                ))}
                {!loading && visibleLaunches.length === 0 && <tr><td colSpan={6} className="px-5 py-16 text-center"><p className="text-sm font-semibold text-slate-200">No launches found</p><p className="mt-1 text-xs text-slate-400">Try another search term or refresh the Factory index.</p></td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <p className="mt-3 text-[11px] leading-5 text-slate-400">Only tokens emitted by the configured KuboFun Mainnet factory are listed. Price, FDV, volume and liquidity are intentionally omitted until a reliable Factory-token market index is connected.</p>
      </div>
    </main>
  );
}
