"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/app/components/WalletProvider";

type Launch = {
  token: string;
  name: string;
  symbol: string;
  quoteSymbol?: "STRK" | "USDC";
};

type ApiTrade = {
  side: "BUY" | "SELL";
  tokenAmount: string;
  quoteAmount: string;
  timestamp: number;
  transactionHash: string;
  trader: string | null;
};

type TradeRow = ApiTrade & {
  launch: Launch;
  quoteSymbol: "STRK" | "USDC";
};

function normalizeAddress(value: string | null | undefined) {
  if (!value) return "";
  try {
    return `0x${BigInt(value).toString(16)}`.toLowerCase();
  } catch {
    return "";
  }
}

function formatAmount(value: string, maximumFractionDigits = 4) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits,
    minimumFractionDigits: 0,
  }).format(amount);
}

function formatTime(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "Time unavailable";
  return new Date(timestamp * 1000).toLocaleString();
}

export default function MyTradesPage() {
  const { account } = useWallet();
  const walletAddress = account?.address ?? "";
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [partialFailure, setPartialFailure] = useState(false);

  useEffect(() => {
    let active = true;

    async function load() {
      setTrades([]);
      setError("");
      setPartialFailure(false);

      if (!walletAddress) {
        if (active) setLoading(false);
        return;
      }

      setLoading(true);

      try {
        const launchesResponse = await fetch("/api/launches", {
          cache: "no-store",
          signal: AbortSignal.timeout(20_000),
        });
        const launchesData = await launchesResponse.json();

        if (
          !launchesResponse.ok ||
          !launchesData?.success ||
          !Array.isArray(launchesData.launches)
        ) {
          throw new Error(
            launchesData?.error || "KUBOFUN launch data is temporarily unavailable.",
          );
        }

        const wallet = normalizeAddress(walletAddress);
        const matchedTrades: TradeRow[] = [];
        let failedFeeds = 0;

        // Read token feeds one at a time to avoid creating another RPC burst.
        for (const launch of launchesData.launches as Launch[]) {
          if (!active) return;

          try {
            const quoteSymbol = launch.quoteSymbol || "STRK";
            const query = new URLSearchParams({
              token: launch.token,
              quoteAsset: quoteSymbol,
            });
            const response = await fetch(`/api/trades?${query.toString()}`, {
              cache: "no-store",
              signal: AbortSignal.timeout(20_000),
            });
            const data = await response.json();

            if (!response.ok || !data?.success || !Array.isArray(data.trades)) {
              failedFeeds += 1;
              continue;
            }

            for (const trade of data.trades as ApiTrade[]) {
              if (normalizeAddress(trade.trader) !== wallet) continue;
              matchedTrades.push({
                ...trade,
                launch,
                quoteSymbol,
              });
            }
          } catch {
            failedFeeds += 1;
          }
        }

        matchedTrades.sort((left, right) => right.timestamp - left.timestamp);

        if (active) {
          setTrades(matchedTrades);
          setPartialFailure(failedFeeds > 0);
        }
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load this wallet's KUBOFUN trade history.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [walletAddress]);

  const summary = useMemo(() => ({
    total: trades.length,
    buys: trades.filter((trade) => trade.side === "BUY").length,
    sells: trades.filter((trade) => trade.side === "SELL").length,
  }), [trades]);

  return (
    <main className="kubofun-trade-page min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="border-b border-white/10 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
            <span className="font-black text-current">KUBO</span>
            <span className="font-black text-[#B58A3B]">FUN</span>
            <span className="mx-2">·</span>
            Wallet activity
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">My Trades</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            Confirmed buys and sells from KUBOFUN factory Ekubo pools, matched to your connected wallet.
          </p>
        </header>

        {!walletAddress ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8 text-center">
            <h2 className="text-lg font-semibold">Connect your Starknet wallet</h2>
            <p className="mt-2 text-sm text-slate-400">
              Connect the wallet you used to trade KUBOFUN launches to view its recent activity.
            </p>
          </section>
        ) : loading ? (
          <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8">
            <p className="text-sm text-slate-400">Loading confirmed KUBOFUN swaps…</p>
          </section>
        ) : error ? (
          <p className="mt-8 rounded-xl border border-red-400/20 bg-red-400/5 p-4 text-sm text-red-200">
            {error}
          </p>
        ) : (
          <>
            <section className="mt-8 grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <p className="text-sm text-slate-400">Matched trades</p>
                <p className="mt-2 text-2xl font-bold">{summary.total}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <p className="text-sm text-slate-400">Buys</p>
                <p className="mt-2 text-2xl font-bold text-emerald-300">{summary.buys}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <p className="text-sm text-slate-400">Sells</p>
                <p className="mt-2 text-2xl font-bold text-rose-300">{summary.sells}</p>
              </div>
            </section>

            {partialFailure && (
              <p className="mt-5 rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-sm text-amber-100">
                Some token feeds were temporarily unavailable. The trades below are from feeds that loaded successfully.
              </p>
            )}

            <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
                <h2 className="font-semibold">Recent on-chain activity</h2>
                <span className="text-xs text-slate-500">
                  Latest 30 indexed swaps per launch token
                </span>
              </div>

              {trades.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="font-medium">No recent KUBOFUN trades found for this wallet.</p>
                  <p className="mt-2 text-sm text-slate-400">
                    Trades appear here after they are indexed from the factory&apos;s Ekubo pools.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-sm">
                    <thead className="bg-white/[0.03] text-xs uppercase tracking-wide text-slate-400">
                      <tr>
                        <th className="px-5 py-3 font-medium">Time</th>
                        <th className="px-5 py-3 font-medium">Token</th>
                        <th className="px-5 py-3 font-medium">Type</th>
                        <th className="px-5 py-3 text-right font-medium">Token amount</th>
                        <th className="px-5 py-3 text-right font-medium">Quote amount</th>
                        <th className="px-5 py-3 text-right font-medium">Transaction</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {trades.map((trade) => (
                        <tr key={`${trade.launch.token}:${trade.transactionHash}`}>
                          <td className="whitespace-nowrap px-5 py-4 text-slate-400">
                            {formatTime(trade.timestamp)}
                          </td>
                          <td className="px-5 py-4">
                            <Link
                              href={`/token/${trade.launch.token}`}
                              className="font-semibold hover:text-[#D5B36A]"
                            >
                              {trade.launch.name}
                            </Link>
                            <p className="mt-1 text-xs text-slate-500">
                              ${trade.launch.symbol}
                            </p>
                          </td>
                          <td className="px-5 py-4">
                            <span className={trade.side === "BUY"
                              ? "rounded-full bg-emerald-400/10 px-2.5 py-1 text-xs font-semibold text-emerald-300"
                              : "rounded-full bg-rose-400/10 px-2.5 py-1 text-xs font-semibold text-rose-300"
                            }>
                              {trade.side}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-right tabular-nums">
                            {formatAmount(trade.tokenAmount, 6)}
                          </td>
                          <td className="px-5 py-4 text-right tabular-nums">
                            {formatAmount(trade.quoteAmount, 6)} {trade.quoteSymbol}
                          </td>
                          <td className="px-5 py-4 text-right">
                            <a
                              href={`https://voyager.online/tx/${trade.transactionHash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-[#D5B36A] hover:underline"
                            >
                              View transaction
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <p className="mt-4 text-xs leading-5 text-slate-500">
              This view shows the latest 30 indexed swaps for each launch token. It is a recent-activity view, not yet a complete lifetime trade archive.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
