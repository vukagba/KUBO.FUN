"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type Launch = {
  token: string;
  name: string;
  symbol: string;
  creator: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  tokenSupply: string;
  launchFeeStrk: string;
  blockNumber: number;
};

function number(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export default function MetricsPage() {
  const [launches, setLaunches] = useState<Launch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [configured, setConfigured] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/launches", { cache: "no-store" });
        const data: unknown = await response.json();
        if (!response.ok || !data || typeof data !== "object") throw new Error("Kubo launch index is unavailable.");
        const result = data as { success?: boolean; configured?: boolean; launches?: Launch[]; error?: string };
        if (!result.success || !Array.isArray(result.launches)) throw new Error(result.error || "Could not load Kubo factory data.");
        if (active) {
          setLaunches(result.launches);
          setConfigured(result.configured === true);
          setUpdatedAt(new Date());
          setError("");
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Kubo metrics could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }
    const initial = window.setTimeout(() => void load(), 0);
    const interval = window.setInterval(() => void load(), 60000);
    return () => { active = false; window.clearTimeout(initial); window.clearInterval(interval); };
  }, []);

  const creators = useMemo(() => new Set(launches.map((item) => item.creator.toLowerCase())).size, [launches]);
  const supply = useMemo(() => launches.reduce((sum, item) => {
    try { return sum + Number(BigInt(item.tokenSupply)) / 1e18; } catch { return sum; }
  }, 0), [launches]);
  const launchFees = useMemo(() => launches.reduce((sum, item) => {
    const amount = Number(item.launchFeeStrk);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0), [launches]);
  const strkPools = launches.filter((item) => item.quoteSymbol === "STRK").length;
  const usdcPools = launches.filter((item) => item.quoteSymbol === "USDC").length;

  const cards = [
    ["Kubo tokens launched", loading ? "—" : number(launches.length), "Confirmed Kubo factory events"],
    ["Unique creators", loading ? "—" : number(creators), "Distinct on-chain creator addresses"],
    ["Minted token supply", loading ? "—" : number(supply), "Fixed supply per launch: 1 billion tokens"],
    ["Launch fees recorded", loading ? "—" : number(launchFees) + " STRK", "Factory launch-fee event amounts"],
    ["STRK quote pools", loading ? "—" : number(strkPools), "Kubo launches paired with STRK"],
    ["USDC quote pools", loading ? "—" : number(usdcPools), "Kubo launches paired with native USDC"],
  ];

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Kubo · Mainnet data</p><h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Platform metrics</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">Verified launch activity from the Kubo direct-Ekubo factory.</p></div>
          <p className="text-xs text-slate-400">{updatedAt ? "Updated " + updatedAt.toLocaleTimeString() : "Live index"}</p>
        </header>
        {error && <p role="alert" className="mt-6 rounded-xl border border-red-400/30 bg-red-400/10 p-4 text-sm text-red-200">{error}</p>}
        {!configured && !loading && <p className="mt-6 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">Kubo Mainnet factory address and verified deployment block are not configured yet.</p>}
        <section className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map(([label, value, detail]) => <article key={label} className="rounded-2xl border border-white/10 bg-[#17263A] p-5"><p className="text-sm text-slate-400">{label}</p><p className="mt-3 text-3xl font-bold">{value}</p><p className="mt-2 text-xs text-slate-400">{detail}</p></article>)}
        </section>
        <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
          <div className="border-b border-white/10 p-5"><h2 className="text-lg font-bold">Latest Kubo launches</h2><p className="mt-1 text-xs text-slate-400">Confirmed Mainnet factory events only.</p></div>
          <div className="divide-y divide-white/10">
            {launches.slice(0, 20).map((launch) => <Link key={launch.token} href={"/token/" + encodeURIComponent(launch.token)} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-white/5"><span><strong className="text-sm">{launch.name}</strong><span className="ml-2 text-xs text-slate-400">{"$" + launch.symbol}</span><span className="mt-1 block text-xs text-slate-500">Creator {launch.creator.slice(0, 10)}… · {launch.quoteSymbol} pool</span></span><span className="text-xs text-slate-400">Block {launch.blockNumber.toLocaleString()}</span></Link>)}
            {!loading && launches.length === 0 && <p className="p-8 text-center text-sm text-slate-400">No confirmed Kubo launches are indexed yet.</p>}
          </div>
        </section>
        <p className="mt-5 text-xs leading-5 text-slate-500">Only confirmed Kubo factory launch records are reported here. Swap volume, collected swap fees, liquidity and holder counts are not estimated from the retired bonding-curve system. These metrics will expand when a verified Ekubo swap and fee-collection index is connected.</p>
      </div>
    </main>
  );
}
