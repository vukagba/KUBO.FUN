"use client";

import { useEffect, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import Link from "next/link";
import { useWallet } from "@/app/components/WalletProvider";
import CreatorFeeSettings from "@/app/components/CreatorFeeSettings";

type Launch = {
  creator: string;
  token: string;
  name: string;
  symbol: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  tokenSupply: string;
  tokenAmountInPool: string;
  launchFeeStrk: string;
  blockNumber: number;
  transactionHash: string;
};

function sameAddress(left: string, right: string) {
  try { return BigInt(left) === BigInt(right); }
  catch { return left.toLowerCase() === right.toLowerCase(); }
}

function short(value: string) {
  return value ? `${value.slice(0, 8)}…${value.slice(-6)}` : "—";
}

function formatSupply(raw: string) {
  try {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Number(BigInt(raw)) / 1e18);
  } catch { return "—"; }
}

export default function CreatorDashboardPage() {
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
      if (active) { setLoading(true); setError(""); }
      try {
        const response = await fetch("/api/launches", { cache: "no-store" });
        const data: unknown = await response.json();
        if (!response.ok || !data || typeof data !== "object" || !("success" in data) || data.success !== true || !("launches" in data) || !Array.isArray(data.launches)) {
          throw new Error("KuboFun Mainnet launch index is unavailable.");
        }
        const mine = (data.launches as Launch[]).filter((launch) => sameAddress(launch.creator, account.address));
        if (active) setLaunches(mine);
      } catch (cause) {
        if (active) setError(friendlyMessage(cause, "Creator launches could not be loaded."));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [account?.address]);

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8 kubofun-theme-page">
      <div className="mx-auto max-w-6xl">
        <header className="border-b border-white/10 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">KuboFun · Creator dashboard</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">Your launches</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">Manage creator fee allocation and review tokens launched through KuboFun’s direct Ekubo factory.</p>
        </header>

        {!account?.address ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8 text-center">
            <h2 className="text-lg font-semibold">Connect your Starknet wallet</h2>
            <p className="mt-2 text-sm text-slate-400">Connect the creator wallet used to launch your KuboFun tokens.</p>
          </section>
        ) : loading ? (
          <p className="mt-8 text-sm text-slate-400">Loading your Mainnet launches…</p>
        ) : error ? (
          <p className="mt-8 rounded-xl border border-red-400/20 bg-red-400/5 p-4 text-sm text-red-200">{error}</p>
        ) : launches.length === 0 ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8 text-center">
            <h2 className="text-lg font-semibold">No KuboFun launches found</h2>
            <p className="mt-2 text-sm text-slate-400">Launches are matched against your connected wallet address and the configured KuboFun Mainnet factory.</p>
            <Link href="/#create-token" className="mt-4 inline-flex rounded-lg bg-[#D6B66C] px-4 py-2 text-sm font-semibold text-[#101A2A]">Create a token</Link>
          </section>
        ) : (
          <div className="mt-7 space-y-6">
            {launches.map((launch) => (
              <section key={launch.token} className="overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5">
                  <div>
                    <h2 className="text-lg font-bold">{launch.name}<VerifiedBadge address={launch.token} /> <span className="text-sm font-medium text-slate-400">${launch.symbol}</span></h2>
                    <p className="mt-1 text-xs text-slate-400">{short(launch.token)} · {launch.quoteSymbol} quote · Ekubo position #{launch.positionId}</p>
                  </div>
                  <Link href={`/token/${encodeURIComponent(launch.token)}`} className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold hover:border-[#D6B66C]">View token</Link>
                </div>
                <div className="grid gap-3 p-5 sm:grid-cols-3">
                  <div><p className="text-xs text-slate-400">Fixed supply</p><p className="mt-1 font-semibold">{formatSupply(launch.tokenSupply)}</p></div>
                  <div><p className="text-xs text-slate-400">Tokens placed in pool</p><p className="mt-1 font-semibold">{formatSupply(launch.tokenAmountInPool)}</p></div>
                  <div><p className="text-xs text-slate-400">Launch fee paid</p><p className="mt-1 font-semibold">{launch.launchFeeStrk} STRK</p></div>
                </div>
                <div className="border-t border-white/10 p-5">
                  <CreatorFeeSettings creator={launch.creator} positionId={launch.positionId} launchTokenAddress={launch.token} quoteSymbol={launch.quoteSymbol} />
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
