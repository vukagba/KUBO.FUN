"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from "lightweight-charts";

const INTERVALS = [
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showSma20, setShowSma20] = useState(false);
  const [showSma50, setShowSma50] = useState(false);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<any>(null);
  const volumeSeriesRef = useRef<any>(null);
  const sma20SeriesRef = useRef<any>(null);
  const sma50SeriesRef = useRef<any>(null);

  const isKuboPool = Boolean(quoteAsset);
  const hasCandles = candles.length > 0;
  const [isLightTheme, setIsLightTheme] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const syncTheme = () => {
      setIsLightTheme(root.dataset.theme === "light" || root.classList.contains("light"));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let firstLoad = true;

    async function loadCandles() {
      try {
        if (firstLoad) setLoading(true);
        setError("");

        const query = new URLSearchParams({ token: tokenAddress, interval: String(interval) });
        if (isKuboPool) {
          query.set("quoteAsset", quoteAsset ?? "USDC");
          query.set("positionId", String(positionId ?? ""));
        }
        const endpoint = isKuboPool ? "/api/kubo/pool" : "/api/token/chart";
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
        setError("");
      } catch (err) {
        if (!cancelled) {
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
  }, [isKuboPool, tokenAddress, quoteAsset, positionId, interval]);


  useEffect(() => {
    const container = chartContainerRef.current;
    if (!hasCandles || !container) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 440,
      layout: {
        background: { type: ColorType.Solid, color: isLightTheme ? "#F5F3EE" : "#101A2A" },
        textColor: isLightTheme ? "#4B5563" : "#CBD5E1",
        fontFamily: "Arial, sans-serif",
      },
      grid: {
        vertLines: { color: isLightTheme ? "rgba(30,41,59,0.08)" : "rgba(255,255,255,0.07)" },
        horzLines: { color: isLightTheme ? "rgba(30,41,59,0.08)" : "rgba(255,255,255,0.07)" },
      },
      rightPriceScale: { borderColor: isLightTheme ? "rgba(30,41,59,0.18)" : "rgba(255,255,255,0.12)" },
      timeScale: {
        borderColor: isLightTheme ? "rgba(30,41,59,0.18)" : "rgba(255,255,255,0.12)",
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
    const sma20Series = chart.addSeries(LineSeries, {
      color: "#D8B66C",
      lineWidth: 2,
      title: "MA 20",
      lastValueVisible: false,
      priceLineVisible: false,
      visible: showSma20,
    });
    const sma50Series = chart.addSeries(LineSeries, {
      color: "#60A5FA",
      lineWidth: 2,
      title: "MA 50",
      lastValueVisible: false,
      priceLineVisible: false,
      visible: showSma50,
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
    sma20SeriesRef.current = sma20Series;
    sma50SeriesRef.current = sma50Series;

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
        chartRef.current.applyOptions({
          width: Math.max(320, Math.floor(entry.contentRect.width)),
          height: Math.max(320, Math.floor(entry.contentRect.height)),
        });
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      sma20SeriesRef.current = null;
      sma50SeriesRef.current = null;
      chart.remove();
    };
  }, [loading, hasCandles, isLightTheme]);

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
    const movingAverage = (period: number) => candles.flatMap((candle, index) => {
      if (index < period - 1) return [];
      const window = candles.slice(index - period + 1, index + 1);
      const value = window.reduce((sum, item) => sum + item.close, 0) / period;
      return [{ time: candle.time as UTCTimestamp, value }];
    });
    sma20SeriesRef.current?.setData(movingAverage(20));
    sma50SeriesRef.current?.setData(movingAverage(50));
    sma20SeriesRef.current?.applyOptions({ visible: showSma20 });
    sma50SeriesRef.current?.applyOptions({ visible: showSma50 });
  }, [candles, isLightTheme, showSma20, showSma50]);

  useEffect(() => {
    chartRef.current?.timeScale().fitContent();
  }, [candles, isLightTheme]);

  const latestCandle = candles.length ? candles[candles.length - 1] : null;
  const activeCandle = selectedCandle ?? latestCandle;
  const candleChange = activeCandle && activeCandle.open > 0
    ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100
    : null;

  const formatVolume = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
  const formatPercent = (value: number | null) => value == null ? "—" : (value >= 0 ? "+" : "") + value.toFixed(2) + "%";

  const latestLabel = useMemo(
    () => currentPrice == null ? "Waiting for first trade" : `${formatPrice(currentPrice)}`,
    [currentPrice]
  );

  return (
    <section className="mt-8 kubofun-trade-surface overflow-hidden rounded-2xl border border-white/10 bg-[#202E40]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5">
        <div>
          <h2 className="text-xl font-bold text-white">Price chart</h2>
          <p className="mt-1 text-xs text-slate-400">
            {isKuboPool ? `KuboFun verified pool history · ${quoteAsset} / USD` : "Native token market chart · USD pricing from Ekubo."}
          </p>
        </div>
        {(
          <div className="text-right">
            <p className="text-xs text-slate-400">Current price</p>
            <p className="mt-1 text-lg font-bold text-[#F4F0E6]">{latestLabel}</p>
          </div>
        )}
      </div>

      <>
          {latestCandle && (
            <div className="grid grid-cols-2 gap-px border-b border-white/10 bg-[#202E40] sm:grid-cols-4">
              {[
                { label: "24H CHANGE", value: formatPercent(priceChange24h), color: priceChange24h == null ? "text-slate-400" : priceChange24h >= 0 ? "text-[#B58A3B]" : "text-red-600" },
                { label: "24H VOLUME", value: formatVolume(volume24h) + " USD" },
                { label: "CANDLE CHANGE", value: formatPercent(candleChange), color: candleChange == null ? "text-slate-400" : candleChange >= 0 ? "text-[#D8B65C]" : "text-red-600" },
                { label: "OPEN", value: activeCandle ? formatPrice(activeCandle.open) : "—" },
                { label: "HIGH", value: activeCandle ? formatPrice(activeCandle.high) : "—" },
                { label: "LOW", value: activeCandle ? formatPrice(activeCandle.low) : "—" },
                { label: "CLOSE", value: activeCandle ? formatPrice(activeCandle.close) : "—" },
                { label: "CANDLE VOLUME", value: activeCandle ? formatVolume(activeCandle.volume) + " USD" : "—" },
              ].map((stat) => (
                <div key={stat.label} className="bg-[#202E40] px-4 py-3">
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
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setShowSma20((value) => !value)} className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold ${showSma20 ? "border-[#D8B66C] bg-[#D8B66C] text-[#101A2A]" : "border-white/10 bg-[#202E40] text-slate-400 hover:text-white"}`}>MA 20</button>
              <button type="button" onClick={() => setShowSma50((value) => !value)} className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold ${showSma50 ? "border-[#60A5FA] bg-[#60A5FA] text-[#101A2A]" : "border-white/10 bg-[#202E40] text-slate-400 hover:text-white"}`}>MA 50</button>
              <button type="button" onClick={() => chartRef.current?.timeScale().fitContent()} className="rounded-md border border-white/10 bg-[#202E40] px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 hover:text-white">Reset</button>
              <button type="button" onClick={() => { const element = chartContainerRef.current; if (!element) return; if (document.fullscreenElement === element) void document.exitFullscreen(); else void element.requestFullscreen(); }} className="rounded-md border border-white/10 bg-[#202E40] px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 hover:text-white">Fullscreen</button>
              <span className="text-[11px] text-slate-400">{tradeCount.toLocaleString()} trades in chart window</span>
            </div>
          </div>

          {loading ? (
            <div className="flex h-[440px] items-center justify-center text-sm text-slate-400">
              Loading market candles...
            </div>
          ) : error ? (
            <div className="flex h-[440px] flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-semibold text-[#F4F0E6]">Chart data unavailable</p>
              <p className="max-w-lg text-xs text-slate-400">{error}</p>
            </div>
          ) : candles.length === 0 ? (
            <div className="flex h-[440px] flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-semibold text-[#F4F0E6]">No indexed market history yet</p>
              <p className="max-w-lg text-xs text-slate-400">Candles appear when Ekubo has historical pool data for this token. KuboFun does not generate synthetic price history.</p>
            </div>
          ) : (
            <div className="relative">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101A2A] px-4 py-2 text-[11px] text-slate-400">
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-600/60" />Volume (USD)</span>
                <span>{activeCandle ? `${formatRelativeTime(activeCandle.time)} · ${activeCandle.trades} trades` : "Move over a candle for its details"}</span>
              </div>
              <div ref={chartContainerRef} className="kubofun-chart-canvas h-[440px] w-full" />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 border-t border-white/10 px-5 py-4 sm:grid-cols-4">
            <div><p className="text-[10px] font-semibold text-slate-400">24H BUYS</p><p className="mt-1 text-sm font-bold text-[#D8B65C]">{isKuboPool ? buys24h.toLocaleString() : "—"} <span className="font-normal text-slate-400">· {isKuboPool ? formatVolume(buyVolume24h) + " USD" : "—"}</span></p></div>
            <div><p className="text-[10px] font-semibold text-slate-400">24H SELLS</p><p className="mt-1 text-sm font-bold text-red-600">{isKuboPool ? sells24h.toLocaleString() : "—"} <span className="font-normal text-slate-400">· {isKuboPool ? formatVolume(sellVolume24h) + " USD" : "—"}</span></p></div>
            <div><p className="text-[10px] font-semibold text-slate-400">TOTAL TRADES</p><p className="mt-1 text-sm font-bold text-[#F4F0E6]">{tradeCount.toLocaleString()}</p></div>
            <div><p className="text-[10px] font-semibold text-slate-400">QUOTE ASSET</p><p className="mt-1 text-sm font-bold text-[#F4F0E6]">{isKuboPool ? quoteAsset : "USD"}</p></div>
          </div>
          <div className="border-t border-white/10 px-5 py-3 text-[11px] text-slate-400">
            {isKuboPool ? "Candles use KuboFun’s verified pool history." : "Candles use Ekubo’s indexed market OHLC data. No external chart iframe or synthetic history."}
          </div>
        </>
    </section>
  );
}
