"use client";

import { useCallback, useEffect, useState } from "react";

type Trade = {
  type: "buy" | "sell";
  trader: string;
  strkAmount: string;
  tokenAmount: string;
  fee: string;
  feeCurrency: "STRK" | "TOKEN";
  transactionHash: string;
  blockNumber: number;
  blockTimestamp?: number | null;
  strkUsdValue?: number | null;
};

type Tab = "Trades" | "Holders" | "Your trades" | "Top traders";

function formatAmount(value: string, decimals: number): string {
  try {
    const amount = BigInt(value);
    const divisor = 10n ** BigInt(decimals);
    const whole = amount / divisor;
    const fraction = (amount % divisor)
      .toString()
      .padStart(decimals, "0")
      .slice(0, 6)
      .replace(/0+$/, "");

    return fraction ? `${whole}.${fraction}` : whole.toString();
  } catch {
    return "—";
  }
}

function shortAddress(address: string): string {
  return `${address.slice(0, 8)}...${address.slice(-6)}`;
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 8)}...${hash.slice(-4)}`;
}

function formatTradeTime(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "—";
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} mins ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hrs ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;
  return new Date(timestamp * 1000).toLocaleDateString();
}

function formatUsd(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(value);
}

export default function LaunchTradeHistory({
  saleAddress,
  tokenSymbol,
  tokenDecimals,
  launchBlock,
}: {
  saleAddress: string | null;
  tokenSymbol: string;
  tokenDecimals: number;
  launchBlock?: number | null;
}) {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isStale, setIsStale] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("Trades");

  const refreshTrades = useCallback(async () => {
    if (!saleAddress) {
      setLoading(false);
      return;
    }

    try {
      const startBlockParam = launchBlock == null ? "" : "&startBlock=" + encodeURIComponent(String(launchBlock));
      const response = await fetch(
        `/api/trades?sale=${encodeURIComponent(saleAddress)}${startBlockParam}`,
        { cache: "no-store" }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Could not load trades.");
      }

      setTrades(result.trades ?? []);
      setIsStale(Boolean(result.stale));
      setError("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load on-chain trades."
      );
    } finally {
      setLoading(false);
    }
  }, [saleAddress, launchBlock]);

  useEffect(() => {
    void refreshTrades();

    const interval = window.setInterval(() => {
      void refreshTrades();
    }, 15000);

    return () => window.clearInterval(interval);
  }, [refreshTrades]);

  const tabs: Tab[] = ["Trades", "Holders", "Your trades", "Top traders"];

  return (
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#17263A] text-[#F4F0E6] shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#17263A] px-4 pt-4">
        <div className="flex flex-wrap items-center gap-5">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`relative pb-3 text-sm font-semibold transition-colors ${
                activeTab === tab
                  ? "text-gray-950"
                  : "text-slate-400 hover:text-[#F4F0E6]"
              }`}
            >
              {tab}
              {activeTab === tab && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-gray-900" />
              )}
            </button>
          ))}
        </div>

        <div className="mb-3 flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
            Live
          </span>
        </div>
      </div>

      {activeTab === "Trades" ? (
        <>
          <div className="flex items-center justify-between gap-3 bg-[#17263A] px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-[#F4F0E6]">Recent trades</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Confirmed bonding-curve activity on Starknet
              </p>
              {isStale && (
                <p className="mt-1 text-xs text-amber-700">
                  Showing the last cached results; live indexing is temporarily unavailable.
                </p>
              )}
            </div>

            <button
              onClick={() => {
                setLoading(true);
                void refreshTrades();
              }}
              disabled={loading}
              className="rounded-lg border border-white/15 bg-[#17263A] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#22344A] disabled:opacity-50"
            >
              {loading ? "Loading..." : "Refresh"}
            </button>
          </div>

          {error && trades.length === 0 ? (
            <div className="bg-[#17263A] px-4 pb-5 text-sm text-red-600">
              {error}
            </div>
          ) : loading && trades.length === 0 ? (
            <div className="bg-[#17263A] px-4 py-10 text-center text-sm text-slate-400">
              Loading confirmed trades...
            </div>
          ) : trades.length === 0 ? (
            <div className="bg-[#17263A] px-4 py-10 text-center text-sm text-slate-400">
              No confirmed trades yet.
            </div>
          ) : (
            <div className="overflow-x-auto bg-[#17263A]">
              <table className="w-full min-w-[1040px] text-left">
                <thead>
                  <tr className="border-y border-white/10 bg-[#1B2B40] text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Trader</th>
                    <th className="px-4 py-3 text-right">STRK</th>
                    <th className="px-4 py-3 text-right">USD est.</th>
                    <th className="px-4 py-3 text-right">{tokenSymbol}</th>
                    <th className="px-4 py-3 text-right">Fee</th>
                    <th className="px-4 py-3 text-right">Block</th>
                    <th className="px-4 py-3 text-right">Tx</th>
                  </tr>
                </thead>

                <tbody>
                  {trades.map((trade, index) => (
                    <tr
                      key={`${trade.transactionHash}-${index}`}
                      className="border-b border-white/10 text-xs transition hover:bg-[#1B2B40]"
                    >
                      <td className="whitespace-nowrap px-4 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 font-semibold ${
                            trade.type === "buy"
                              ? "text-emerald-700"
                              : "text-red-600"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              trade.type === "buy"
                                ? "bg-emerald-500"
                                : "bg-red-500"
                            }`}
                          />
                          {trade.type === "buy" ? "Buy" : "Sell"}
                        </span>
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-slate-300" title={trade.blockTimestamp ? new Date(trade.blockTimestamp * 1000).toLocaleString() : "Block timestamp unavailable"}>
                        {formatTradeTime(trade.blockTimestamp)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 font-mono text-slate-200">
                        {shortAddress(trade.trader)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-medium text-[#F4F0E6]">
                        {formatAmount(trade.strkAmount, 18)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-medium text-slate-200" title="Estimated using the current STRK/USD quote">
                        {formatUsd(trade.strkUsdValue)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-medium text-[#F4F0E6]">
                        {formatAmount(trade.tokenAmount, tokenDecimals)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-medium text-slate-200">
                        {formatAmount(trade.fee, trade.feeCurrency === "STRK" ? 18 : tokenDecimals)}{" "}
                        {trade.feeCurrency === "STRK" ? "STRK" : tokenSymbol}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right font-mono text-slate-300">
                        {trade.blockNumber.toLocaleString()}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-right">
                        <a
                          href={`https://voyager.online/tx/${trade.transactionHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={trade.transactionHash}
                          className="font-mono text-slate-200 transition hover:text-black hover:underline"
                        >
                          {shortHash(trade.transactionHash)} ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {error && trades.length > 0 && (
            <p className="bg-[#17263A] px-4 py-2 text-xs text-amber-700">
              Refresh warning: {error}
            </p>
          )}

          <div className="border-t border-white/10 bg-[#1B2B40] px-4 py-3">
            <p className="text-[10px] leading-5 text-slate-400">
              Trade amounts and block numbers come from confirmed on-chain
              events. Time is the block's timestamp. USD is an estimate using
              the current STRK/USD quote, not the historical trade-time price.
            </p>
          </div>
        </>
      ) : (
        <div className="bg-[#17263A] px-5 py-12 text-center">
          <p className="text-sm font-semibold text-[#F4F0E6]">{activeTab}</p>
          <p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-slate-400">
            This data is not indexed yet. Nothing will be displayed here until
            it can be retrieved and verified from Starknet.
          </p>
        </div>
      )}
    </section>
  );
}
