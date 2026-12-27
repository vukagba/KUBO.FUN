"use client";

import { useCallback, useEffect, useState } from "react";
import TiltCard from "@/app/creator/TiltCard";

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
  usdVolume?: number;
};

type Metrics = {
  success: true;
  period: string;
  tradeCount: number;
  uniqueTraders: number;
  traderAddressCoverage: number;
  usdVolume: number | null;
  usdVolumeComplete: boolean;
  usdVolumeCoverage: number;
  quoteAmountCoverage: number;
  quoteVolumes: Record<string, number>;
  chart: ChartBucket[];
  buyCount: number;
  sellCount: number;
  dataFreshness?: {
    indexerLastSuccessAt: string | null;
    indexerLastScannedBlock: number | null;
    latestTradeAt: string | null;
    indexerStale: boolean;
    indexerLastErrorPresent: boolean;
  };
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

function Stat({ label, value, detail, big = false }: { label: string; value: string; detail: string; big?: boolean }) {
  return (
    <TiltCard className="p-5">
      <p className="text-xs text-slate-400">{label}</p>
      <p className={`mt-2 break-words font-extrabold tabular-nums ${big ? "text-4xl text-[#B58A3B]" : "text-2xl"}`}>{value}</p>
      <p className="mt-1 text-[11px] leading-4 text-slate-500">{detail}</p>
    </TiltCard>
  );
}

// Raised bars with a lit top and a shaded side.
function VolumeChart({ points, format }: { points: { key: string; label: string; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(...points.map((p) => p.value), 0);
  const [active, setActive] = useState<string | null>(null);
  const shown = points.find((p) => p.key === active);
  return (
    <div className="mt-4">
      <p className="h-5 text-sm font-semibold">{shown ? `${shown.label}: ${format(shown.value)}` : `Highest: ${format(max)}`}</p>
      <div className="mt-4 flex h-56 items-end justify-center gap-1.5 overflow-x-auto border-b-4 border-[#D6B66D]/30 px-2 pt-3">
        {points.map((p) => (
          <button key={p.key} type="button" aria-label={`${p.label}: ${format(p.value)}`} onMouseEnter={() => setActive(p.key)} onFocus={() => setActive(p.key)} className="relative flex h-full min-w-[8px] max-w-[64px] flex-1 items-end">
            <span className="relative block w-full bg-gradient-to-t from-[#8A6A28] to-[#E3C57E] transition-[filter] hover:brightness-110" style={{ height: max ? `${(p.value / max) * 100}%` : 0, minHeight: p.value ? 4 : 0 }}>
              {p.value > 0 && <><span className="absolute -top-1.5 left-0 h-1.5 w-full origin-bottom -skew-x-[45deg] bg-[#F3DFA8]" /><span className="absolute -right-1.5 top-0 h-full w-1.5 origin-left -skew-y-[45deg] bg-[#6F531D]" /></>}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[10px] text-slate-500"><span>{points[0]?.label}</span><span>{points[points.length - 1]?.label}</span></div>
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
  const [unit, setUnit] = useState<"USD" | "STRK">("USD");
  const [allTime, setAllTime] = useState<{ volume: number | null; launch: number | null; pool: number | null } | null>(null);

  // All-time totals are loaded on their own, so the period buttons never change them.
  useEffect(() => {
    let active = true;
    async function loadAll() {
      const [trades, fees] = await Promise.all(["/api/metrics?period=all", "/api/metrics/fees?period=all"].map((u) => fetch(u, { cache: "no-store" }).then((r) => r.json()).catch(() => null)));
      if (!active || (!trades?.success && !fees?.success)) return;
      setAllTime({
        volume: trades?.success && trades.usdVolumeCoverage === trades.tradeCount ? trades.usdVolume : null,
        launch: fees?.success ? fees.launchFees.totalUsd : null,
        pool: fees?.success && fees.collectedPoolFees.totalUsd != null ? fees.collectedPoolFees.totalUsd * 0.5 : null,
      });
    }
    void loadAll();
    const timer = window.setInterval(() => void loadAll(), 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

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

  const points = (metrics?.chart ?? []).map((b) => ({ key: b.key, label: b.label, value: unit === "USD" ? b.usdVolume ?? 0 : b.quoteVolumes.STRK ?? 0 }));
  const format = (v: number) => (unit === "USD" ? money(v) : `${amount(v)} STRK`);
  const total = unit === "USD" ? metrics?.usdVolume ?? null : metrics ? metrics.quoteVolumes.STRK ?? 0 : null;
  const revenue = allTime?.launch == null || allTime.pool == null ? null : allTime.launch + allTime.pool;
  const pill = (on: boolean) => `rounded-md px-3 py-2 text-xs font-semibold transition ${on ? "bg-[#D6B66D] text-[#101A2A]" : "text-slate-400"}`;
  const freshness = metrics?.dataFreshness;

  return (
    <main className="kubofun-theme-page min-h-screen bg-[#101A2A] px-4 py-7 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="!bg-transparent border-b border-white/10 pb-5">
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

        <section className="mt-5 rounded-xl border border-white/10 bg-[#142238] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Market-data freshness</h2>
              <p className="mt-1 text-xs text-slate-400">
                This shows when on-chain trades were last indexed, not just when this page refreshed.
              </p>
            </div>
            <p className={"text-xs font-semibold " + (freshness ? freshness.indexerStale || freshness.indexerLastErrorPresent ? "text-amber-300" : "text-emerald-300" : "text-slate-400")}>
              {freshness
                ? freshness.indexerStale
                  ? "Indexer behind schedule"
                  : freshness.indexerLastErrorPresent
                    ? "Indexer reported an error"
                    : "Indexer current"
                : "Freshness unknown"}
            </p>
          </div>
          <div className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
            <div>
              <p className="text-slate-500">Last successful index</p>
              <p className="mt-1 font-semibold text-[#F4F0E6]">
                {freshness?.indexerLastSuccessAt ? new Date(freshness.indexerLastSuccessAt).toLocaleString() : "Unavailable"}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Newest indexed trade</p>
              <p className="mt-1 font-semibold text-[#F4F0E6]">
                {freshness?.latestTradeAt ? new Date(freshness.latestTradeAt).toLocaleString() : "No indexed trades"}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Last scanned block</p>
              <p className="mt-1 font-semibold text-[#F4F0E6]">
                {freshness?.indexerLastScannedBlock?.toLocaleString() ?? "Unavailable"}
                {freshness?.indexerLastErrorPresent ? " · last run reported an error" : ""}
              </p>
            </div>
          </div>
        </section>

        <section className="mt-5 rounded-2xl border border-[#D6B66D]/40 p-4">
          <h2 className="text-base font-semibold">All time</h2>
          <p className="text-xs text-slate-400">Since launch. The period buttons do not change these.</p>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <Stat big label="All-time trading volume · USD" value={allTime ? money(allTime.volume) : "Loading…"} detail="Every indexed KuboFun pool trade" />
            <Stat big label="All-time launchpad revenue · USD" value={allTime ? money(revenue) : "Loading…"} detail={allTime ? `Launch fees ${money(allTime.launch)} + Kubo’s share of collected pool fees ${money(allTime.pool)}` : "Launch fees and collected pool fees"} />
          </div>
        </section>

        <h2 className="mt-7 text-base font-semibold">Selected period: {period.toUpperCase()}</h2>
        <section className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Total launches" value={loading && launches.length === 0 ? "—" : launches.length.toLocaleString()} detail="Tokens launched on KuboFun, all time" />
          <Stat label="Trades" value={metrics ? metrics.tradeCount.toLocaleString() : "—"} detail={`${metrics?.buyCount ?? 0} buys · ${metrics?.sellCount ?? 0} sells`} />
          <Stat label="Unique traders" value={metrics && metrics.traderAddressCoverage === metrics.tradeCount ? metrics.uniqueTraders.toLocaleString() : "—"} detail="Wallets that traded" />
          <Stat
            label="USD volume"
            value={metrics ? money(metrics.usdVolume) : "—"}
            detail={metrics
              ? metrics.tradeCount === 0
                ? "No indexed trades in the selected period"
                : metrics.usdVolumeComplete
                  ? "Complete verified USD valuation"
                  : `Partial · ${metrics.usdVolumeCoverage} of ${metrics.tradeCount} trades have USD values`
              : "In the selected period"}
          />
        </section>

        <TiltCard className="mt-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Historical trading volume</h2>
              <p className="text-2xl font-extrabold">{total == null ? "—" : format(total)}</p>
              <p className="text-[11px] text-slate-500">
                {period === "24h" ? "Hourly" : "Daily"} bars
                {unit === "STRK" ? " · STRK-paired trades only" : ""}
                {unit === "USD" && metrics && !metrics.usdVolumeComplete
                  ? ` · partial USD coverage: ${metrics.usdVolumeCoverage}/${metrics.tradeCount} trades`
                  : ""}
              </p>
            </div>
            <div className="flex gap-1 rounded-lg border border-white/10 p-1">
              {(["USD", "STRK"] as const).map((u) => <button key={u} type="button" onClick={() => setUnit(u)} className={pill(unit === u)}>{u}</button>)}
            </div>
          </div>
          {!metrics ? <p className="py-12 text-center text-sm text-slate-400">{loading ? "Loading trade history…" : "Trade history is not available."}</p>
            : points.every((p) => !p.value) ? <p className="py-12 text-center text-sm text-slate-400">No trades in this period.</p>
            : <VolumeChart key={`${period}-${unit}`} points={points} format={format} />}
        </TiltCard>

        <section className="mt-5 grid gap-4 sm:grid-cols-2">
          <Stat label={`${period.toUpperCase()} estimated treasury trading fees`} value={metrics?.usdVolume == null || !metrics.usdVolumeComplete ? "—" : money(metrics.usdVolume * 0.004)} detail="Estimate shown only when every indexed trade has a verified USD value." />
          <Stat label={`${period.toUpperCase()} collected pool fees · USD estimate`} value={feeMetrics ? money(feeMetrics.collectedPoolFees.totalUsd) : "—"} detail="Total of confirmed collections, before the creator and treasury split" />
        </section>

        <p className="mt-4 text-[11px] leading-5 text-slate-500">
          Trading-fee share is an estimate based on the published 1% pool-fee allocation: 40% creator, 40% Kubo treasury and 20% Ekubo protocol.
          Confirmed collected pool fees are confirmed collection records, but their USD total is an estimate: token-denominated amounts use the latest indexed token USD price, not a historical price at collection time.
          Collected pool fees are reported separately from the estimated treasury trading share to avoid double counting. Launch fees use the STRK/USD price near indexing time.
          {metrics?.updatedAt
            ? ` Analytics computed ${new Date(metrics.updatedAt).toLocaleString()}.`
            : ""}
        </p>
      </div>
    </main>
  );
}
