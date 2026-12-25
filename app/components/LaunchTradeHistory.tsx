"use client";

import { useEffect, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { useWallet } from "./WalletProvider";

type KuboTrade = {
  side: "BUY" | "SELL";
  tokenAmount: string;
  quoteAmount: string;
  tokenAmountRaw: string;
  quoteAmountRaw: string;
  timestamp: number;
  transactionHash: string;
  trader: string | null;
  poolFeeBps: number;
};

type TradeResponse = {
  success?: boolean;
  count?: number;
  trades?: KuboTrade[];
  error?: string;
};

type TradeView = "trades" | "wallet" | "top-traders";

function shortAddress(value: string | null) {
  if (!value) return "Unavailable";
  return `${value.slice(0, 7)}…${value.slice(-5)}`;
}

function formatAmount(value: string) {
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(number);
}

function formatTime(timestamp: number) {
  if (!timestamp) return "Time unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(timestamp * 1000));
}

export default function LaunchTradeHistory({
  tokenAddress,
  tokenSymbol,
  quoteAsset,
  positionId,
  view = "trades",
}: {
  tokenAddress: string;
  tokenSymbol: string;
  quoteAsset: "STRK" | "USDC";
  positionId?: string | null;
  view?: TradeView;
}) {
  const { account } = useWallet();
  const [trades, setTrades] = useState<KuboTrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let firstLoad = true;

    async function loadTrades() {
      try {
        if (firstLoad) setLoading(true);
        const query = new URLSearchParams({ token: tokenAddress, quoteAsset, positionId: String(positionId ?? "") });
        const response = await fetch(`/api/trades?${query.toString()}`, { cache: "no-store" });
        const result = await response.json() as TradeResponse;
        if (!response.ok || !result.success) {
          throw new Error(result.error || "Could not load Ekubo trade history.");
        }
        if (!active) return;
        setTrades(Array.isArray(result.trades) ? result.trades : []);
        setError("");
      } catch (cause) {
        if (active) setError(friendlyMessage(cause, "Could not load Ekubo trade history."));
      } finally {
        if (active && firstLoad) {
          setLoading(false);
          firstLoad = false;
        }
      }
    }

    void loadTrades();
    const timer = window.setInterval(() => void loadTrades(), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [tokenAddress, quoteAsset, positionId]);

  const walletTrades = account?.address
    ? trades.filter((trade) => trade.trader?.toLowerCase() === account.address.toLowerCase())
    : [];
  const rankedTraders = (() => {
    const totals = new Map<string, { buys: number; sells: number; volume: bigint; lastTrade: number }>();
    for (const trade of trades) {
      if (!trade.trader) continue;
      const key = trade.trader.toLowerCase();
      const current = totals.get(key) ?? { buys: 0, sells: 0, volume: 0n, lastTrade: 0 };
      if (trade.side === "BUY") current.buys += 1;
      else current.sells += 1;
      current.volume += BigInt(trade.quoteAmountRaw);
      current.lastTrade = Math.max(current.lastTrade, trade.timestamp);
      totals.set(key, current);
    }
    return [...totals.entries()]
      .map(([trader, stats]) => ({ trader, ...stats }))
      .sort((left, right) => left.volume === right.volume ? right.lastTrade - left.lastTrade : left.volume > right.volume ? -1 : 1)
      .slice(0, 10);
  })();

  const title = view === "wallet" ? "Your trades" : view === "top-traders" ? "Top traders" : `Recent Ekubo trades · ${tokenSymbol}/${quoteAsset}`;
  const visibleTrades = view === "wallet" ? walletTrades : trades;

  return (
    <section className="rounded-xl border border-white/10 bg-[#17263A] p-4 text-[#F4F0E6] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-xs text-slate-400">Pool-specific swaps · recent 24h · latest 30 events; trader attribution uses the Starknet transaction sender</p>
        </div>
        <span className="text-xs text-slate-400">{view === "top-traders" ? rankedTraders.length : visibleTrades.length} {view === "top-traders" ? "traders" : "trades"}</span>
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm text-slate-400">Loading confirmed swaps…</p>
      ) : error ? (
        <div className="py-8 text-center">
          <p className="text-sm font-medium text-[#F4F0E6]">Trade history unavailable</p>
          <p className="mx-auto mt-2 max-w-xl break-words text-xs text-slate-400">{error}</p>
        </div>
      ) : view === "wallet" && !account?.address ? (
        <p className="py-10 text-center text-sm text-slate-400">Connect your Starknet wallet to view your trades.</p>
      ) : view === "top-traders" ? (
        rankedTraders.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">Trader rankings appear after confirmed swaps are indexed and transaction senders are resolved.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[580px] text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400">
                <tr><th className="px-3 py-3 font-medium"># / Trader</th><th className="px-3 py-3 text-right font-medium">Buys</th><th className="px-3 py-3 text-right font-medium">Sells</th><th className="px-3 py-3 text-right font-medium">Volume ({quoteAsset})</th><th className="px-3 py-3 text-right font-medium">Last trade</th></tr>
              </thead>
              <tbody>
                {rankedTraders.map((trader, index) => (
                  <tr key={trader.trader} className="border-b border-white/5 last:border-0">
                    <td className="px-3 py-3"><span className="mr-2 text-slate-500">{index + 1}.</span><span className="font-mono">{shortAddress(trader.trader)}</span></td>
                    <td className="px-3 py-3 text-right text-[#D8B66C]">{trader.buys}</td>
                    <td className="px-3 py-3 text-right text-rose-400">{trader.sells}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">{formatAmount(formatUnits(trader.volume, quoteAsset === "STRK" ? 18 : 6))}</td>
                    <td className="px-3 py-3 text-right text-slate-400">{formatTime(trader.lastTrade)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : visibleTrades.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">{view === "wallet" ? "No swaps from this wallet were found among recent events with a resolved sender address." : "No confirmed swaps have been indexed for this pool yet."}</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-white/10 text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">Type / Time</th>
                <th className="px-3 py-3 text-right font-medium">{tokenSymbol}</th>
                <th className="px-3 py-3 text-right font-medium">{quoteAsset}</th>
                <th className="px-3 py-3 text-right font-medium">Pool fee</th>
                <th className="px-3 py-3 font-medium">Trader</th>
                <th className="px-3 py-3 text-right font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {visibleTrades.map((trade, index) => (
                <tr key={`${trade.transactionHash}-${index}`} className="border-b border-white/5 last:border-0">
                  <td className="px-3 py-3">
                    <span className={trade.side === "BUY" ? "font-semibold text-[#D8B66C]" : "font-semibold text-rose-400"}>{trade.side}</span>
                    <span className="mt-1 block whitespace-nowrap text-[11px] text-slate-400">{formatTime(trade.timestamp)}</span>
                  </td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums">{formatAmount(trade.tokenAmount)}</td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums">{formatAmount(trade.quoteAmount)}</td>
                  <td className="px-3 py-3 text-right text-slate-400">{(trade.poolFeeBps / 100).toFixed(2)}%</td>
                  <td className="px-3 py-3 font-mono text-slate-300">{shortAddress(trade.trader)}</td>
                  <td className="px-3 py-3 text-right">
                    <a href={`https://voyager.online/tx/${encodeURIComponent(trade.transactionHash)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-[#D8B66C] hover:underline">
                      {shortAddress(trade.transactionHash)}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function formatUnits(raw: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const fraction = (raw % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""}`;
}
