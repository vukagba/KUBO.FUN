"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Launch = {
  token: string;
  name: string;
  symbol: string;
  quoteSymbol: "STRK" | "USDC";
  positionId: string;
  launchFeeStrk: string;
  blockNumber: number;
};

type ChartBucket = {
  key: string;
  label: string;
  quoteVolumes: Record<string, number>;
};

type Metrics = {
  success: true;
  period: string;
  tradeCount: number;
  uniqueTraders: number;
  traderAddressCoverage: number;
  usdVolume: number | null;
  usdVolumeCoverage: number;
  quoteAmountCoverage: number;
  quoteVolumes: Record<string, number>;
  chart: ChartBucket[];
  buyCount: number;
  sellCount: number;
  updatedAt: string;
};

type FeeMetrics = {
  success: true;
  period: string;
  launchFees: {
    totalStrk: number;
    totalUsd: number | null;
    coverage: number;
    count: number;
    byToken: Record<string, number | null>;
    valuationSource: string;
  };
  collectedPoolFees: {
    totalUsd: number | null;
    tokenFeesUsd: number;
    quoteFeesUsd: number;
    count: number;
    coverage: number;
    missingPriceRecords: number;
    valuationSource: string;
    tokenFeeValuation: "estimate";
  };
};

type Period = "24h" | "7d" | "30d" | "all";

const PERIODS: { value: Period; label: string }[] = [
  { value: "24h", label: "24H" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "all", label: "All" },
];

function money(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

function amount(value: number, maximumFractionDigits = 2) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits,
  }).format(value);
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#17263A] p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-2 break-words text-xl font-bold text-[#F4F0E6]">{value}</p>
      <p className="mt-1 text-[11px] leading-4 text-slate-500">{detail}</p>
    </div>
  );
}

