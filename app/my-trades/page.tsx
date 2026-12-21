"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/app/components/WalletProvider";
import { calculatePnl } from "@/lib/kubo/pnl";

type Launch = {
  token: string;
  name: string;
  symbol: string;
  quoteSymbol?: "STRK" | "USDC";
};

type Activity = {
  id?: number | string;
  token: string;
  symbol: string;
  name: string;
  side: "BUY" | "SELL";
  tokenAmount: string;
  quoteAmount: string;
  quoteSymbol: string;
  usdValue: number | null;
  timestamp: number;
  transactionHash: string;
  eventIndex: number;
  blockNumber: number | null;
  trader: string | null;
  executor: string;
  currentPriceUsd: number | null;
};

type Coverage = {
  returnedTrades: number;
  totalMatchingRows: number | null;
  pagesFetched: number;
  reachedEnd: boolean;
  responseLimitReached: boolean;
  missingTraderAttribution: number;
  missingHistoricalPrices: number;
  indexerLastScannedBlock: number | null;
  indexerError: string | null;
  historyComplete: boolean;
};

type Range = "1D" | "7D" | "30D" | "90D" | "ALL";
type Filter = "ALL" | "BUY" | "SELL";

function normalizeAddress(value: string) {
  try {
    return `0x${BigInt(value).toString(16)}`;
  } catch {
    return value.toLowerCase();
  }
}

function money(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
  }).format(value);
}

