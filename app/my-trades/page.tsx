"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import TiltCard from "@/app/creator/TiltCard";
import { useWallet } from "@/app/components/WalletProvider";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import { norm, type Trade } from "@/lib/kubo/wallet-trades";
import Extras, { type Info } from "./Extras";

type Data = { trades: Trade[]; balances: Record<string, string>; incomplete: boolean };

const fmt = (v: number) => v.toLocaleString("en-US", { maximumSignificantDigits: 4 });

async function mapLimit<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      await task(item);
    }
  });
  await Promise.all(workers);
}
const box = "rounded-2xl border border-white/10 bg-[#17263A] p-4";
const button = "rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold";

export default function MyTradesPage() {
  const { account } = useWallet();
  const address = account?.address;
  const [data, setData] = useState<Data | null>(null);
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const [side, setSide] = useState("ALL");
  const [tab, setTab] = useState<"overview" | "holdings" | "history">("overview");
  const [days, setDays] = useState(0);
  const [search, setSearch] = useState("");
  const [nowSeconds, setNowSeconds] = useState(0);

  useEffect(() => {
    const updateNow = () => setNowSeconds(Date.now() / 1000);
    const timeout = window.setTimeout(updateNow, 0);
    const interval = window.setInterval(updateNow, 60_000);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, []);

  const load = useCallback(async () => {
    if (!address) return;
    setLoading(true); setError(""); setData(null);
    try {
      const get = async (query: string) => {
        const body = await fetch(query, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
        if (!body?.success) throw new Error(body?.error || "Your trades could not be loaded. Please try again.");
        return body;
      };
      const [list, launches] = await Promise.all(["/api/ekubo/tokens", "/api/launches"].map(get));
      const next: Record<string, Info> = {};
      for (const t of list.tokens ?? []) next[norm(t.address)] = { symbol: t.symbol, decimals: Number(t.decimals ?? 18), logo: t.logo_url, usd: Number(t.usd_price) || undefined };
      for (const l of launches.launches ?? []) next[norm(l.token)] = {
        ...next[norm(l.token)],
        symbol: l.symbol,
        decimals: 18,
        logo: l.logoUrl ?? next[norm(l.token)]?.logo,
        quoteSymbol: l.quoteSymbol === "STRK" || l.quoteSymbol === "USDC" ? l.quoteSymbol : undefined,
        usd: undefined,
        isKuboLaunch: true,
      };

      // 1. Find the wallet's transactions, 2. read them a few at a time.
      const base = `/api/my-trades?wallet=${address}`;
      // Trades read on earlier visits are shown straight away.
      const storageKey = `kubofun:trades:${norm(address)}`;
      let seen: Record<string, Trade | null> = {};
      try { seen = JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch { /* start fresh */ }
      const remember = (value: typeof seen) => {
        try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* storage full or blocked */ }
      };
      const saved = Object.values(seen).filter((t): t is Trade => !!t).sort((a, b) => b.time - a.time);
      if (saved.length) setData({ trades: saved, balances: {}, incomplete: false });
      const found = new Map<string, number>();
      let incomplete = false;
      setProgress("Finding your transactions…");
      await Promise.all(["out", "in"].map(async (dir) => {
        let cursor = "";
        let pages = 0;
        do {
          const page = await get(`${base}&dir=${dir}&cursor=${encodeURIComponent(cursor)}`);
          for (const [tx, block] of page.found) found.set(tx, block);
          cursor = page.cursor ?? "";
        } while (cursor && ++pages < 40);
        if (cursor) incomplete = true;
      }));
      const hashes = [...found].sort((a, b) => b[1] - a[1]).map(([tx]) => tx);
      if (hashes.length > 300) incomplete = true;
      const wanted = hashes.slice(0, 300);
      // Only transactions this browser has not read before are fetched.
      const unread = wanted.filter((tx) => !(tx in seen));
      const current = () => wanted.map((tx) => seen[tx]).filter((t): t is Trade => !!t).sort((a, b) => b.time - a.time);
      for (let i = 0; i < unread.length; i += 6) {
        setProgress(`Reading new transaction ${i + 1} of ${unread.length}…`);
        const batch = unread.slice(i, i + 6);
        const read: Trade[] = (await get(`${base}&tx=${batch.join(",")}`)).trades;
        for (const tx of batch) seen[tx] = read.find((t) => t.hash === tx) ?? null;
        remember(seen);
        setData({ trades: current(), balances: {}, incomplete });
      }
      const trades = current();
      const tokens = [...new Set(trades.map((t) => norm(t.token)))].slice(0, 20);
      const { balances } = await get(`${base}&balances=${tokens.join(",")}`);

      // Use the verified KuboFun factory pool for launch-token USD prices.
      // Only tokens in this wallet's trade history are queried; missing market
      // data remains unavailable instead of being estimated.
      const launchTokens = tokens.filter((token) =>
        next[token]?.isKuboLaunch &&
        next[token]?.quoteSymbol,
      );
      await mapLimit(launchTokens, 3, async (token) => {
        const tokenInfo = next[token];
        if (!tokenInfo?.quoteSymbol) return;
        try {
          const params = new URLSearchParams({
            token,
            quoteAsset: tokenInfo.quoteSymbol,
            summary: "1",
          });
          const response = await fetch(`/api/kubo/pool?${params.toString()}`, {
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
          });
          if (!response.ok) return;
          const pool = await response.json();
          const price = Number(pool?.currentPrice);
          if (pool?.success === true && Number.isFinite(price) && price > 0) {
            tokenInfo.usd = price;
          }
        } catch {
          // Price data is optional; keep the trade history available.
        }
      });

      setInfo(next);
      setData({ trades, balances, incomplete });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your trades could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [address]);
  useEffect(() => { void load(); }, [load]);

  const meta = (token: string): Info => {
    try { return info[norm(token)] ?? info[token] ?? { symbol: `${token.slice(0, 6)}…`, decimals: 18 }; }
    catch { return { symbol: `${token.slice(0, 6)}…`, decimals: 18 }; }
  };
  const units = (raw: string, token: string) => Number(raw) / 10 ** meta(token).decimals;
  const since = days ? nowSeconds - days * 86_400 : 0;
  const shown = (data?.trades ?? []).filter((t) => (side === "ALL" || t.side === side) && t.time >= since && meta(t.token).symbol.toLowerCase().includes(search.toLowerCase()));

  // Average-cost profit, per token and per money asset, oldest trade first.
  const positions = new Map<string, { token: string; quote: string; held: number; cost: number; realized: number; unknown: boolean }>();
  for (const t of [...(data?.trades ?? [])].reverse()) {
    const key = `${t.token}|${t.quote}`;
    const p = positions.get(key) ?? { token: t.token, quote: t.quote, held: 0, cost: 0, realized: 0, unknown: false };
    const amount = units(t.tokenAmount, t.token);
    const money = units(t.quoteAmount, t.quote);
    if (t.side === "BUY") { p.held += amount; p.cost += money; }
    else {
      const sold = Math.min(amount, p.held);
      const average = p.held ? p.cost / p.held : 0;
      if (amount > p.held * 1.000001) p.unknown = true;
      if (sold) p.realized += money * (sold / amount) - average * sold;
      p.held -= sold; p.cost -= average * sold;
    }
    positions.set(key, p);
  }

  function download() {
    const rows = [["Date", "Side", "Token", "Token amount", "Paid or received", "Currency", "Transaction"],
      ...shown.map((t) => [new Date(t.time * 1000).toISOString(), t.side, meta(t.token).symbol.replace(/[^\w ]/g, ""), units(t.tokenAmount, t.token), units(t.quoteAmount, t.quote), meta(t.quote).symbol, t.hash])];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" }));
    link.download = "kubofun-trades.csv";
    link.click();
  }

  const name = (token: string) => (
    <span className="inline-flex items-center gap-2 font-semibold">
      {meta(token).logo ? <img src={meta(token).logo} alt="" className="h-6 w-6 rounded-full object-cover" /> : null}
      {meta(token).symbol}<VerifiedBadge address={token} />
    </span>
  );

  return (
    <main className="kubofun-trade-page min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="!bg-transparent flex flex-wrap items-center gap-4 border-b border-white/10 pb-5">
          <Image src="/kubofun-logo-clear.png" alt="" width={64} height={64} unoptimized className="drop-shadow-[0_14px_14px_rgba(214,182,108,0.45)] motion-safe:animate-[trades-float_5s_ease-in-out_infinite]" />
          <div className="mr-auto"><h1 className="text-3xl font-bold tracking-tight">My Trades</h1><p className="mt-1 text-sm text-slate-400">Your swaps, holdings and results since KuboFun’s first launch.</p></div>
          {address && <button className={button} onClick={() => void load()} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>}
          <style>{`@keyframes trades-float { 0%,100% { transform: perspective(400px) rotateY(-14deg) translateY(0) } 50% { transform: perspective(400px) rotateY(14deg) translateY(-6px) } }`}</style>
        </header>
        {!address ? <p className={box}>Connect your wallet to see your trades.</p>
          : error ? <p className={box}>{error}</p>
          : !data ? <p className={box}>{loading ? progress || "Loading…" : "No trades found yet."}</p>
          : <>
            {loading && <p className={box}>{progress} Totals will change until it finishes.</p>}
            {data.incomplete && <p className={box}>Your history is very long, so older trades are left out. Totals and results may be incomplete.</p>}
            <div className="flex w-fit gap-1 rounded-xl border border-white/10 p-1">
              {([["overview", "Overview"], ["holdings", "Holdings"], ["history", "History"]] as const).map(([key, label]) => (
                <button key={key} type="button" onClick={() => setTab(key)} className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${tab === key ? "bg-[#D6B66C] text-[#101A2A] shadow-lg" : "text-slate-400"}`}>{label}</button>
              ))}
            </div>
            <div className={tab === "overview" ? "grid gap-4 sm:grid-cols-3" : "hidden"}>
              <TiltCard className="p-4"><p className="text-xs text-slate-400">Trades</p><p className="text-2xl font-bold">{data.trades.length}</p></TiltCard>
              {["BUY", "SELL"].map((s) => <TiltCard key={s} className="p-4"><p className="text-xs text-slate-400">{s === "BUY" ? "Total spent" : "Total received"}</p>
                {[...new Set(data.trades.filter((t) => t.side === s).map((t) => t.quote))].map((q) => <p key={q} className="text-lg font-bold">{fmt(data.trades.filter((t) => t.side === s && t.quote === q).reduce((sum, t) => sum + units(t.quoteAmount, q), 0))} {meta(q).symbol}</p>)}{!data.trades.some((t) => t.side === s) && <p className="text-lg font-bold">—</p>}</TiltCard>)}
            </div>
            <Extras trades={data.trades} balances={data.balances} info={info} tab={tab} />
            <section className={tab === "holdings" ? `${box} overflow-x-auto` : "hidden"}>
              <h2 className="font-semibold">Holdings and results</h2>
              <table className="mt-3 w-full min-w-[760px] text-sm">
                <thead className="text-left text-xs text-slate-400"><tr>{["Token", "You hold", "Value now", "Average buy", "Sold profit / loss", "Unsold profit / loss", ""].map((h, i) => <th key={i} className="py-2">{h}</th>)}</tr></thead>
                <tbody>{[...positions.values()].map((p) => {
                  const held = units(data.balances[p.token] ?? "0", p.token);
                  const usd = meta(p.token).usd;
                  const quoteUsd = meta(p.quote).usd;
                  // Tokens sent in or out by transfer have no known price.
                  const matches = p.held > 0 && Math.abs(held - p.held) <= p.held * 0.001;
                  const unsold = matches && usd && quoteUsd ? (held * usd) / quoteUsd - p.cost : null;
                  return <tr key={p.token + p.quote} className="border-t border-white/10">
                    <td className="py-3">{name(p.token)}</td>
                    <td>{fmt(held)}</td>
                    <td>{usd ? `$${fmt(held * usd)}` : "—"}</td>
                    <td>{p.held > 0 ? `${fmt(p.cost / p.held)} ${meta(p.quote).symbol}` : "—"}</td>
                    <td>{p.unknown ? "Unknown" : `${fmt(p.realized)} ${meta(p.quote).symbol}`}</td>
                    <td>{unsold == null ? "—" : `${fmt(unsold)} ${meta(p.quote).symbol}`}</td>
                    <td><Link className={button} href={`/token/${p.token}`}>Buy / Sell</Link></td>
                  </tr>;
                })}</tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500">Estimates only. Network fees are not included.</p>
            </section>
            <section className={tab === "history" ? `${box} overflow-x-auto` : "hidden"}>
              <div className="flex flex-wrap items-center gap-2">
                {["ALL", "BUY", "SELL"].map((s) => <button key={s} onClick={() => setSide(s)} className={`${button} ${side === s ? "bg-[#D6B66C] text-[#101A2A]" : ""}`}>{s === "ALL" ? "All" : s === "BUY" ? "Buys" : "Sells"}</button>)}
                <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${button} bg-transparent`}><option value={0}>All shown</option><option value={30}>30 days</option><option value={1}>Today (24h)</option><option value={7}>7 days</option></select>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search token" className={`${button} bg-transparent`} />
                <button className={`${button} ml-auto`} onClick={download} disabled={!shown.length}>Download spreadsheet</button>
              </div>
              {shown.length === 0 ? <p className="mt-4 text-sm text-slate-400">No trades to show. <Link className="underline" href="/swap">Trade KUBO</Link></p> :
                <table className="mt-3 w-full min-w-[760px] text-sm">
                  <thead className="text-left text-xs text-slate-400"><tr>{["Token", "Type", "Amount", "Paid / received", "Price", "Time", "Status"].map((h) => <th key={h} className="py-2">{h}</th>)}</tr></thead>
                  <tbody>{shown.map((t) => <tr key={t.hash} className="border-t border-white/10">
                    <td className="py-3">{name(t.token)}</td>
                    <td className={t.side === "BUY" ? "font-bold text-emerald-500" : "font-bold text-rose-500"}>{t.side}</td>
                    <td>{fmt(units(t.tokenAmount, t.token))}</td>
                    <td>{fmt(units(t.quoteAmount, t.quote))} {meta(t.quote).symbol}</td>
                    <td>{fmt(units(t.quoteAmount, t.quote) / units(t.tokenAmount, t.token))} {meta(t.quote).symbol}</td>
                    <td>{new Date(t.time * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
                    <td><a className="underline" target="_blank" rel="noreferrer" href={`https://voyager.online/tx/${t.hash}`}>Confirmed ↗</a></td>
                  </tr>)}</tbody>
                </table>}
            </section>
          </>}
      </div>
    </main>
  );
}
