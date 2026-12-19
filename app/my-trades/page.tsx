"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWallet } from "../components/WalletProvider";

type Launch = { token: string; sale: string; name: string; symbol: string; decimals: number };
type Trade = {
  type: "buy" | "sell"; trader: string; strkAmount?: string; grossStrkAmount?: string;
  fee: string; feeCurrency: "STRK" | "TOKEN"; tokenAmount?: string;
  transactionHash: string; blockNumber: number; blockTimestamp?: number | null;
  strkUsdValue?: number | null; launch: Launch;
};

function shortAddress(value: string) { return value ? value.slice(0, 8) + "…" + value.slice(-5) : "Unknown"; }
function formatUsd(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 0.01 ? 6 : 2 }).format(value);
}
function formatToken(raw: string | undefined, decimals: number) {
  if (!raw) return "—";
  try { return new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(Number(BigInt(raw)) / Math.pow(10, decimals)); }
  catch { return "—"; }
}
function relativeTime(timestamp?: number | null) {
  if (!timestamp || !Number.isFinite(timestamp)) return "Time unavailable";
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp);
  if (seconds < 60) return seconds + "s ago";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m ago";
  if (seconds < 86400) return Math.floor(seconds / 3600) + "h ago";
  return Math.floor(seconds / 86400) + "d ago";
}