function compactMoney(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function numberFormat(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(value);
}

function shortAddress(value: string) {
  return value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "Unknown";
}

function formatDate(timestamp: number) {
  if (!timestamp) return "Time unavailable";

  return new Date(timestamp * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0 py-2">
      <p className="text-[11px] font-medium uppercase tracking-[0.15em] text-slate-500">
        {label}
      </p>
      <p className="mt-2 break-words text-2xl font-semibold tracking-tight text-[#F4F0E6] sm:text-3xl tabular-nums">
        {value}
      </p>
      {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
    </div>
  );
}

function PerformanceChart({
  trades,
  range,
  onRangeChange,
}: {
  trades: Activity[];
  range: Range;
  onRangeChange: (range: Range) => void;
}) {
  const [now, setNow] = useState(0);

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setNow(Math.floor(Date.now() / 1000)),
      0,
    );
    return () => window.clearTimeout(timeout);
  }, []);

  const points = useMemo(() => {
    const days =
      range === "1D" ? 1 :
      range === "7D" ? 7 :
      range === "30D" ? 30 : 90;

    const start = range === "ALL" ? 0 : now - days * 86400;

    const filtered = trades.filter(
      (trade) =>
        trade.timestamp >= start &&
        trade.timestamp <= now &&
        trade.usdValue != null,
    );

    const earliest = filtered.length
      ? Math.min(...filtered.map((trade) => trade.timestamp))
      : now - days * 86400;

    const bucketSeconds =
      range === "1D"
        ? 3600
        : range === "7D" || range === "30D"
          ? 86400
          : range === "90D"
            ? 3 * 86400
            : Math.max(
                86400,
                Math.ceil((now - earliest) / (30 * 86400)) * 86400,
              );

    const bucketMap = new Map<number, number>();

    for (const trade of filtered) {
      const bucket =
        Math.floor(trade.timestamp / bucketSeconds) * bucketSeconds;

      bucketMap.set(
        bucket,
        (bucketMap.get(bucket) || 0) + (trade.usdValue ?? 0),
      );
    }

    const first = Math.floor(
      (range === "ALL" ? earliest : start) / bucketSeconds,
    ) * bucketSeconds;

    const bucketCount = Math.max(
      1,
      Math.floor((now - first) / bucketSeconds) + 1,
    );

    return Array.from({ length: bucketCount }, (_, index) => {
      const time = first + index * bucketSeconds;
      return { time, value: bucketMap.get(time) || 0 };
    });
  }, [trades, range, now]);

  const max = Math.max(...points.map((point) => point.value), 1);

  const chartPoints = points.map((point, index) => ({
    x: points.length <= 1 ? 0 : (index / (points.length - 1)) * 600,
    y: 112 - (point.value / max) * 92,
  }));

  const line = chartPoints
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");

  const area = `${line} L 600 125 L 0 125 Z`;
  const total = points.reduce((sum, point) => sum + point.value, 0);

  return (
    <section className="mt-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
            Trading volume
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">
            {compactMoney(total)}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Indexed wallet trading volume · USD · buy + sell
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-full bg-white/[0.045] p-1">
          {(["1D", "7D", "30D", "90D", "ALL"] as Range[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onRangeChange(item)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                range === item
                  ? "bg-white text-[#101A2A]"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6">
        {total > 0 ? (
          <svg
            viewBox="0 0 600 130"
            className="h-[190px] w-full overflow-visible"
            preserveAspectRatio="none"
            role="img"
            aria-label="Trading volume chart"
          >
            <defs>
              <linearGradient
                id="kubofun-volume-fill"
                x1="0"
                x2="0"
                y1="0"
                y2="1"
              >
                <stop offset="0%" stopColor="#38C98A" stopOpacity=".27" />
                <stop offset="100%" stopColor="#38C98A" stopOpacity="0" />
              </linearGradient>
            </defs>

            {[30, 70, 110].map((y) => (
              <line
                key={y}
                x1="0"
                x2="600"
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity=".09"
                strokeDasharray="3 7"
              />
            ))}

            <path d={area} fill="url(#kubofun-volume-fill)" />
            <path
              d={line}
              fill="none"
              stroke="#38C98A"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : (
          <div className="flex h-[190px] items-center justify-center text-sm text-slate-500">
            No USD-priced trade activity available for this period.
          </div>
        )}
      </div>
    </section>
  );
}

export default function MyTradesPage() {
  const { account } = useWallet();

  const [launches, setLaunches] = useState<Launch[]>([]);
  const [trades, setTrades] = useState<Activity[]>([]);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [range, setRange] = useState<Range>("30D");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setError("");
      setTrades([]);
      setCoverage(null);

      if (!account?.address) {
        setLaunches([]);
        setLoading(false);
        return;
      }

      try {
        const wallet = normalizeAddress(account.address);

        const [historyResponse, launchResponse] = await Promise.all([
          fetch(
            `/api/my-trades?wallet=${encodeURIComponent(wallet)}`,
            { cache: "no-store" },
          ),
          fetch("/api/launches", { cache: "no-store" }).catch(() => null),
        ]);

        const historyData = await historyResponse.json();

        if (!historyResponse.ok || !Array.isArray(historyData?.trades)) {
          throw new Error(
            historyData?.error || "Could not load your indexed wallet trades.",
          );
        }

        let indexedLaunches: Launch[] = [];

        if (launchResponse?.ok) {
          try {
            const launchData = await launchResponse.json();

            if (
              launchData?.success &&
              Array.isArray(launchData.launches)
            ) {
              indexedLaunches = launchData.launches as Launch[];
            }
          } catch {
            // Token metadata is also supplied by the wallet history API.
          }
        }

        const rows = historyData.trades as Array<Record<string, unknown>>;

        const walletTrades: Activity[] = rows.map((row) => ({
          id: row.id as number | string | undefined,
          token: String(row.token ?? ""),
          symbol: String(row.symbol ?? "UNKNOWN"),
          name: String(row.name ?? "Unknown token"),
          side: String(row.side ?? "BUY").toUpperCase() as "BUY" | "SELL",
          tokenAmount: String(row.tokenAmount ?? "0"),
          quoteAmount: String(row.quoteAmount ?? "0"),
          quoteSymbol: String(row.quoteSymbol ?? "STRK"),
          usdValue:
            typeof row.usdValue === "number" &&
            Number.isFinite(row.usdValue)
              ? row.usdValue
              : null,
          timestamp: Number(row.timestamp ?? 0),
          transactionHash: String(row.transactionHash ?? ""),
          eventIndex: Number(row.eventIndex ?? 0),
          blockNumber:
            row.blockNumber == null ? null : Number(row.blockNumber),
          trader: typeof row.trader === "string" ? row.trader : null,
          executor: String(row.executor ?? ""),
          currentPriceUsd:
            typeof row.currentPriceUsd === "number" &&
            Number.isFinite(row.currentPriceUsd)
              ? row.currentPriceUsd
              : null,
        }));

        walletTrades.sort((a, b) => b.timestamp - a.timestamp);

        if (!active) return;

        setLaunches(indexedLaunches);
        setTrades(walletTrades);
        setCoverage(historyData.coverage ?? null);
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load Kubofun wallet activity.",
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
  }, [account?.address]);

  const pnl = useMemo(
    () =>
      calculatePnl(
        trades.map((trade) => ({
          id: trade.id,
          token: trade.token,
          symbol: trade.symbol,
          side: trade.side,
          tokenAmount: Number(trade.tokenAmount),
          quoteAmount: Number(trade.quoteAmount),
          usdValue: trade.usdValue,
          timestamp: trade.timestamp,
          blockNumber: trade.blockNumber,
          eventIndex: trade.eventIndex,
        })),
      ),
    [trades],
  );

  const [now, setNow] = useState(0);

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setNow(Math.floor(Date.now() / 1000)),
      0,
    );
    return () => window.clearTimeout(timeout);
  }, []);

  const thirtyDaysAgo = now - 30 * 86400;

  const analytics = useMemo(() => {
    const recent = trades.filter(
      (trade) => trade.timestamp >= thirtyDaysAgo,
    );

    const walletVolume = recent.reduce(
      (sum, trade) => sum + (trade.usdValue ?? 0),
      0,
    );

    const pricedTrades = recent.filter((trade) => trade.usdValue != null);

    const largestBuy = trades
      .filter((trade) => trade.side === "BUY" && trade.usdValue != null)
      .reduce<Activity | null>(
        (largest, trade) =>
          !largest || (trade.usdValue ?? 0) > (largest.usdValue ?? 0)
            ? trade
            : largest,
        null,
      );

    return {
      totalTrades: trades.length,
      recentTrades: recent.length,
      walletVolume,
      averageSize:
        pricedTrades.length > 0
          ? walletVolume / pricedTrades.length
          : null,
      largestBuy,
      buys: trades.filter((trade) => trade.side === "BUY").length,
      sells: trades.filter((trade) => trade.side === "SELL").length,
      pricedTrades: pricedTrades.length,
    };
  }, [trades, thirtyDaysAgo]);

  const visibleTrades = useMemo(() => {
    return trades.filter((trade) => {
      if (filter !== "ALL" && trade.side !== filter) return false;

      if (search.trim()) {
        const term = search.toLowerCase();

        return (
          trade.symbol.toLowerCase().includes(term) ||
          trade.name.toLowerCase().includes(term) ||
          trade.transactionHash.toLowerCase().includes(term)
        );
      }

      return true;
    });
  }, [trades, filter, search]);

  const displayedTrades = showAll
    ? visibleTrades
    : visibleTrades.slice(0, 10);

  return (
    <main className="kubofun-trade-page min-h-screen bg-[#101A2A] px-4 pb-20 pt-8 text-[#F4F0E6] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-slate-500">
              KUBO<span className="text-[#B58A3B]">FUN</span>
              <span className="mx-2 text-slate-600">/</span>
              WALLET ANALYTICS
            </p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
              My Trades
            </h1>
            <p className="mt-2 max-w-xl text-sm text-slate-400">
              Your trading activity, profit and loss, and market footprint.
            </p>
          </div>

          <Link
            href="/markets"
            className="rounded-full bg-white/[0.07] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-white/[0.13]"
          >
            Explore markets <span aria-hidden="true">↗</span>
          </Link>
        </header>

        {!account?.address ? (
          <section className="mt-20 py-16 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white/[0.06] text-2xl">
              ◈
            </div>
            <h2 className="mt-6 text-xl font-semibold">
              Your trading story starts here
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-400">
              Connect your Starknet wallet to see your trading activity,
              performance and Kubofun history.
            </p>
          </section>
        ) : loading ? (
          <div className="mt-20 flex flex-col items-center py-12">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/10 border-t-emerald-400" />
            <p className="mt-5 text-sm text-slate-400">
              Gathering your trading activity…
            </p>
          </div>
        ) : error ? (
          <p className="mt-10 text-sm text-rose-300">{error}</p>
        ) : (
          <>
            <section className="relative mt-10 overflow-hidden rounded-[28px] border border-[#D6B66C]/20 bg-gradient-to-br from-[#263A53] via-[#17263A] to-[#101A2A] p-6 shadow-[0_22px_65px_rgba(0,0,0,0.22)] sm:p-8">
              <div className="pointer-events-none absolute -right-12 -top-16 h-56 w-56 rounded-full bg-[#D6B66C]/10 blur-3xl" />
              <div className="relative grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end">
                <div><p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#D6B66C]">YOUR KUBOFUN JOURNEY</p>
                  <h2 className="mt-3 max-w-2xl text-2xl font-bold tracking-tight text-white sm:text-3xl">Every trade tells a story.</h2>
                  <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">Your on-chain activity, market moves and trading milestones — all in one place.</p>
                  <div className="mt-6 flex flex-wrap gap-3"><Link href="/markets" className="rounded-xl bg-[#D6B66C] px-4 py-2.5 text-xs font-bold text-[#101A2A] transition hover:bg-[#E8CB88]">Discover markets ↗</Link><Link href="/swap" className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/[0.12]">Make a swap</Link></div>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:min-w-[260px]">
                  <div className="rounded-2xl border border-white/10 bg-black/10 p-4"><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">All-time trades</p><p className="mt-2 text-2xl font-bold tabular-nums text-white">{numberFormat(analytics.totalTrades)}</p><p className="mt-1 text-[10px] text-slate-500">{numberFormat(analytics.buys)} buys · {numberFormat(analytics.sells)} sells</p></div>
                  <div className="rounded-2xl border border-white/10 bg-black/10 p-4"><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">30D volume</p><p className="mt-2 text-2xl font-bold tabular-nums text-white">{compactMoney(analytics.pricedTrades > 0 ? analytics.walletVolume : null)}</p><p className="mt-1 text-[10px] text-slate-500">Verified USD-priced activity</p></div>
                  <div className="col-span-2 rounded-2xl border border-white/10 bg-black/10 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Latest trade</p>{trades[0] ? <p className="mt-2 text-sm font-semibold text-white">{trades[0].side} ${trades[0].symbol} <span className="font-normal text-slate-400">· {formatDate(trades[0].timestamp)}</span></p> : <p className="mt-2 text-sm font-semibold text-slate-300">Your first trade is waiting</p>}</div>
                    <span className={"rounded-full px-3 py-1 text-[10px] font-bold " + (trades[0]?.side === "BUY" ? "bg-emerald-400/10 text-emerald-300" : trades[0]?.side === "SELL" ? "bg-rose-400/10 text-rose-300" : "bg-white/10 text-slate-300")}>{trades[0] ? trades[0].side : "READY"}</span></div></div>
                </div>
              </div>
            </section>
            <section className="mt-12 grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-10">
              <Stat
                label="Trades"
                value={numberFormat(analytics.totalTrades)}
                detail={`${numberFormat(analytics.buys)} buys · ${numberFormat(analytics.sells)} sells`}
              />
              <Stat
                label="Biggest amount spent"
                value={money(analytics.largestBuy?.usdValue)}
                detail={
                  analytics.largestBuy
                    ? `Largest buy · ${analytics.largestBuy.symbol}`
                    : "No priced buys found"
                }
              />
              <Stat
                label="30D volume"
                value={compactMoney(
                  analytics.pricedTrades > 0
                    ? analytics.walletVolume
                    : null,
                )}
                detail="Buy + sell volume"
              />
              <Stat
                label="Average size"
                value={money(analytics.averageSize)}
                detail={`${numberFormat(analytics.recentTrades)} trades in 30D`}
              />
              <Stat
                label="30D share"
                value="—"
                detail="Platform-wide comparison unavailable"
              />
            </section>

            <PerformanceChart
              trades={trades}
              range={range}
              onRangeChange={setRange}
            />

            <section className="mt-14 border-t border-white/10 pt-10">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                  Wallet performance
                </p>
                <h2 className="mt-2 text-2xl font-semibold">
                  Profit & loss
                </h2>
                <p className="mt-2 max-w-3xl text-xs leading-5 text-slate-500">
                  Realized P&L uses FIFO cost basis from indexed trades with
                  historical USD values. Unverified fees are not invented or
                  deducted. Wallet holdings must be verified separately before
                  unrealized and total P&L can be reported.
                </p>
              </div>

              <div className="mt-7 grid gap-7 sm:grid-cols-3">
                <Stat
                  label="Realized P&L"
                  value={money(pnl.realizedPnl)}
                  detail={
                    pnl.realizedPnl == null
                      ? "Incomplete priced trade history"
                      : "FIFO · before unverified fees"
                  }
                />
                <Stat
                  label="Unrealized P&L"
                  value="—"
                  detail="Actual wallet token balances not yet verified"
                />
                <Stat
                  label="Total P&L"
                  value="—"
                  detail="Requires verified wallet holdings"
                />
              </div>

              <div className="mt-8">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold">Token breakdown</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      FIFO position ledger · not a wallet balance statement
                    </p>
                  </div>
                  <p className="text-xs text-slate-500">
                    {pnl.positions.length} token positions
                  </p>
                </div>

                {pnl.positions.length === 0 ? (
                  <p className="py-8 text-sm text-slate-500">
                    No indexed token positions to calculate yet.
                  </p>
                ) : (
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full min-w-[850px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/10 text-[10px] uppercase tracking-[0.12em] text-slate-500">
                          <th className="py-3 pr-4">Token</th>
                          <th className="py-3 pr-4">Buys</th>
                          <th className="py-3 pr-4">Sells</th>
                          <th className="py-3 pr-4">Bought</th>
                          <th className="py-3 pr-4">Sold</th>
                          <th className="py-3 pr-4">Ledger remaining</th>
                          <th className="py-3 pr-4">Cost basis</th>
                          <th className="py-3 pr-4">Realized P&L</th>
                          <th className="py-3">Data gaps</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pnl.positions.map((position) => (
                          <tr
                            key={position.token}
                            className="border-b border-white/[0.06]"
                          >
                            <td className="py-4 pr-4 font-semibold text-white">
                              ${position.symbol}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {numberFormat(position.buys)}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {numberFormat(position.sells)}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {numberFormat(position.bought)}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {numberFormat(position.sold)}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {numberFormat(position.remainingFromTrades)}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {money(position.remainingCostBasis)}
                            </td>
                            <td className="py-4 pr-4 tabular-nums">
                              {money(position.realizedPnl)}
                            </td>
                            <td className="py-4 text-slate-400">
                              {position.missingPriceTrades} missing prices
                              {" · "}
                              {position.missingFeeTrades} unverified fees
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <p className="mt-5 text-xs leading-5 text-slate-600">
                {pnl.historyComplete
                  ? "Returned position records have prices and fee data. This does not prove lifetime history completeness."
                  : "P&L is partial where trade prices or fees are unavailable. Transfers and trades not attributed to this wallet can cause ledger balances to differ from actual wallet holdings. The API does not yet prove lifetime history completeness."}
              </p>
            </section>

            <section className="mt-14 grid gap-12 lg:grid-cols-[1.1fr_.9fr]">
              <div>
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                      Trade distribution
                    </p>
                    <h2 className="mt-2 text-xl font-semibold">
                      By trade type
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500">
                    {numberFormat(analytics.totalTrades)} total
                  </p>
                </div>

                <div className="mt-7 flex h-3 overflow-hidden rounded-full bg-white/[0.07]">
                  {analytics.totalTrades > 0 && (
                    <>
                      <div
                        className="bg-emerald-400 transition-all"
                        style={{
                          width: `${(analytics.buys / analytics.totalTrades) * 100}%`,
                        }}
                      />
                      <div
                        className="bg-rose-400 transition-all"
                        style={{
                          width: `${(analytics.sells / analytics.totalTrades) * 100}%`,
                        }}
                      />
                    </>
                  )}
                </div>

                <div className="mt-5 flex flex-wrap gap-8">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      Buys
                    </div>
                    <p className="mt-2 text-2xl font-semibold tabular-nums">
                      {numberFormat(analytics.buys)}
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="h-2 w-2 rounded-full bg-rose-400" />
                      Sells
                    </div>
                    <p className="mt-2 text-2xl font-semibold tabular-nums">
                      {numberFormat(analytics.sells)}
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                  Platform activity
                </p>
                <h2 className="mt-2 text-xl font-semibold">By platform</h2>

                <div className="mt-7 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.07] text-lg font-bold">
                      K
                    </div>
                    <div>
                      <p className="text-sm font-semibold">Kubofun</p>
                      <p className="mt-1 text-xs text-slate-500">
                        Ekubo factory launch pools
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold tabular-nums">
                      {numberFormat(analytics.totalTrades)}
                    </p>
                    <p className="text-xs text-slate-500">wallet trades</p>
                  </div>
                </div>

                <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                  <div className="h-full w-full rounded-full bg-[#B58A3B]" />
                </div>

                <p className="mt-3 text-xs leading-5 text-slate-500">
                  Only Kubofun factory activity is included. Other exchanges
                  are not included in this wallet history.
                </p>
              </div>
            </section>

            <section className="mt-16">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                    Your activity
                  </p>
                  <h2 className="mt-2 text-2xl font-semibold">
                    Trade history
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Indexed Ekubo swaps attributed to your wallet.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(["ALL", "BUY", "SELL"] as Filter[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setFilter(item)}
                      className={`rounded-full px-4 py-2 text-[11px] font-semibold transition ${
                        filter === item
                          ? "bg-white text-[#101A2A]"
                          : "bg-white/[0.06] text-slate-400 hover:text-white"
                      }`}
                    >
                      {item === "ALL" ? "All trades" : item}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-6">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search token or transaction…"
                  className="w-full border-b border-white/10 bg-transparent py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-emerald-400/60 sm:max-w-sm"
                />
              </div>

              {trades.length === 0 ? (
                <div className="py-16 text-center">
                  <div className="text-3xl text-slate-600">⌁</div>
                  <h3 className="mt-4 text-lg font-semibold">
                    No matching indexed trades
                  </h3>
                  <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">
                    No indexed Ekubo swaps could currently be attributed to
                    this wallet. Historical events without trader attribution
                    cannot appear in personal statistics.
                  </p>
                </div>
              ) : visibleTrades.length === 0 ? (
                <p className="py-12 text-sm text-slate-500">
                  No trades match your search.
                </p>
              ) : (
                <>
                  <div className="mt-5 hidden grid-cols-[1.1fr_.8fr_1fr_1fr_1fr_.5fr] gap-4 border-b border-white/10 py-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500 md:grid">
                    <span>Trade</span>
                    <span>Token</span>
                    <span>Token amount</span>
                    <span>Value</span>
                    <span>Time</span>
                    <span className="text-right">Tx</span>
                  </div>

                  <div>
                    {displayedTrades.map((trade) => (
                      <div
                        key={`${trade.token}-${trade.transactionHash}-${trade.eventIndex}`}
                        className="grid gap-3 py-5 md:grid-cols-[1.1fr_.8fr_1fr_1fr_1fr_.5fr] md:items-center md:gap-4"
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`flex h-8 w-8 items-center justify-center rounded-full text-sm ${
                              trade.side === "BUY"
                                ? "bg-emerald-400/10 text-emerald-300"
                                : "bg-rose-400/10 text-rose-300"
                            }`}
                          >
                            {trade.side === "BUY" ? "↙" : "↗"}
                          </span>
                          <div>
                            <p
                              className={`text-xs font-bold ${
                                trade.side === "BUY"
                                  ? "text-emerald-300"
                                  : "text-rose-300"
                              }`}
                            >
                              {trade.side}
                            </p>
                            <p className="mt-1 text-[10px] text-slate-600">
                              Ekubo
                            </p>
                          </div>
                        </div>

                        <div>
                          <p className="text-sm font-semibold">
                            ${trade.symbol}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            {trade.name}
                          </p>
                        </div>

                        <div>
                          <p className="text-sm tabular-nums">
                            {trade.tokenAmount}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-600">
                            Tokens
                          </p>
                        </div>

                        <div>
                          <p className="text-sm font-semibold tabular-nums">
                            {money(trade.usdValue)}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            {trade.quoteAmount} {trade.quoteSymbol}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs text-slate-300">
                            {formatDate(trade.timestamp)}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-600">
                            {shortAddress(trade.trader || "")}
                          </p>
                        </div>

                        <div className="text-left md:text-right">
                          <a
                            href={`https://voyager.online/tx/${trade.transactionHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-semibold text-[#D6B66C] transition hover:text-white"
                          >
                            View ↗
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>

                  {visibleTrades.length > 10 && (
                    <button
                      type="button"
                      onClick={() => setShowAll(!showAll)}
                      className="mt-3 rounded-full bg-white/[0.06] px-5 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.12] hover:text-white"
                    >
                      {showAll
                        ? "Show less"
                        : `Show all ${visibleTrades.length} trades`}
                    </button>
                  )}
                </>
              )}
            </section>

            <section className="mt-16 grid gap-8 sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                  Wallet
                </p>
                <p className="mt-2 text-sm font-medium">
                  {shortAddress(account.address)}
                </p>
                <a
                  href={`https://voyager.online/contract/${account.address}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-xs text-[#D6B66C] hover:text-white"
                >
                  View wallet on Voyager ↗
                </a>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                  Data coverage
                </p>
                <p className="mt-2 text-sm text-slate-400">
                  {numberFormat(analytics.totalTrades)} wallet-attributed
                  indexed trades across {launches.length} indexed launches.
                </p>

                {coverage && (
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    API returned {numberFormat(coverage.returnedTrades)} trades
                    {coverage.totalMatchingRows != null
                      ? ` of ${numberFormat(coverage.totalMatchingRows)} matching indexed rows`
                      : ""}
                    . {coverage.missingHistoricalPrices} trades have no
                    historical USD value.
                    {coverage.responseLimitReached
                      ? " API pagination limit reached."
                      : ""}
                  </p>
                )}

                <p className="mt-2 text-xs leading-5 text-slate-600">
                  Historical STRK trades are not repriced using today&apos;s STRK
                  price. USDC values use the $1 face-value assumption.
                  Lifetime history completeness and actual wallet holdings
                  are not independently verified.
                </p>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
