"use client";

import { useEffect, useState } from "react";

type KuboTrade = {
  side: "BUY" | "SELL";
  tokenAmount: string;
  quoteAmount: string;
  timestamp: number;
  transactionHash: string;
  trader: string | null;
};

type TradeResponse = {
  success?: boolean;
  count?: number;
  trades?: KuboTrade[];
  error?: string;
};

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
}: {
  tokenAddress: string;
  tokenSymbol: string;
  quoteAsset: "STRK" | "USDC";
}) {
  const [trades, setTrades] = useState<KuboTrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let firstLoad = true;

    async function loadTrades() {
      try {
        if (firstLoad) setLoading(true);
        const query = new URLSearchParams({
          token: tokenAddress,
          quoteAsset,
        });
        const response = await fetch(`/api/trades?${query.toString()}`, { cache: "no-store" });
        const result = await response.json() as TradeResponse;
        if (!response.ok || !result.success) {
          throw new Error(result.error || "Could not load Ekubo trade history.");
        }
        if (!active) return;
        setTrades(Array.isArray(result.trades) ? result.trades : []);
        setError("");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load Ekubo trade history.");
      } finally {
        if (active && firstLoad) {
          setLoading(false);
          firstLoad = false;
        }
      }
    }

    void loadTrades();
    const timer = window.setInterval(() => void loadTrades(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [tokenAddress, quoteAsset]);

  return (
    <section className="rounded-xl border border-white/10 bg-[#17263A] p-4 text-[#F4F0E6] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Recent Ekubo trades · {tokenSymbol}/{quoteAsset}</h2>
          <p className="mt-1 text-xs text-slate-400">Pool-specific confirmed swaps · last 24 hours · latest 30 trades</p>
        </div>
        <span className="text-xs text-slate-400">{trades.length} trades</span>
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm text-slate-400">Loading confirmed swaps…</p>
      ) : error ? (
        <div className="py-8 text-center">
          <p className="text-sm font-medium text-[#F4F0E6]">Trade history unavailable</p>
          <p className="mx-auto mt-2 max-w-xl break-words text-xs text-slate-400">{error}</p>
        </div>
      ) : trades.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">No confirmed swaps have been indexed for this pool yet.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-white/10 text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">Type / Time</th>
                <th className="px-3 py-3 text-right font-medium">{tokenSymbol}</th>
                <th className="px-3 py-3 text-right font-medium">{quoteAsset}</th>
                <th className="px-3 py-3 font-medium">Trader</th>
                <th className="px-3 py-3 text-right font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {trades.map((trade, index) => (
                <tr key={`${trade.transactionHash}-${index}`} className="border-b border-white/5 last:border-0">
                  <td className="px-3 py-3">
                    <span className={trade.side === "BUY" ? "font-semibold text-[#D8B66C]" : "font-semibold text-rose-400"}>
                      {trade.side}
                    </span>
                    <span className="mt-1 block whitespace-nowrap text-[11px] text-slate-400">{formatTime(trade.timestamp)}</span>
                  </td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums">{formatAmount(trade.tokenAmount)}</td>
                  <td className="px-3 py-3 text-right font-medium tabular-nums">{formatAmount(trade.quoteAmount)}</td>
                  <td className="px-3 py-3 font-mono text-slate-300">{shortAddress(trade.trader)}</td>
                  <td className="px-3 py-3 text-right">
                    <a
                      href={`https://voyager.online/tx/${encodeURIComponent(trade.transactionHash)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-[#D8B66C] hover:underline"
                    >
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
