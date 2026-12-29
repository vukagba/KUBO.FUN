"use client";

import { useEffect, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import Link from "next/link";
import Image from "next/image";
import TiltCard from "./TiltCard";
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
  logoUrl?: string | null;
};

type Stats = { price: number; change: number | null; volume: number; trades: number; closes: number[]; loaded: boolean; available: boolean };

function sameAddress(left: string, right: string) {
  try { return BigInt(left) === BigInt(right); }
  catch { return left.toLowerCase() === right.toLowerCase(); }
}

function short(value: string) {
  return value ? `${value.slice(0, 8)}…${value.slice(-6)}` : "—";
}

async function mapLimit<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      await task(item);
    }
  });
  await Promise.all(workers);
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
  const [stats, setStats] = useState<Record<string, Stats>>({});
  const [copied, setCopied] = useState("");
  const [refresh, setRefresh] = useState(0);

  // Price, volume and a small chart for each of your tokens.
  useEffect(() => {
    let active = true;
    setStats({});
    void mapLimit(launches, 3, async (launch) => {
      const common = {
        token: launch.token,
        quoteAsset: launch.quoteSymbol,
        positionId: launch.positionId,
      };
      const summaryQuery = new URLSearchParams({ ...common, summary: "1" });
      const historyQuery = new URLSearchParams({ ...common, interval: "900" });
      const [summary, history] = await Promise.all([
        fetch(`/api/kubo/pool?${summaryQuery}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        }).then((r) => r.json()).catch(() => null),
        fetch(`/api/kubo/pool?${historyQuery}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        }).then((r) => r.json()).catch(() => null),
      ]);
      if (!active) return;
      const available = summary?.success === true;
      const historyAvailable = history?.success === true;
      const summaryPrice = Number(summary?.currentPrice);
      const historyPrice = Number(history?.currentPrice);
      setStats((all) => ({
        ...all,
        [launch.token]: {
          price: Number.isFinite(summaryPrice) && summaryPrice > 0
            ? summaryPrice
            : Number.isFinite(historyPrice) && historyPrice > 0 ? historyPrice : 0,
          change: available ? summary.priceChange24h ?? null : null,
          volume: available ? Number(summary.volume24h) || 0 : 0,
          trades: available ? Number(summary.tradeCount) || 0 : 0,
          closes: historyAvailable ? (history.candles ?? []).map((c: { close: number }) => c.close) : [],
          loaded: true,
          available,
        },
      }));
    });
    return () => { active = false; };
  }, [launches, refresh]);

  const loaded = launches.map((l) => stats[l.token]).filter((item): item is Stats => Boolean(item?.loaded));
  const complete = loaded.length === launches.length;
  const availableCount = loaded.filter((item) => item.available).length;
  const allAvailable = complete && availableCount === launches.length;
  const summaryState = !complete ? "Loading…" : availableCount === 0 ? "Unavailable" : allAvailable ? "ready" : "Partial";
  const usd = (value: number) => `$${value.toLocaleString("en-US", { maximumSignificantDigits: 4 })}`;
  const spark = (values: number[]) => {
    const low = Math.min(...values), span = Math.max(...values) - low;
    return values.map((v, i) => `${(i / (values.length - 1)) * 120},${span ? 34 - ((v - low) / span) * 30 : 19}`).join(" ");
  };
  const action = "inline-flex h-9 items-center rounded-lg border border-white/15 px-3 !text-xs font-semibold transition hover:-translate-y-0.5 hover:border-[#D6B66C] active:translate-y-0";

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
        <header className="!bg-transparent flex flex-wrap items-center gap-4 border-b border-white/10 pb-6">
          <Image src="/kubofun-logo-clear.png" alt="" width={72} height={72} unoptimized className="drop-shadow-[0_14px_14px_rgba(214,182,108,0.45)] motion-safe:animate-[creator-float_5s_ease-in-out_infinite]" />
          <div className="mr-auto">
            <h1 className="text-3xl font-bold tracking-tight">Creator Dashboard</h1>
            <p className="mt-1 text-sm text-slate-400">See how your tokens are doing and manage your fees.</p>
          </div>
          <button type="button" onClick={() => setRefresh((n) => n + 1)} className="rounded-xl border border-white/15 px-4 py-3 !text-sm font-semibold">Refresh</button>
          <Link href="/#create-token" className="kubo-primary-cta rounded-xl px-4 py-3 text-sm font-bold transition hover:-translate-y-0.5 active:translate-y-0">+ Create a token</Link>
          <style>{`@keyframes creator-float { 0%,100% { transform: perspective(400px) rotateY(-14deg) translateY(0) } 50% { transform: perspective(400px) rotateY(14deg) translateY(-7px) } }`}</style>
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
            <div className="grid gap-4 sm:grid-cols-3">
              {[["Your tokens", String(launches.length)], ["24h volume", summaryState === "ready" ? usd(loaded.reduce((n, x) => n + x.volume, 0)) : summaryState], ["24h trades", summaryState === "ready" ? String(loaded.reduce((n, x) => n + x.trades, 0)) : summaryState]].map(([label, value]) => (
                <TiltCard key={label} className="p-5"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></TiltCard>
              ))}
            </div>
            {launches.map((launch) => {
              const data = stats[launch.token];
              const href = `/token/${encodeURIComponent(launch.token)}`;
              return (
                <TiltCard key={launch.token} className="p-5">
                  <div className="flex flex-wrap items-center gap-4">
                    {launch.logoUrl ? <img src={launch.logoUrl} alt="" className="h-14 w-14 rounded-full object-cover shadow-lg" /> : <span className="flex h-14 w-14 items-center justify-center rounded-full border border-[#D6B66C]/40 text-xl font-bold">{launch.symbol.slice(0, 1)}</span>}
                    <div className="mr-auto">
                      <h2 className="text-lg font-bold">{launch.name}<VerifiedBadge address={launch.token} /> <span className="text-sm font-medium text-slate-400">${launch.symbol}</span></h2>
                      <p className="mt-1 text-xs text-slate-400">{short(launch.token)}</p>
                    </div>
                    {data && data.closes.length > 1 && <svg viewBox="0 0 120 38" className="h-10 w-32" aria-label="Recent price"><polyline points={spark(data.closes)} fill="none" stroke="#22C55E" strokeWidth="2" /></svg>}
                    <div className="text-right">
                      <p className="font-bold">{data?.price ? usd(data.price) : "—"}</p>
                      {data?.price ? <p className="text-xs text-slate-400">Market value {usd(data.price * Number(BigInt(launch.tokenSupply) / 10n ** 18n))}</p> : null}
                      <p className={`text-xs ${data?.change == null ? "text-slate-400" : data.change < 0 ? "text-rose-500" : "text-emerald-500"}`}>{data?.change == null ? "24h —" : `${data.change > 0 ? "+" : ""}${data.change.toFixed(2)}%`}</p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Link href={href} className="kubo-primary-cta inline-flex h-9 items-center rounded-lg px-4 text-xs font-bold">Trade</Link>
                    <button type="button" className={action} onClick={() => void navigator.clipboard.writeText(launch.token).then(() => setCopied(launch.token))}>{copied === launch.token ? "Copied" : "Copy address"}</button>
                    <a className={action} target="_blank" rel="noreferrer" href={`https://t.me/share/url?url=${encodeURIComponent(`https://kubofun.app${href}`)}&text=${encodeURIComponent(`Check out $${launch.symbol} on KUBOFUN`)}`}>Share on Telegram</a>
                  </div>
                  <details className="mt-4 border-t border-white/10 pt-3">
                    <summary className="cursor-pointer text-sm font-semibold">Manage fees</summary>
                    <div className="mt-4"><CreatorFeeSettings creator={launch.creator} positionId={launch.positionId} launchTokenAddress={launch.token} quoteSymbol={launch.quoteSymbol} /></div>
                  </details>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-slate-400">More details</summary>
                    <p className="mt-2 text-xs text-slate-400">Supply {formatSupply(launch.tokenSupply)} · In pool {formatSupply(launch.tokenAmountInPool)} · Launch fee {launch.launchFeeStrk} STRK · {launch.quoteSymbol} pair · Ekubo position #{launch.positionId}</p>
                  </details>
                </TiltCard>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
