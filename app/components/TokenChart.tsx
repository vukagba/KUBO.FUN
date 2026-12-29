"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  createSeriesMarkers,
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
  error?: string;
};

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumSignificantDigits: 8,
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
}: {
  tokenAddress: string;
  quoteAsset?: "STRK" | "USDC" | null;
}) {
  const [interval, setInterval] = useState<number>(300);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [verifiedTrades, setVerifiedTrades] = useState<Array<{ timestamp: number; side: "BUY" | "SELL"; trader: string | null; transactionHash: string }>>([]);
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
  const [loading, setLoading] = useState(Boolean(quoteAsset));
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [dexPairAddress, setDexPairAddress] = useState("");
  const [dexPairLoading, setDexPairLoading] = useState(!quoteAsset);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<any>(null);
  const markersRef = useRef<ReturnType<typeof createSeriesMarkers> | null>(null);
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

        const nextCandles = Array.isArray(result.candles) ? result.candles : [];
        const nextHistoryError = result.historyError || "";
        // Keep the last good chart during a temporary OHLC provider failure.
        if (!nextHistoryError || nextCandles.length > 0) setCandles(nextCandles);
        setHistoryError(nextHistoryError);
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
          setError(err instanceof Error ? err.message : "Could not load Ekubo chart data.");
        }
      } finally {
        if (!cancelled && firstLoad) {
          setLoading(false);
          firstLoad = false;
        }
      }
    }

    void loadCandles();
    const refresh = window.setInterval(() => void loadCandles(), 15000);

    return () => {
      cancelled = true;
      window.clearInterval(refresh);
    };
  }, [isDirectToken, isKuboPool, tokenAddress, quoteAsset, interval]);

  useEffect(() => {
    if (!isDirectToken) { setVerifiedTrades([]); return; }
    let cancelled = false;
    async function loadVerifiedTrades() {
      try {
        const params = new URLSearchParams({ token: tokenAddress, quoteAsset: quoteAsset ?? "STRK", limit: "30" });
        const response = await fetch("/api/trades?" + params.toString(), { cache: "no-store" });
        const result = await response.json();
        if (!cancelled && response.ok && result?.success && Array.isArray(result.trades)) {
          setVerifiedTrades(result.trades.filter((trade: any) => Number.isFinite(Number(trade.timestamp)) && Number(trade.timestamp) > 0 && (trade.side === "BUY" || trade.side === "SELL")));
        }
      } catch { if (!cancelled) setVerifiedTrades([]); }
    }
    void loadVerifiedTrades();
    const refresh = window.setInterval(() => void loadVerifiedTrades(), 30000);
    return () => { cancelled = true; window.clearInterval(refresh); };
  }, [isDirectToken, tokenAddress, quoteAsset]);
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
    markersRef.current = createSeriesMarkers(candleSeries, []);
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
      markersRef.current = null;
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
    const candleTimes = candles.map((candle) => candle.time).sort((a, b) => a - b);
    const markers = verifiedTrades.flatMap((trade) => {
      const tradeTime = Math.floor(trade.timestamp / interval) * interval;
      let matched = 0;
      for (const candleTime of candleTimes) { if (candleTime > tradeTime) break; matched = candleTime; }
      if (!matched) return [];
      const wallet = trade.trader ? trade.trader.slice(0, 6) + "…" + trade.trader.slice(-4) : "wallet unavailable";
      return [{
        time: matched as UTCTimestamp,
        position: trade.side === "BUY" ? "belowBar" as const : "aboveBar" as const,
        color: trade.side === "BUY" ? "#16a34a" : "#dc2626",
        shape: trade.side === "BUY" ? "arrowUp" as const : "arrowDown" as const,
        text: trade.side + " " + wallet,
        size: 1,
      }];
    });
    markersRef.current?.setMarkers(markers);
    chartRef.current?.timeScale().fitContent();
  }, [candles, isDirectToken, verifiedTrades, interval]);

  const latestCandle = candles.length ? candles[candles.length - 1] : null;
  const activeCandle = selectedCandle ?? latestCandle;
  const candleChange = activeCandle && activeCandle.open > 0
    ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100
    : null;

  const formatVolume = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
  const formatPercent = (value: number | null) => value == null ? "—" : (value >= 0 ? "+" : "") + value.toFixed(2) + "%";

  const latestLabel = useMemo(
    () => currentPrice == null ? "Waiting for first trade" : isKuboPool ? `${formatPrice(currentPrice)}` : `${formatPrice(currentPrice)} STRK`,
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
            <p className="text-xs text-slate-400">Latest trade price</p>
            <p className="mt-1 text-lg font-bold text-[#F4F0E6]">{latestLabel}</p>
          </div>
        )}
      </div>

      {isDirectToken ? (
        <>
          {latestCandle && (
            <div className="grid grid-cols-2 gap-px border-b border-white/10 bg-[#17263A] sm:grid-cols-4 lg:grid-cols-7">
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

          {historyError && !error && (
            <div className="border-b border-amber-500/20 bg-amber-500/5 px-5 py-3 text-xs text-amber-200">
              Live pool price is available, but historical candles could not refresh: {historyError}
            </div>
          )}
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
              <p className="text-sm font-semibold text-[#F4F0E6]">No indexed trades yet</p>
              <p className="max-w-lg text-xs text-slate-400">The chart will draw automatically after the first on-chain buy or sell. No synthetic price history is displayed.</p>
            </div>
          ) : (
            <div className="relative">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101A2A] px-4 py-2 text-[11px] text-slate-400">
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-600/60" />Volume ({isKuboPool ? "USD" : "STRK"})</span>
                <span>{activeCandle ? `${formatRelativeTime(activeCandle.time)} · ${activeCandle.trades} trades` : "Move over a candle for its details"}</span>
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
            {isKuboPool ? "Current price and pool statistics use the verified KuboFun 1% pool. Historical OHLC candles come from Ekubo pair-level history and may include other pools for the same pair." : "Market chart data is supplied by DEX Screener."}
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