export default function MetricsPage() {
  const [launches, setLaunches] = useState<Launch[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [feeMetrics, setFeeMetrics] = useState<FeeMetrics | null>(null);
  const [feeError, setFeeError] = useState("");
  const [period, setPeriod] = useState<Period>("24h");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (selectedPeriod: Period) => {
    setLoading(true);
    setError("");

    try {
      const [launchResponse, metricsResponse, feesResponse] = await Promise.all([
        fetch("/api/launches", { cache: "no-store" }),
        fetch(`/api/metrics?period=${selectedPeriod}`, { cache: "no-store" }),
        fetch(`/api/metrics/fees?period=${selectedPeriod}`, { cache: "no-store" }).catch(() => null),
      ]);

      const launchData = await launchResponse.json();
      const metricsData = await metricsResponse.json();
      const feesData = feesResponse ? await feesResponse.json().catch(() => null) : null;
      const feeErrorMessage = !feesResponse
        ? "Fee metrics endpoint did not respond."
        : !feesResponse.ok || feesData?.success !== true
          ? feesData?.error || `Fee metrics request failed (${feesResponse.status}).`
          : "";

      if (
        !launchResponse.ok ||
        launchData?.success !== true ||
        !Array.isArray(launchData.launches)
      ) {
        throw new Error("KuboFun Mainnet launch data could not be loaded.");
      }

      if (!metricsResponse.ok || metricsData?.success !== true) {
        throw new Error(metricsData?.error || "KuboFun trade metrics could not be loaded.");
      }

      setLaunches(launchData.launches as Launch[]);
      setMetrics(metricsData as Metrics);
      setFeeMetrics(feesData?.success === true ? feesData as FeeMetrics : null);
      setFeeError(feeErrorMessage);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "KuboFun analytics could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(period);
    const timer = window.setInterval(() => void load(period), 60_000);
    return () => window.clearInterval(timer);
  }, [load, period]);

  const quoteSeries = useMemo(() => {
    if (!metrics) return [];

    const symbols = new Set<string>();
    Object.keys(metrics.quoteVolumes).forEach((symbol) => symbols.add(symbol));
    metrics.chart.forEach((bucket) => {
      Object.keys(bucket.quoteVolumes).forEach((symbol) => symbols.add(symbol));
    });

    return [...symbols].sort();
  }, [metrics]);

  return (
    <main className="kubofun-theme-page min-h-screen bg-[#101A2A] px-4 py-7 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="border-b border-white/10 pb-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
            KuboFun · Mainnet analytics
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold tracking-tight">Platform metrics</h1>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-400">
                Historical activity from KuboFun factory launches and the exact configured Ekubo pools.
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#17263A] p-1">
              {PERIODS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setPeriod(item.value)}
                  className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                    period === item.value
                      ? "bg-[#D6B66D] text-[#101A2A]"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </header>

        {error && (
          <p className="mt-5 rounded-lg border border-red-400/20 bg-red-400/5 p-3 text-sm text-red-200">
            {error}
          </p>
        )}

        <section className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Stat
            label="KuboFun launches"
            value={loading && launches.length === 0 ? "—" : launches.length.toLocaleString()}
            detail="Confirmed factory TokenLaunched events"
          />
          <Stat
            label="Launch fees · USD"
            value={feeMetrics ? money(feeMetrics.launchFees.totalUsd) : feeError ? "Unavailable" : "—"}
            detail={feeMetrics ? `${amount(feeMetrics.launchFees.totalStrk, 4)} STRK launch fees · ${feeMetrics.launchFees.coverage} of ${feeMetrics.launchFees.count} launches priced in USD` : feeError || "Loading historical USD values"}
          />
          <Stat
            label={`${period.toUpperCase()} indexed trades`}
            value={metrics ? metrics.tradeCount.toLocaleString() : "—"}
            detail="Trades in the selected period"
          />
          <Stat
            label="Unique traders"
            value={
              metrics && metrics.traderAddressCoverage === metrics.tradeCount
                ? metrics.uniqueTraders.toLocaleString()
                : "Unavailable"
            }
            detail={
              metrics
                ? metrics.traderAddressCoverage === metrics.tradeCount
                  ? `${metrics.traderAddressCoverage} of ${metrics.tradeCount} trades have resolved trader addresses`
                  : `${metrics.traderAddressCoverage} of ${metrics.tradeCount} trader addresses resolved; unique-trader total withheld`
                : "Waiting for indexed trader addresses"
            }
          />
          <Stat
            label={`${period.toUpperCase()} USD volume`}
            value={metrics ? money(metrics.usdVolume) : "—"}
            detail={
              metrics
                ? `${metrics.usdVolumeCoverage} of ${metrics.tradeCount} trades have reliable USD price coverage`
                : "Waiting for historical quote USD prices"
            }
          />
        </section>

        <section className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Stat
            label="Total estimated Kubo fees"
            value={metrics?.usdVolume == null || feeMetrics?.launchFees.totalUsd == null ? "Unavailable" : money(metrics.usdVolume * 0.004 + feeMetrics.launchFees.totalUsd)}
            detail="Estimated treasury trading share plus USD-valued launch fees; excludes creator and protocol allocations."
          />
          <Stat
            label={`${period.toUpperCase()} estimated treasury trading fees`}
            value={metrics?.usdVolume == null ? "Unavailable" : money(metrics.usdVolume * 0.004)}
            detail="Estimated at 0.4% of fully USD-valued pool volume (40% of the 1% pool fee)."
          />
          <Stat
            label="Confirmed pool fees · USD estimate"
            value={feeMetrics ? money(feeMetrics.collectedPoolFees.totalUsd) : feeError ? "Unavailable" : "—"}
            detail={feeMetrics ? `${feeMetrics.collectedPoolFees.coverage}/${feeMetrics.collectedPoolFees.count} collection records fully priced · Token portion uses latest indexed token price` : feeError || "Loading confirmed collection records"}
          />
        </section>

        <section className="mt-5 rounded-xl border border-white/10 bg-[#17263A] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Historical trading volume</h2>
              <p className="mt-1 text-xs text-slate-400">
                Actual quote-token amounts from indexed KuboFun pool trades.
              </p>
            </div>
            <span className="text-[11px] text-slate-500">
              {period === "24h" ? "Hourly" : period === "all" ? "Monthly" : "Daily"} view
            </span>
          </div>

          {loading && !metrics ? (
            <p className="py-12 text-center text-sm text-slate-400">Loading trade history…</p>
          ) : !metrics || metrics.chart.length === 0 || quoteSeries.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-400">
              No quote-volume history is available for this period.
            </p>
          ) : (
            <div className="mt-6 space-y-7">
              {quoteSeries.map((symbol) => {
                const values = metrics.chart.map(
                  (bucket) => bucket.quoteVolumes[symbol] ?? 0,
                );
                const max = Math.max(...values, 0);

                return (
                  <div key={symbol}>
                    <div className="mb-3 flex items-center justify-between">
                      <p className="text-sm font-semibold">{symbol} volume</p>
                      <p className="text-sm font-semibold tabular-nums">
                        {amount(metrics.quoteVolumes[symbol] ?? 0, 4)} {symbol}
                      </p>
                    </div>
                    <div className="flex h-36 items-end gap-[3px] border-b border-white/10 px-1">
                      {metrics.chart.map((bucket, index) => {
                        const value = values[index];
                        const height = max > 0 ? Math.max((value / max) * 100, value > 0 ? 3 : 0) : 0;

                        return (
                          <div
                            key={bucket.key}
                            title={`${bucket.label}: ${amount(value, 6)} ${symbol}`}
                            className="group relative flex h-full min-w-0 flex-1 items-end"
                          >
                            <div
                              className="w-full rounded-t-sm bg-[#D6B66D] opacity-80 transition-opacity group-hover:opacity-100"
                              style={{ height: `${height}%`, minHeight: value > 0 ? "3px" : "0px" }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-2 flex justify-between gap-2 text-[10px] text-slate-500">
                      <span>{metrics.chart[0]?.label}</span>
                      <span>{metrics.chart[Math.floor(metrics.chart.length / 2)]?.label}</span>
                      <span>{metrics.chart[metrics.chart.length - 1]?.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="mt-5 border-t border-white/10 pt-3 text-[11px] leading-5 text-slate-500">
            STRK and USDC are displayed separately and are not combined. Quote-token volume is not USD volume.
            USD volume uses historical STRK/USD market prices and values USDC quotes at $1. Incomplete price coverage is not presented as a full-period total.
          </p>
        </section>

        <section className="mt-5 overflow-hidden rounded-xl border border-white/10 bg-[#17263A]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">KuboFun launches</h2>
              <p className="mt-1 text-[11px] text-slate-500">
                Confirmed factory launches and their recorded creation fees.
              </p>
            </div>
            <p className="text-xs text-slate-400">
              {launches.length} total
            </p>
          </div>

          {loading && launches.length === 0 ? (
            <p className="p-5 text-sm text-slate-400">Loading launches…</p>
          ) : launches.length === 0 ? (
            <p className="p-5 text-sm text-slate-400">No launches indexed.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="bg-[#101A2A] text-[10px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Token</th>
                    <th className="px-4 py-2.5">Pair</th>
                    <th className="px-4 py-2.5">Launch fee · STRK</th>
                    <th className="px-4 py-2.5">Launch fee · USD</th>
                    <th className="px-4 py-2.5">Block</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {launches.map((launch) => (
                    <tr key={launch.token}>
                      <td className="px-4 py-2.5 font-semibold">
                        {launch.name}
                        <span className="ml-2 text-[10px] font-normal text-slate-500">
                          ${launch.symbol}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">
                        {launch.quoteSymbol}
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">
                        {amount(Number(launch.launchFeeStrk), 4)} STRK
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">
                        {feeMetrics
                          ? money(feeMetrics.launchFees.byToken[launch.token.toLowerCase()] ?? null)
                          : feeError ? "Unavailable" : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-slate-400">
                        {launch.blockNumber.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <p className="mt-4 text-[11px] leading-5 text-slate-500">
          Trading-fee share is an estimate based on the published 1% pool-fee allocation: 40% creator, 40% Kubo treasury and 20% Ekubo protocol.
          Confirmed collected pool fees are confirmed collection records, but their USD total is an estimate: token-denominated amounts use the latest indexed token USD price, not a historical price at collection time.
          Collected pool fees are reported separately from the estimated treasury trading share to avoid double counting. Launch fees use the STRK/USD price near indexing time.
          {metrics?.updatedAt
            ? ` Last refreshed ${new Date(metrics.updatedAt).toLocaleString()}.`
            : ""}
        </p>
      </div>
    </main>
  );
}