export default function MyTradesPage() {
  const { account } = useWallet();
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [filter, setFilter] = useState<"all" | "buy" | "sell">("all");

  const loadTrades = useCallback(async () => {
    if (!account?.address) { setTrades([]); return; }
    setLoading(true); setError("");
    try {
      const launchResponse = await fetch("/api/launches", { cache: "no-store" });
      const launchData = await launchResponse.json();
      if (!launchResponse.ok || !launchData?.success || !Array.isArray(launchData.launches)) {
        throw new Error(launchData?.error || "Could not load StarkLaunch launches.");
      }
      const launches = launchData.launches as Launch[];
      const collected: Trade[] = [];
      for (let start = 0; start < launches.length; start += 5) {
        const batch = launches.slice(start, start + 5);
        const results = await Promise.all(batch.map(async (launch) => {
          try {
            const response = await fetch("/api/trades?sale=" + encodeURIComponent(launch.sale), { cache: "no-store" });
            const data = await response.json();
            if (!response.ok || !data?.success || !Array.isArray(data.trades)) return [];
            return (data.trades as Omit<Trade, "launch">[])
              .filter((trade) => String(trade.trader).toLowerCase() === account.address.toLowerCase())
              .map((trade) => ({ ...trade, launch }));
          } catch { return []; }
        }));
        for (const result of results) collected.push(...result);
      }
      collected.sort((a, b) => (b.blockTimestamp ?? b.blockNumber) - (a.blockTimestamp ?? a.blockNumber));
      setTrades(collected); setUpdatedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your trade history.");
    } finally { setLoading(false); }
  }, [account?.address]);

  useEffect(() => {
    void loadTrades();
    const timer = window.setInterval(() => void loadTrades(), 60000);
    return () => window.clearInterval(timer);
  }, [loadTrades]);

  const visibleTrades = useMemo(() => trades.filter((trade) => filter === "all" || trade.type === filter), [trades, filter]);
  const buyCount = trades.filter((trade) => trade.type === "buy").length;
  const sellCount = trades.length - buyCount;

  return (
    <main className="min-h-screen bg-[#F7F7F8] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">StarkLaunch · Wallet activity</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">My Trades</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-400">Confirmed buys and sells made by your connected Starknet wallet across StarkLaunch launches.</p>
          </div>
          <div className="flex items-center gap-3">
            {updatedAt && <span className="text-xs text-slate-400">Updated {updatedAt.toLocaleTimeString()}</span>}
            <button onClick={() => void loadTrades()} disabled={loading || !account?.address} className="rounded-xl border border-white/15 bg-[#17263A] px-4 py-2.5 text-sm font-semibold text-[#F4F0E6] hover:bg-[#1B2B40] disabled:opacity-50">{loading ? "Refreshing…" : "Refresh"}</button>
          </div>
        </div>

        {!account?.address ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] px-6 py-16 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F3F4F6] text-2xl">◈</div>
            <h2 className="mt-4 text-xl font-semibold">Connect your wallet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">Connect the Starknet wallet you used to trade. Your history is matched against its on-chain address.</p>
          </section>
        ) : (
          <>
            <section className="mt-8 grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5"><p className="text-sm text-slate-400">Confirmed trades</p><p className="mt-3 text-3xl font-bold">{trades.length}</p><p className="mt-2 text-xs text-slate-400">Across indexed StarkLaunch launches</p></div>
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5"><p className="text-sm text-slate-400">Buys</p><p className="mt-3 text-3xl font-bold">{buyCount}</p><p className="mt-2 text-xs text-slate-400">Confirmed on-chain buy events</p></div>
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5"><p className="text-sm text-slate-400">Sells</p><p className="mt-3 text-3xl font-bold">{sellCount}</p><p className="mt-2 text-xs text-slate-400">Confirmed on-chain sell events</p></div>
            </section>
            {error && <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
            <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-5">
                <div><h2 className="text-lg font-bold">Trade history</h2><p className="mt-1 text-xs text-slate-400">Only confirmed on-chain events are shown.</p></div>
                <div className="flex rounded-xl border border-white/10 p-1">
                  {(["all", "buy", "sell"] as const).map((item) => <button key={item} onClick={() => setFilter(item)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${filter === item ? "bg-[#D8B66C] text-[#101A2A]" : "text-slate-300 hover:bg-white/10"}`}>{item}</button>)}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="bg-[#FAFAFA] text-xs text-slate-400"><tr><th className="px-5 py-3 font-medium">Token</th><th className="px-5 py-3 font-medium">Side</th><th className="px-5 py-3 font-medium">Token amount</th><th className="px-5 py-3 font-medium">STRK value</th><th className="px-5 py-3 font-medium">USD estimate</th><th className="px-5 py-3 font-medium">Time</th><th className="px-5 py-3 text-right font-medium">Transaction</th></tr></thead>
                  <tbody className="divide-y divide-[#F0F0F1]">
                    {visibleTrades.map((trade) => <tr key={trade.transactionHash} className="hover:bg-[#FAFAFA]">
                      <td className="px-5 py-3"><a href={"/token/" + encodeURIComponent(trade.launch.token)} className="font-semibold hover:underline">{trade.launch.name}<span className="ml-1 text-xs font-normal text-slate-400">${trade.launch.symbol}</span></a></td>
                      <td className="px-5 py-3"><span className={`rounded-md px-2 py-1 text-xs font-semibold ${trade.type === "buy" ? "bg-[#F0FDF4] text-[#166534]" : "bg-[#FEF2F2] text-[#991B1B]"}`}>{trade.type.toUpperCase()}</span></td>
                      <td className="px-5 py-3 tabular-nums">{formatToken(trade.tokenAmount, trade.launch.decimals || 18)} {trade.launch.symbol}</td>
                      <td className="px-5 py-3 tabular-nums">{formatToken(trade.strkAmount || trade.grossStrkAmount, 18)} STRK</td>
                      <td className="px-5 py-3 tabular-nums">{formatUsd(trade.strkUsdValue)}</td>
                      <td className="px-5 py-3 text-xs text-slate-400">#{trade.blockNumber.toLocaleString()} · {relativeTime(trade.blockTimestamp)}</td>
                      <td className="px-5 py-3 text-right"><a href={"https://voyager.online/tx/" + trade.transactionHash} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline underline-offset-2">View tx ↗</a></td>
                    </tr>)}
                    {!visibleTrades.length && <tr><td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-400">{loading ? "Loading confirmed trades…" : filter !== "all" ? "No trades match this filter." : "No StarkLaunch trades found for this wallet yet."}</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
            <p className="mt-5 text-xs leading-5 text-slate-400">USD values are estimates using the latest available STRK/USD price, not historical execution-time prices. This page currently indexes trades on StarkLaunch bonding-curve launches; external Ekubo swaps will be added when their transaction history is indexed.</p>
          </>
        )}
      </div>
    </main>
  );
}
