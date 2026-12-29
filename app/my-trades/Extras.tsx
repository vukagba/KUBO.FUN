"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import { norm, type Trade } from "@/lib/kubo/wallet-trades";

export type Info = { symbol: string; decimals: number; logo?: string; usd?: number; quoteSymbol?: "STRK" | "USDC"; isKuboLaunch?: boolean };
type Props = { trades: Trade[]; balances: Record<string, string>; info: Record<string, Info>; tab: "overview" | "holdings" | "history" };
type Market = { price?: number; change?: number | null; latest: { side: string; quoteAmount: string; quoteSymbol?: string; timestamp: number; transactionHash: string }[] };

const fmt = (v: number) => v.toLocaleString("en-US", { maximumSignificantDigits: 4 });
const box = "rounded-2xl border border-white/10 bg-[#17263A] p-4";
const button = "rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold";
const WATCH_KEY = "kubofun:watchlist";

export default function Extras({ trades, balances, info, tab }: Props) {
  const only = (name: Props["tab"]) => (tab === name ? box : "hidden");
  const meta = (t: string): Info => info[t] ?? { symbol: `${t.slice(0, 6)}…`, decimals: 18 };
  const units = (raw: string, t: string) => Number(raw) / 10 ** meta(t).decimals;
  const [watch, setWatch] = useState<string[]>([]);
  const [markets, setMarkets] = useState<Record<string, Market>>({});
  const [alerts, setAlerts] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const [showAmount, setShowAmount] = useState(false);
  const opening = useRef<Record<string, number>>({});

  useEffect(() => {
    try { setWatch(JSON.parse(localStorage.getItem(WATCH_KEY) || "[]")); } catch { /* storage unavailable */ }
  }, []);
  function toggle(token: string) {
    const next = watch.includes(token) ? watch.filter((t) => t !== token) : [...watch, token].slice(-10);
    setWatch(next);
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  }

  const held = Object.keys(balances).filter((t) => BigInt(balances[t]) > 0n);
  const followed = [...new Set([...held, ...watch])].slice(0, 6);
  const followedKey = followed.join(",");

  // Prices and latest trades, refreshed once a minute while the page is open.
  useEffect(() => {
    let stopped = false;
    async function refresh() {
      for (const token of followedKey.split(",").filter(Boolean)) {
        const q = `token=${token}&quoteAsset=STRK`;
        const [pool, feed] = await Promise.all([`/api/kubo/pool?${q}&interval=900`, `/api/trades?${q}`].map((u) => fetch(u, { cache: "no-store" }).then((r) => r.json()).catch(() => null)));
        if (stopped) return;
        const price = Number(pool?.currentPrice) || undefined;
        if (price) {
          const start = (opening.current[token] ??= price);
          const move = (price / start - 1) * 100;
          if (Math.abs(move) >= 10) {
            opening.current[token] = price;
            setAlerts((a) => [`${info[token]?.symbol ?? token.slice(0, 6)} is ${move > 0 ? "up" : "down"} ${Math.abs(move).toFixed(0)}%`, ...a].slice(0, 3));
          }
        }
        setMarkets((m) => ({ ...m, [token]: { price, change: pool?.priceChange24h ?? null, latest: feed?.trades?.slice(0, 3) ?? [] } }));
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [followedKey, info]);

  const value = (t: string) => units(balances[t] ?? "0", t) * (markets[t]?.price ?? meta(t).usd ?? 0);
  const total = held.reduce((sum, t) => sum + value(t), 0);
  const today = held.reduce((sum, t) => {
    const change = markets[t]?.change;
    return change == null ? sum : sum + value(t) - value(t) / (1 + change / 100);
  }, 0);
  const covered = held.filter((t) => markets[t]?.change != null).length;

  // Profit of each sale against the average buy price (STRK trades only).
  const lots: Record<string, { amount: number; cost: number }> = {};
  const sales: { token: string; profit: number; percent: number }[] = [];
  for (const t of [...trades].reverse()) {
    if (meta(t.quote).symbol !== "STRK") continue;
    const lot = (lots[t.token] ??= { amount: 0, cost: 0 });
    const amount = units(t.tokenAmount, t.token), money = units(t.quoteAmount, t.quote);
    if (t.side === "BUY") { lot.amount += amount; lot.cost += money; continue; }
    const sold = Math.min(amount, lot.amount);
    if (!sold) continue;
    const cost = (lot.cost / lot.amount) * sold;
    const profit = money * (sold / amount) - cost;
    sales.push({ token: t.token, profit, percent: (profit / cost) * 100 });
    lot.amount -= sold; lot.cost -= cost;
  }
  let running = 0;
  const line = [0, ...sales.map((s) => (running += s.profit))];
  const low = Math.min(...line), span = Math.max(...line) - low || 1;
  const points = line.map((v, i) => `${(i / Math.max(line.length - 1, 1)) * 300},${75 - ((v - low) / span) * 70}`).join(" ");
  const ranked = [...sales].sort((a, b) => b.profit - a.profit);
  const badges = [trades.length > 0 && "First trade", trades.length >= 10 && "10 trades", trades.some((t) => meta(t.token).symbol === "KUBO" && t.side === "BUY") && "KUBO buyer", sales.some((s) => s.profit > 0) && "Profit taker"].filter(Boolean);

  function shareCard() {
    const token = pick || sales[0]?.token || held[0];
    if (!token) return;
    const mine = sales.filter((s) => s.token === token);
    const profit = mine.reduce((sum, s) => sum + s.profit, 0);
    const canvas = document.createElement("canvas");
    canvas.width = 1200; canvas.height = 630;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#101A2A"; c.fillRect(0, 0, 1200, 630);
    c.fillStyle = "#D6B66C"; c.font = "bold 56px sans-serif"; c.fillText("KUBOFUN", 80, 120);
    c.fillStyle = "#F4F0E6"; c.font = "bold 110px sans-serif"; c.fillText(meta(token).symbol.slice(0, 12), 80, 300);
    c.font = "bold 64px sans-serif";
    c.fillText(mine.length ? `${profit >= 0 ? "Gain" : "Loss"} on sales: ${(mine.reduce((s, x) => s + x.percent, 0) / mine.length).toFixed(1)}% average` : "I trade this on KUBOFUN", 80, 410);
    if (showAmount && mine.length) c.fillText(`${fmt(profit)} STRK`, 80, 500);
    c.font = "32px sans-serif"; c.fillText("kubo-fun.vercel.app · estimate, fees not included", 80, 580);
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = "kubofun-result.png";
    link.click();
  }

  const choices = [...new Set([...held, ...trades.map((t) => t.token), ...Object.keys(info).filter((t) => meta(t).symbol === "KUBO")])];
  const name = (t: string) => <>{meta(t).symbol}<VerifiedBadge address={t} /></>;

  return (
    <div className="space-y-5">
      {alerts.map((a, i) => <p key={i} className="rounded-xl border border-[#D6B66C] p-3 text-sm font-semibold">🔔 {a} since you opened this page</p>)}
      <div className="grid gap-3 md:grid-cols-2">
        <div className={only("overview")}>
          <p className="text-xs text-slate-400">Portfolio value (tokens traded here)</p>
          <p className="text-5xl font-extrabold tracking-tight text-[#B58A3B]">${fmt(total)}</p>
          <p className={today < 0 ? "text-rose-500" : "text-emerald-500"}>{covered ? `${today >= 0 ? "+" : "−"}$${fmt(Math.abs(today))} in 24h (${covered} of ${held.length} tokens)` : "24h change not available yet"}</p>
        </div>
        <div className={only("overview")}>
          <p className="text-xs text-slate-400">Profit from sales over time (STRK)</p>
          {sales.length ? <><svg viewBox="0 0 300 80" className="mt-2 w-full"><polyline points={points} fill="none" stroke="#D6B66C" strokeWidth="2.5" /></svg><p className="text-sm font-bold">{fmt(running)} STRK</p></> : <p className="mt-3 text-sm text-slate-400">Appears after your first sale.</p>}
        </div>
        <div className={only("holdings")}>
          <p className="font-semibold">Quick sell</p>
          {held.length === 0 && <p className="text-sm text-slate-400">Nothing to sell yet.</p>}
          {held.map((t) => <div key={t} className="mt-2 flex items-center gap-2 text-sm"><span className="mr-auto">{name(t)}</span>{[25, 50, 100].map((p) => <Link key={p} className={button} href={`/swap?sell=${t}&pct=${p}`}>{p}%</Link>)}</div>)}
        </div>
        <div className={only("overview")}>
          <p className="font-semibold">Your record</p>
          <p className="mt-2 text-sm">Best sale: {ranked.length ? <>{name(ranked[0].token)} {fmt(ranked[0].profit)} STRK</> : "—"}</p>
          <p className="text-sm">Worst sale: {ranked.length ? <>{name(ranked[ranked.length - 1].token)} {fmt(ranked[ranked.length - 1].profit)} STRK</> : "—"}</p>
          <p className="text-sm">Total trades: {trades.length}</p>
          <div className="mt-2 flex flex-wrap gap-2">{badges.map((b) => <span key={String(b)} className="rounded-full border border-[#D6B66C] px-2 py-0.5 text-xs">🏅 {b}</span>)}</div>
        </div>
        <div className={only("holdings")}>
          <p className="font-semibold">Watchlist and live trades</p>
          <select value="" onChange={(e) => e.target.value && toggle(e.target.value)} className={`${button} mt-2 bg-transparent`}>
            <option value="">+ Watch or remove a token</option>
            {Object.keys(info).slice(0, 200).map((t) => <option key={t} value={t}>{watch.includes(t) ? "✓ " : ""}{meta(t).symbol}</option>)}
          </select>
          {followed.map((t) => <div key={t} className="mt-3 text-sm"><Link href={`/token/${norm(t)}`} className="font-semibold">{name(t)}</Link> {markets[t]?.price ? `$${fmt(markets[t].price!)}` : ""}
            {markets[t]?.latest.map((x) => <p key={x.transactionHash} className="text-xs text-slate-400">{x.side} · {x.quoteAmount} {x.quoteSymbol ?? "STRK"} · {new Date(x.timestamp * 1000).toLocaleTimeString("en-GB", { timeStyle: "short" })}</p>)}</div>)}
        </div>
        <div className={only("overview")}>
          <p className="font-semibold">Share card</p>
          <select value={pick} onChange={(e) => setPick(e.target.value)} className={`${button} mt-2 bg-transparent`}>{choices.map((t) => <option key={t} value={t}>{meta(t).symbol}</option>)}</select>
          <label className="mt-2 block text-sm"><input type="checkbox" checked={showAmount} onChange={(e) => setShowAmount(e.target.checked)} /> Show STRK amount</label>
          <button className={`${button} mt-3`} onClick={shareCard}>Download picture</button>
        </div>
      </div>
    </div>
  );
}
