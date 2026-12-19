"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useWallet } from "../components/WalletProvider";

type Launch = {
  token: string; name: string; symbol: string; creator: string; quoteSymbol: "STRK" | "USDC";
  positionId: string; tokenSupply: string; blockNumber: number; transactionHash: string;
};
function normalizeAddress(value: string) {
  try { return "0x" + BigInt(value).toString(16); } catch { return value.toLowerCase(); }
}

export default function CreatorDashboardPage() {
  const { account } = useWallet();
  const [launches, setLaunches] = useState<Launch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!account?.address) { setLaunches([]); setLoading(false); return; }
    setLoading(true);
    try {
      const response = await fetch("/api/launches", { cache: "no-store" });
      const data: unknown = await response.json();
      if (!response.ok || !data || typeof data !== "object") throw new Error("Kubo launch index is unavailable.");
      const result = data as { success?: boolean; launches?: Launch[]; error?: string };
      if (!result.success || !Array.isArray(result.launches)) throw new Error(result.error || "Could not load Kubo launches.");
      const walletAddress = normalizeAddress(account.address);
      setLaunches(result.launches.filter((launch) => normalizeAddress(launch.creator) === walletAddress));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Creator dashboard could not be loaded.");
    } finally { setLoading(false); }
  }, [account]);
  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const interval = window.setInterval(() => void load(), 60000);
    return () => { window.clearTimeout(initial); window.clearInterval(interval); };
  }, [load]);

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Kubo · Creator tools</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">Creator dashboard</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">Your tokens and locked Ekubo positions, verified from Kubo Mainnet factory events.</p>
        {!account?.address ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-10 text-center"><h2 className="text-xl font-semibold">Connect your creator wallet</h2><p className="mt-2 text-sm text-slate-400">Your launches are matched against the creator address recorded on-chain.</p></section>
        ) : (
          <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
            {error && <p role="alert" className="border-b border-red-400/20 p-4 text-sm text-red-200">{error}</p>}
            {launches.map((launch) => (
              <article key={launch.token} className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5 last:border-0">
                <div><h2 className="font-semibold">{launch.name} <span className="text-sm text-slate-400">{"$" + launch.symbol}</span></h2><p className="mt-1 text-xs text-slate-400">{launch.quoteSymbol} pool · position {launch.positionId} · block {launch.blockNumber.toLocaleString()}</p></div>
                <Link href={"/token/" + encodeURIComponent(launch.token)} className="rounded-lg border border-white/15 px-4 py-2 text-sm font-semibold hover:border-[#D6B66C]">Manage token and fees</Link>
              </article>
            ))}
            {loading && <p className="p-8 text-center text-sm text-slate-400">Loading your Kubo launches…</p>}
            {!loading && !error && launches.length === 0 && <div className="p-10 text-center"><h2 className="font-semibold">No Kubo launches found</h2><p className="mt-2 text-sm text-slate-400">Tokens created by this wallet through the Kubo factory will appear here.</p><Link href="/#create-token" className="stark-primary-cta mt-5 inline-flex rounded-xl px-5 py-3 text-sm">Launch a token</Link></div>}
          </section>
        )}
      </div>
    </main>
  );
}
