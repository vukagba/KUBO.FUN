"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  clearWatchlist,
  getWatchlist,
  markWatchlistAlert,
  removeFromWatchlist,
  WATCHLIST_UPDATED_EVENT,
  type WatchlistItem,
} from "@/lib/kubo/watchlist";

type MarketToken = {
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
  logo_url?: string | null;
  usd_price?: number | null;
  fdv_usd?: number | null;
  market_cap_usd?: number | null;
  volume24hUsd?: number;
  liquidityUsd?: number;
  change24h?: number | null;
};

function money(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 }).format(value);
}

function shortAddress(value: string) {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

export default function WatchlistPage() {
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [markets, setMarkets] = useState<MarketToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [alertMessage, setAlertMessage] = useState("");
  const previousMarketsRef = useRef<MarketToken[]>([]);

  const syncWatchlist = useCallback(() => setItems(getWatchlist()), []);

  useEffect(() => {
    syncWatchlist();
    setNotificationsEnabled(
      window.localStorage.getItem("kubofun:watchlist:notifications") === "enabled" &&
      typeof Notification !== "undefined" && Notification.permission === "granted",
    );
    window.addEventListener("storage", syncWatchlist);
    window.addEventListener(WATCHLIST_UPDATED_EVENT, syncWatchlist);
    return () => {
      window.removeEventListener("storage", syncWatchlist);
      window.removeEventListener(WATCHLIST_UPDATED_EVENT, syncWatchlist);
    };
  }, [syncWatchlist]);

  useEffect(() => {
    let active = true;
    void (async () => {
      setRefreshing(true);
      setError("");
      try {
        const response = await fetch("/api/markets", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok || !data?.success || !Array.isArray(data.tokens)) {
          throw new Error(data?.error || "Market data is temporarily unavailable.");
        }
        if (active) {
          const nextMarkets = data.tokens as MarketToken[];
          const previousByAddress = new Map(previousMarketsRef.current.map((token) => [token.address.toLowerCase(), token]));
          if (notificationsEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
            const latestByAddress = new Map(nextMarkets.map((token) => [token.address.toLowerCase(), token]));
            const now = Date.now();
            for (const saved of getWatchlist()) {
              const previous = previousByAddress.get(saved.address.toLowerCase());
              const current = latestByAddress.get(saved.address.toLowerCase());
              if (previous?.change24h == null || current?.change24h == null) continue;
              const crossedUp = previous.change24h < 10 && current.change24h >= 10;
              const crossedDown = previous.change24h > -10 && current.change24h <= -10;
              if (!crossedUp && !crossedDown) continue;
              if (saved.lastAlertAt && now - saved.lastAlertAt < 12 * 60 * 60 * 1000) continue;
              const direction = current.change24h >= 10 ? "up" : "down";
              const movement = (current.change24h > 0 ? "+" : "") + current.change24h.toFixed(2) + "%";
              new Notification(current.symbol + " is moving " + direction, {
                body: current.name + " crossed " + movement + " over 24 hours on Starknet.",
                icon: "/kubofun-logo-clear.png",
              });
              markWatchlistAlert(saved.address, now);
            }
          }
          previousMarketsRef.current = nextMarkets;
          setMarkets(nextMarkets);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Market data is temporarily unavailable.");
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
    return () => { active = false; };

  }, [refreshKey, notificationsEnabled]);

  useEffect(() => {
    if (!notificationsEnabled) return;
    const timer = window.setInterval(() => setRefreshKey((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [notificationsEnabled]);

  async function togglePriceAlerts() {
    if (notificationsEnabled) {
      window.localStorage.setItem("kubofun:watchlist:notifications", "disabled");
      setNotificationsEnabled(false);
      setAlertMessage("Price alerts are paused.");
      return;
    }
    if (typeof Notification === "undefined") {
      setAlertMessage("This browser does not support notifications.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setAlertMessage("Notifications were not enabled. You can change this in your browser settings.");
      return;
    }
    window.localStorage.setItem("kubofun:watchlist:notifications", "enabled");
    setNotificationsEnabled(true);
    setAlertMessage("Price alerts enabled while this watchlist page remains open.");
  }

  const rows = useMemo(() => {
    const byAddress = new Map(markets.map((token) => [token.address.toLowerCase(), token]));
    return items.map((item) => ({ saved: item, market: byAddress.get(item.address.toLowerCase()) ?? null }));
  }, [items, markets]);

  return (
    <main className="kubofun-theme-page min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Your saved markets</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Watchlist</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-400">Keep an eye on tokens you care about. Your watchlist is saved in this browser and does not require a wallet connection.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {items.length > 0 && <button type="button" onClick={togglePriceAlerts} className={notificationsEnabled ? "rounded-xl border border-emerald-400/40 px-4 py-2.5 text-sm font-semibold text-emerald-300" : "rounded-xl border border-white/15 bg-[#17263A] px-4 py-2.5 text-sm font-semibold"}>{notificationsEnabled ? "Disable price alerts" : "Enable price alerts"}</button>}
            <button type="button" onClick={() => setRefreshKey((value) => value + 1)} disabled={refreshing} className="rounded-xl border border-white/15 bg-[#17263A] px-4 py-2.5 text-sm font-semibold disabled:opacity-50">{refreshing ? "Refreshing…" : "Refresh markets"}</button>
            {items.length > 0 && <button type="button" onClick={clearWatchlist} className="rounded-xl border border-rose-400/30 px-4 py-2.5 text-sm font-semibold text-rose-300 hover:bg-rose-400/10">Clear all</button>}
          </div>
        </header>

        {alertMessage && <p role="status" className="mb-4 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-sm text-emerald-200">{alertMessage}</p>}
        {error && <p role="status" className="mb-5 rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 text-sm text-amber-200">{error}</p>}

        {items.length === 0 ? (
          <section className="rounded-2xl border border-white/10 bg-[#17263A] px-6 py-16 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#17263A] text-2xl text-[#D6B66C]">☆</div>
            <h2 className="text-xl font-semibold">Your watchlist is empty</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">Open any token page and select “Add to watchlist” to save it here.</p>
            <Link href="/markets" className="mt-5 inline-flex rounded-xl bg-[#D6B66C] px-4 py-2.5 text-sm font-bold text-[#101A2A]">Explore markets</Link>
          </section>
        ) : loading ? (
          <p className="py-12 text-center text-sm text-slate-400">Loading your saved markets…</p>
        ) : (
          <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
            <div className="hidden grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_1fr_auto] gap-4 border-b border-white/10 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 md:grid">
              <span>Token</span><span>Price</span><span>24h</span><span>24h volume</span><span>Liquidity</span><span />
            </div>
            {rows.map(({ saved, market }) => {
              const name = market?.name || saved.name;
              const symbol = market?.symbol || saved.symbol;
              const change = market?.change24h;
              return (
                <div key={saved.address} className="grid grid-cols-1 gap-3 border-b border-white/10 px-4 py-4 last:border-0 hover:bg-white/[0.03] md:grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_1fr_auto] md:items-center md:gap-4 md:px-5">
                  <Link href={`/token/${encodeURIComponent(saved.address)}`} className="flex min-w-0 items-center gap-3">
                    {market?.logo_url || saved.logoUrl ? <img src={market?.logo_url || saved.logoUrl || ""} alt="" className="h-10 w-10 shrink-0 rounded-full border border-white/10 object-cover" /> : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#17263A] font-bold">{symbol.slice(0, 1)}</span>}
                    <span className="min-w-0"><span className="block truncate text-sm font-semibold">{name}</span><span className="block text-xs text-slate-400">{symbol} · {shortAddress(saved.address)}</span></span>
                  </Link>
                  <span className="text-sm tabular-nums md:text-left">{market?.usd_price ? money(market.usd_price) : "Price unavailable"}</span>
                  <span className={`text-sm font-semibold tabular-nums ${change == null ? "text-slate-400" : change < 0 ? "text-rose-400" : "text-emerald-400"}`}>{change == null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`}</span>
                  <span className="text-sm tabular-nums">{money(market?.volume24hUsd)}</span>
                  <span className="text-sm tabular-nums">{money(market?.liquidityUsd)}</span>
                  <div className="flex items-center gap-2">
                    <Link href={`/swap?tokenIn=${encodeURIComponent(saved.address)}&tokenName=${encodeURIComponent(name)}&tokenSymbol=${encodeURIComponent(symbol)}&tokenDecimals=${market?.decimals ?? 18}`} className="rounded-lg border border-[#D6B66C]/40 px-3 py-2 text-xs font-semibold text-[#D6B66C] hover:bg-[#D6B66C]/10">Swap</Link>
                    <button type="button" onClick={() => removeFromWatchlist(saved.address)} aria-label={`Remove ${symbol} from watchlist`} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:bg-white/5">Remove</button>
                  </div>
                </div>
              );
            })}
          </section>
        )}
        <p className="mt-4 text-xs leading-5 text-slate-400">Market prices and liquidity are estimates from connected Starknet data providers. Price alerts notify when a watched token crosses +10% or −10% 24-hour movement; alerts run only while this page is open. Tokens without current provider data remain saved with their name and contract address.</p>
      </div>
    </main>
  );
}
