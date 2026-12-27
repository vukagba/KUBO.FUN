"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from "lightweight-charts";

const INTERVALS = [
  { label: "1m", seconds: 60 },
  { label: "5m", seconds: 300 },
  { label: "15m", seconds: 900 },
  { label: "1H", seconds: 3600 },
  { label: "4H", seconds: 14400 },
  { label: "1D", seconds: 86400 },
] as const;

type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  trades: number;
  buyVolume: number;
  sellVolume: number;
  buys: number;
  sells: number;
};

type ChartResponse = {
  success?: boolean;
  candles?: Candle[];
  tradeCount?: number;
  currentPrice?: number | null;
  volume24h?: number;
  priceChange24h?: number | null;
  buyVolume24h?: number;
  sellVolume24h?: number;
  buys24h?: number;
  sells24h?: number;
  historyError?: string | null;
  quoteUsdPriceSource?: string;
  quoteUsdPriceStale?: boolean;
  poolStateSource?: string;
  latestTradeTimestamp?: number | null;
  tradeCount24h?: number;
  error?: string;
};

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumSignificantDigits: 4,
    minimumSignificantDigits: 2,
  }).format(value);
}

function formatRelativeTime(timestamp: number) {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} mins ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hrs ago`;
  return `${Math.floor(seconds / 86400)} days ago`;
}

export default function TokenChart({
  tokenAddress,
  quoteAsset,
  positionId,
}: {
  tokenAddress: string;
  quoteAsset?: "STRK" | "USDC" | null;
  positionId?: string | null;
}) {
  const [interval, setInterval] = useState<number>(300);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [selectedCandle, setSelectedCandle] = useState<Candle | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  candlesRef.current = candles;
  const [currentPrice, setCurrentPrice] = useState<number | null>(null);
  const [tradeCount, setTradeCount] = useState(0);
  const [volume24h, setVolume24h] = useState(0);
  const [priceChange24h, setPriceChange24h] = useState<number | null>(null);
  const [buyVolume24h, setBuyVolume24h] = useState(0);
  const [sellVolume24h, setSellVolume24h] = useState(0);
  const [buys24h, setBuys24h] = useState(0);
  const [sells24h, setSells24h] = useState(0);
  const [historyWarning, setHistoryWarning] = useState("");
  const [quoteUsdPriceSource, setQuoteUsdPriceSource] = useState("");
  const [quoteUsdPriceStale, setQuoteUsdPriceStale] = useState(false);
  const [poolStateSource, setPoolStateSource] = useState("");
  const [latestTradeTimestamp, setLatestTradeTimestamp] = useState<number | null>(null);
  const [loading, setLoading] = useState(Boolean(quoteAsset));
  const [error, setError] = useState("");
  const [dexPairAddress, setDexPairAddress] = useState("");
  const [dexPairLoading, setDexPairLoading] = useState(!quoteAsset);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<any>(null);
  const volumeSeriesRef = useRef<any>(null);

  const isKuboPool = Boolean(quoteAsset);
  const isDirectToken = isKuboPool;
  const hasCandles = candles.length > 0;

  useEffect(() => {
    if (!isDirectToken) return;

    let cancelled = false;
    let firstLoad = true;

    async function loadCandles() {
      try {
        if (firstLoad) setLoading(true);
        setError("");

        const query = new URLSearchParams({
          token: tokenAddress,
          quoteAsset: quoteAsset ?? "USDC",
          interval: String(interval),
          positionId: String(positionId ?? ""),
        });
        const endpoint = "/api/kubo/pool";
        const response = await fetch(`${endpoint}?${query.toString()}`, {
          cache: "no-store",
        });
        const result = (await response.json()) as ChartResponse;

        if (!response.ok || !result.success) {
          throw new Error(result.error || "Could not load Ekubo chart data.");
        }
        if (cancelled) return;

        setCandles(Array.isArray(result.candles) ? result.candles : []);
        setCurrentPrice(
          result.currentPrice != null && Number.isFinite(result.currentPrice)
            ? result.currentPrice
            : null
        );
        setTradeCount(Number(result.tradeCount || 0));
        setVolume24h(Number(result.volume24h || 0));
        setPriceChange24h(result.priceChange24h == null ? null : Number(result.priceChange24h));
        setBuyVolume24h(Number(result.buyVolume24h || 0));
        setSellVolume24h(Number(result.sellVolume24h || 0));
        setBuys24h(Number(result.buys24h || 0));
        setSells24h(Number(result.sells24h || 0));
        setHistoryWarning(result.historyError || "");
        setQuoteUsdPriceSource(result.quoteUsdPriceSource || "");
        setQuoteUsdPriceStale(Boolean(result.quoteUsdPriceStale));
        setPoolStateSource(result.poolStateSource || "");
        setLatestTradeTimestamp(
          result.latestTradeTimestamp != null && Number(result.latestTradeTimestamp) > 0
            ? Number(result.latestTradeTimestamp)
            : null
        );
        setError("");
      } catch (err) {
        if (!cancelled) {
          setHistoryWarning("");
          setError(friendlyMessage(err, "Could not load Ekubo chart data."));
        }
      } finally {
        if (!cancelled && firstLoad) {
          setLoading(false);
          firstLoad = false;
        }
      }
    }

    void loadCandles();
    const refresh = window.setInterval(() => void loadCandles(), 60000);

    return () => {
      cancelled = true;
      window.clearInterval(refresh);
    };
  }, [isDirectToken, isKuboPool, tokenAddress, quoteAsset, positionId, interval]);

  useEffect(() => {
    if (isDirectToken) return;

    let cancelled = false;
    setDexPairAddress("");
    setDexPairLoading(true);

    fetch(`/api/dexscreener/token?address=${encodeURIComponent(tokenAddress)}`, {
      cache: "no-store",
    })
      .then((response) => response.json())
      .then((result) => {
        if (!cancelled && result?.success && result?.found && result?.mainPool?.pairAddress) {
          setDexPairAddress(String(result.mainPool.pairAddress));
        }
      })
      .catch(() => {
        if (!cancelled) setDexPairAddress("");
      })
      .finally(() => {
        if (!cancelled) setDexPairLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tokenAddress, isDirectToken]);

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!isDirectToken || !hasCandles || !container) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 440,
      layout: {
        background: { type: ColorType.Solid, color: "#101A2A" },
        textColor: "#CBD5E1",
        fontFamily: "Arial, sans-serif",
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.07)" },
        horzLines: { color: "rgba(255,255,255,0.07)" },
      },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.12)" },
      timeScale: {
        borderColor: "rgba(255,255,255,0.12)",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: { mode: 1 },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#16a34a",
      downColor: "#dc2626",
      borderVisible: false,
      wickUpColor: "#16a34a",
      wickDownColor: "#dc2626",
      priceLineVisible: true,
      // Very small token prices would otherwise all show as 0.00.
      priceFormat: { type: "custom", minMove: 0.000000000001, formatter: (price: number) => formatPrice(price) },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale("volume").applyOptions({
      visible: true,
      autoScale: true,
      scaleMargins: { top: 0.80, bottom: 0.02 },
      borderVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    chart.subscribeCrosshairMove((param) => {
      if (!param.point || !param.time) {
        setSelectedCandle(null);
        return;
      }
      const point = param.seriesData.get(candleSeries) as
        | { time: UTCTimestamp; open: number; high: number; low: number; close: number }
        | undefined;
      const match = point
        ? candlesRef.current.find((item) => item.time === Number(point.time))
        : undefined;
      setSelectedCandle(match ?? null);
    });

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && chartRef.current) {
        chartRef.current.applyOptions({ width: Math.max(320, Math.floor(entry.contentRect.width)) });
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      chart.remove();
    };
  }, [isDirectToken, loading, hasCandles]);

  useEffect(() => {
    if (!candleSeriesRef.current || !volumeSeriesRef.current) return;
    candleSeriesRef.current.setData(candles.map((candle) => ({
      time: candle.time as UTCTimestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    })));
    volumeSeriesRef.current.setData(candles.map((candle) => ({
      time: candle.time as UTCTimestamp,
      value: candle.volume,
      color: candle.close >= candle.open ? "rgba(22, 163, 74, 0.28)" : "rgba(220, 38, 38, 0.28)",
    })));
    chartRef.current?.timeScale().fitContent();
  }, [candles, isDirectToken]);

  const latestCandle = candles.length ? candles[candles.length - 1] : null;
  const activeCandle = selectedCandle ?? latestCandle;
  const candleChange = activeCandle && activeCandle.open > 0
    ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100
    : null;

  const formatVolume = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
  const formatPercent = (value: number | null) => value == null ? "—" : (value >= 0 ? "+" : "") + value.toFixed(2) + "%";

  const latestLabel = useMemo(
    () => currentPrice == null ? "Waiting for pool price" : isKuboPool ? `${formatPrice(currentPrice)}` : `${formatPrice(currentPrice)} STRK`,
    [currentPrice, isKuboPool]
  );

  return (
    <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5">
        <div>
          <h2 className="text-xl font-bold text-[#F4F0E6]">Price chart</h2>
          <p className="mt-1 text-xs text-slate-400">
            {isKuboPool ? `Live KuboFun Ekubo pool history · ${quoteAsset} / USD` : "Trading chart powered by DEX Screener."}
          </p>
        </div>
        {isDirectToken && (
          <div className="text-right">
            <p className="text-xs text-slate-400">Current pool price</p>
            <p className="mt-1 text-lg font-bold text-[#F4F0E6]">{latestLabel}</p>
          </div>
        )}
      </div>

      {isDirectToken ? (
        <>
          {(quoteUsdPriceStale || (historyWarning && !historyWarning.startsWith("No exact-pool trades"))) && (
            <div className="border-b border-white/10 bg-[#17263A] px-5 py-3 text-xs text-amber-200">
              {[
                quoteUsdPriceStale
                  ? "The pool price is live, but USD conversion is using a recently saved quote price."
                  : "",
                historyWarning && !historyWarning.startsWith("No exact-pool trades")
                  ? historyWarning
                  : "",
              ].filter(Boolean).join(" ")}
            </div>
          )}
          {latestCandle && (
            <div className="grid grid-cols-2 gap-px border-b border-white/10 bg-[#17263A] sm:grid-cols-4">
              {[
                { label: "24H CHANGE", value: formatPercent(priceChange24h), color: priceChange24h == null ? "text-slate-400" : priceChange24h >= 0 ? "text-[#D8B65C]" : "text-red-600" },
                { label: "24H VOLUME", value: formatVolume(volume24h) + (isKuboPool ? " USD" : " STRK") },
                { label: "CANDLE CHANGE", value: formatPercent(candleChange), color: candleChange == null ? "text-slate-400" : candleChange >= 0 ? "text-[#D8B65C]" : "text-red-600" },
                { label: "OPEN", value: activeCandle ? formatPrice(activeCandle.open) : "—" },
                { label: "HIGH", value: activeCandle ? formatPrice(activeCandle.high) : "—" },
                { label: "LOW", value: activeCandle ? formatPrice(activeCandle.low) : "—" },
                { label: "CLOSE", value: activeCandle ? formatPrice(activeCandle.close) : "—" },
                { label: "CANDLE VOLUME", value: activeCandle ? formatVolume(activeCandle.volume) + (isKuboPool ? " USD" : " STRK") : "—" },
              ].map((stat) => (
                <div key={stat.label} className="bg-[#101A2A] px-4 py-3">
                  <p className="text-[10px] font-semibold tracking-wide text-slate-400">{stat.label}</p>
                  <p className={"mt-1 truncate text-sm font-bold " + ("color" in stat ? stat.color : "text-[#F4F0E6]")}>{stat.value}</p>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
            <div className="flex flex-wrap gap-1">
              {INTERVALS.map((item) => (
                <button
                  key={item.seconds}
                  type="button"
                  onClick={() => setInterval(item.seconds)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${interval === item.seconds ? "bg-[#D8B65C] text-[#101A2A]" : "text-slate-400 hover:bg-[#17263A]/10 hover:text-[#F4F0E6]"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-400">
              {tradeCount.toLocaleString()} trades in chart window
            </span>
          </div>

          {loading ? (
            <div className="flex h-[440px] items-center justify-center text-sm text-slate-400">
              Loading Ekubo pool history...
            </div>
          ) : error ? (
            <div className="flex h-[440px] flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-semibold text-[#F4F0E6]">Ekubo chart unavailable</p>
              <p className="max-w-lg text-xs text-slate-400">{error}</p>
            </div>
          ) : candles.length === 0 ? (
            <div className="flex h-[440px] flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-semibold text-[#F4F0E6]">No exact-pool trades in this period</p>
              <p className="max-w-lg text-xs text-slate-400">The chart only uses verified KuboFun pool swaps. It will show a carried-forward zero-volume line when a recent verified price exists; it will not invent earlier trades.</p>
            </div>
          ) : (
            <div className="relative">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101A2A] px-4 py-2 text-[11px] text-slate-400">
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-600/60" />Volume ({isKuboPool ? "USD" : "STRK"})</span>
                <div className="flex flex-wrap gap-3">
                  <span>
                    {latestTradeTimestamp
                      ? `Last actual swap: ${formatRelativeTime(latestTradeTimestamp)}`
                      : "No actual swaps recorded in this window"}
                  </span>
                  <span>
                    {activeCandle
                      ? activeCandle.trades > 0
                        ? `${activeCandle.trades} trades in selected candle`
                        : "No swaps in this interval"
                      : "Move over a candle for its details"}
                  </span>
                </div>
              </div>
              <div ref={chartContainerRef} className="h-[440px] w-full" />
            </div>
          )}
          {!isKuboPool && <div className="grid grid-cols-2 gap-3 border-t border-white/10 px-5 py-4 sm:grid-cols-4">
            <div><p className="text-[10px] font-semibold text-slate-400">24H BUYS</p><p className="mt-1 text-sm font-bold text-[#D8B65C]">{buys24h.toLocaleString()} <span className="font-normal text-slate-400">· {formatVolume(buyVolume24h)} STRK</span></p></div>
            <div><p className="text-[10px] font-semibold text-slate-400">24H SELLS</p><p className="mt-1 text-sm font-bold text-red-600">{sells24h.toLocaleString()} <span className="font-normal text-slate-400">· {formatVolume(sellVolume24h)} STRK</span></p></div>
            <div><p className="text-[10px] font-semibold text-slate-400">TOTAL TRADES</p><p className="mt-1 text-sm font-bold text-[#F4F0E6]">{tradeCount.toLocaleString()}</p></div>
            <div><p className="text-[10px] font-semibold text-slate-400">QUOTE ASSET</p><p className="mt-1 text-sm font-bold text-[#F4F0E6]">STRK</p></div>
          </div>}
          <div className="border-t border-white/10 px-5 py-3 text-[11px] text-slate-400">
            {isKuboPool
              ? `Current price: ${poolStateSource === "starknet-core" ? "direct Starknet Core read" : "verified Ekubo pool index"}. Chart: exact-pool swaps only. USD quote source: ${quoteUsdPriceSource || "not reported"}.`
              : "Market chart data is supplied by DEX Screener."}
          </div>
        </>
      ) : dexPairLoading ? (
        <div className="flex h-[420px] items-center justify-center text-sm text-slate-400">
          Finding DEX Screener trading pair...
        </div>
      ) : dexPairAddress ? (
        <iframe
          key={`${tokenAddress}-${dexPairAddress}`}
          title="DEX Screener token chart"
          src={`https://dexscreener.com/starknet/${encodeURIComponent(dexPairAddress)}?embed=1&theme=dark&trades=0&info=0`}
          className="h-[520px] w-full border-0"
          loading="lazy"
          allow="clipboard-write"
        />
      ) : (
        <div className="flex h-[420px] items-center justify-center px-6 text-center text-sm text-slate-400">
          DEX Screener has no indexed trading pair for this token yet.
        </div>
      )}
    </section>
  );
}
