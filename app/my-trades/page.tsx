"use client";

import { useEffect, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import Link from "next/link";
import { useWallet } from "@/app/components/WalletProvider";

type Launch = { token: string; name: string; symbol: string; creator: string; blockNumber: number };

export default function MyTradesPage() {
  const { account } = useWallet();
  const [launches, setLaunches] = useState<Launch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      await Promise.resolve();
      if (!account?.address) {
        if (active) { setLaunches([]); setLoading(false); }
        return;
      }
      try {
        const response = await fetch("/api/launches", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok || !data?.success || !Array.isArray(data.launches)) throw new Error(data?.error || "KuboFun launch index is unavailable.");
        if (active) setLaunches(data.launches);
      } catch (cause) {
        if (active) setError(friendlyMessage(cause, "Could not load KuboFun activity."));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [account?.address]);

  return (
    <main className="kubofun-trade-page min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="border-b border-white/10 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400"><span className="font-black text-current">KUBO</span><span className="font-black text-[#B58A3B]">FUN</span><span className="mx-2">·</span>Wallet activity</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">My Trades</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">Your future trade history will be indexed from Ekubo swap events. KuboFun does not use bonding-curve sale contracts.</p>
        </header>
        {!account?.address ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8 text-center">
            <h2 className="text-lg font-semibold">Connect your Starknet wallet</h2>
            <p className="mt-2 text-sm text-slate-400">Connect your wallet to view KUBOFUN activity.</p>
          </section>
        ) : loading ? <p className="mt-8 text-sm text-slate-400">Checking KUBOFUN Mainnet activity…</p> : error ? (
          <p className="mt-8 rounded-xl border border-red-400/20 bg-red-400/5 p-4 text-sm text-red-200">{error}</p>
        ) : (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8">
            <h2 className="text-lg font-semibold">Ekubo trade indexing is not enabled yet</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">The old sale-contract trade feed has been disconnected. This page will show confirmed buys and sells only after the KUBOFUN Ekubo swap-event indexer is connected; it will not substitute trades from the previous project.</p>
            {launches.length > 0 && <p className="mt-4 text-xs text-slate-500">{launches.length} KUBOFUN launches are currently indexed.</p>}
            <Link href="/markets" className="mt-5 inline-flex rounded-lg border border-white/15 px-4 py-2 text-sm font-semibold hover:border-[#D6B66C]">Explore markets</Link>
          </section>
        )}
      </div>
    </main>
  );
}
