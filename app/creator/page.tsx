"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWallet } from "../components/WalletProvider";

type Launch = {
  creator: string;
  token: string;
  sale: string;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: string;
  launchFeeStrk?: string;
  blockNumber: number;
  transactionHash: string;
  usd_price?: number | null;
  fdv_usd?: number | null;
  liquidity_strk?: number | null;
  liquidityUsd?: number | null;
  logoUrl?: string | null;
};

type Trade = {
  type: "buy" | "sell";
  trader: string;
  strkAmount?: string;
  grossStrkAmount?: string;
  tokenAmount?: string;
  fee: string;
  feeCurrency: "STRK" | "TOKEN";
  transactionHash: string;
  blockNumber: number;
  blockTimestamp?: number | null;
  strkUsdValue?: number | null;
};

type LaunchActivity = { launch: Launch; trades: Trade[]; volumeUsd: number | null; traders: number; buyFeesStrk: string; sellFeesToken: string };

function normalizeAddress(value: string) {
  try { return "0x" + BigInt(value).toString(16); } catch { return value.toLowerCase(); }
}

function rawUnits(value: string | undefined, decimals: number) {
  if (!value) return 0;
  try {
    const raw = BigInt(value);
    const unit = 10n ** BigInt(decimals);
    return Number(raw / unit) + Number(raw % unit) / Number(unit);
  } catch { return 0; }
}

function formatUnits(value: string | undefined, decimals: number, maxFraction = 6) {
  if (!value) return "0";
  try {
    const raw = BigInt(value);
    const base = 10n ** BigInt(decimals);
    const whole = raw / base;
    const fraction = (raw % base).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
    return fraction ? whole.toString() + "." + fraction : whole.toString();
  } catch { return "0"; }
}

function sumRaw(values: Array<string | undefined>) {
  return values.reduce((total, value) => {
    try { return total + BigInt(value || "0"); } catch { return total; }
  }, 0n).toString();
}

function usd(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 0.01 ? 6 : 2 });
}

function compact(value: number) {
  return new Intl.NumberFormat("en-US", { notation: value >= 10000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(value);
}

function short(value: string) {
  return value ? value.slice(0, 8) + "…" + value.slice(-5) : "Unknown";
}

function timeLabel(timestamp?: number | null) {
  if (!timestamp) return "Time unavailable";
  return new Date(timestamp * 1000).toLocaleString();
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5 shadow-sm">
    <p className="text-sm font-medium text-slate-400">{label}</p>
    <p className="mt-3 text-2xl font-bold tracking-tight text-[#F4F0E6] sm:text-3xl">{value}</p>
    <p className="mt-2 text-xs text-slate-400">{note}</p>
  </div>;
}

export default function CreatorDashboardPage() {
  const { account } = useWallet();
  const [launches, setLaunches] = useState<LaunchActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!account?.address) {
      setLaunches([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/launches", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data?.success || !Array.isArray(data.launches)) {
        throw new Error(data?.error || "Could not load confirmed launch data.");
      }
      const wallet = normalizeAddress(account.address);
      const mine = (data.launches as Launch[]).filter((launch) =>
        normalizeAddress(String(launch.creator || "")) === wallet
      );

      const activity: LaunchActivity[] = [];
      for (let offset = 0; offset < mine.length; offset += 5) {
        const batch = mine.slice(offset, offset + 5);
        const results = await Promise.all(batch.map(async (launch) => {
          try {
            const tradeResponse = await fetch(`/api/trades?sale=${encodeURIComponent(launch.sale)}`, { cache: "no-store" });
            const tradeData = await tradeResponse.json();
            const trades: Trade[] = tradeResponse.ok && tradeData?.success && Array.isArray(tradeData.trades) ? tradeData.trades : [];
            const priced = trades.filter((trade) => trade.strkUsdValue != null && Number.isFinite(trade.strkUsdValue));
            const volumeUsd = priced.length ? priced.reduce((sum, trade) => sum + Math.abs(Number(trade.strkUsdValue)), 0) : null;
            const traders = new Set(trades.map((trade) => normalizeAddress(String(trade.trader || ""))).filter(Boolean));
            return {
              launch,
              trades,
              volumeUsd,
              traders: traders.size,
              buyFeesStrk: sumRaw(trades.filter((trade) => trade.type === "buy" && trade.feeCurrency === "STRK").map((trade) => trade.fee)),
              sellFeesToken: sumRaw(trades.filter((trade) => trade.type === "sell" && trade.feeCurrency === "TOKEN").map((trade) => trade.fee)),
            };
          } catch {
            return { launch, trades: [], volumeUsd: null, traders: 0, buyFeesStrk: "0", sellFeesToken: "0" };
          }
        }));
        activity.push(...results);
      }
      setLaunches(activity);
      setUpdatedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Creator dashboard could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [account?.address]);

  useEffect(() => {
    if (account?.address) void loadDashboard();
    else setLaunches([]);
  }, [account?.address, loadDashboard]);

  useEffect(() => {
    if (!account?.address) return;
    const interval = window.setInterval(() => void loadDashboard(), 60000);
    return () => window.clearInterval(interval);
  }, [account?.address, loadDashboard]);

  const totals = useMemo(() => {
    const priced = launches.filter((item) => item.volumeUsd != null);
    const wallets = new Set<string>();
    for (const item of launches) for (const trade of item.trades) wallets.add(normalizeAddress(String(trade.trader || "")));
    return {
      volume: priced.length ? priced.reduce((sum, item) => sum + (item.volumeUsd || 0), 0) : null,
      trades: launches.reduce((sum, item) => sum + item.trades.length, 0),
      traders: wallets.size,
      liquidity: launches.reduce((sum, item) => sum + (Number(item.launch.liquidityUsd) || 0), 0),
      liquidityKnown: launches.some((item) => item.launch.liquidityUsd != null && Number.isFinite(Number(item.launch.liquidityUsd))),
      pricedLaunches: priced.length,
      launchFeesStrk: sumRaw(launches.map((item) => item.launch.launchFeeStrk)),
      buyFeesStrk: sumRaw(launches.map((item) => item.buyFeesStrk)),
    };
  }, [launches]);

  const recentTrades = useMemo(() => launches.flatMap((item) => item.trades.map((trade, index) => ({
    ...trade, launch: item.launch, rowKey: item.launch.sale + trade.transactionHash + index,
  }))).sort((a, b) => b.blockNumber - a.blockNumber).slice(0, 20), [launches]);

  return <main className="min-h-screen bg-[#F7F7F8] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">StarkLaunch · Creator tools</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Creator dashboard</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">Performance and on-chain activity for tokens launched by your connected wallet.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right text-xs text-slate-400">
            <p>{loading ? "Updating dashboard…" : updatedAt ? `Updated ${updatedAt.toLocaleTimeString()}` : "Live launch data"}</p>
            <p className="mt-1">Auto-refreshes every minute</p>
          </div>
          {account?.address && <button onClick={() => void loadDashboard()} disabled={loading} className="rounded-xl border border-white/15 bg-[#17263A] px-4 py-2.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-50">{loading ? "Refreshing…" : "Refresh"}</button>}
        </div>
      </div>

      {error && <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

      {!account?.address ? <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] px-6 py-16 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F3F4F6] text-2xl">◇</div>
        <h2 className="text-xl font-semibold">Connect your creator wallet</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">Connect the Starknet wallet used to launch your tokens. Your dashboard only shows launches whose on-chain creator address matches that wallet.</p>
      </section> : <>
        <section className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Your launches" value={loading ? "—" : compact(launches.length)} note="Factory-confirmed tokens created by this wallet" />
          <Stat label="Indexed trading volume" value={loading ? "—" : usd(totals.volume)} note={`${totals.pricedLaunches} of ${launches.length} launches have priced trade events`} />
          <Stat label="Confirmed trades" value={loading ? "—" : compact(totals.trades)} note="Indexed bonding-curve buy and sell events" />
          <Stat label="Unique traders" value={loading ? "—" : compact(totals.traders)} note="Distinct wallets trading your launches" />
        </section>
        <section className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-sm font-medium text-slate-400">Launch fees routed to treasury</p>
            <p className="mt-3 text-2xl font-bold tracking-tight">{formatUnits(totals.launchFeesStrk, 18)} STRK</p>
            <p className="mt-2 text-xs text-slate-400">Confirmed TokenLaunched event amounts</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-sm font-medium text-slate-400">Buy fees routed to treasury</p>
            <p className="mt-3 text-2xl font-bold tracking-tight">{formatUnits(totals.buyFeesStrk, 18)} STRK</p>
            <p className="mt-2 text-xs text-slate-400">Confirmed bonding-curve Bought event fees</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-sm font-semibold text-[#F4F0E6]">Creator fee earnings</p>
            <p className="mt-3 text-2xl font-bold tracking-tight">Not configured</p>
            <p className="mt-2 text-xs leading-5 text-slate-400">The deployed sale contract sends trading fees to the protocol treasury. It does not define a creator revenue share or creator withdrawal balance.</p>
          </div>
        </section>
        <section className="mt-4 rounded-2xl border border-white/10 bg-[#17263A] p-5">
          <h2 className="text-base font-bold">Sell fees received by treasury</h2>
          <p className="mt-1 text-xs text-slate-400">Sell fees are paid in each launched token, so they are reported separately and are not added together as if they were one currency.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {launches.filter((item) => BigInt(item.sellFeesToken || "0") > 0n).map((item) => (
              <div key={item.launch.token} className="rounded-xl bg-[#F7F7F8] p-3">
                <p className="truncate text-sm font-semibold">{item.launch.name} (${item.launch.symbol})</p>
                <p className="mt-1 text-lg font-bold">{formatUnits(item.sellFeesToken, item.launch.decimals)} {item.launch.symbol}</p>
              </div>
            ))}
            {!launches.some((item) => BigInt(item.sellFeesToken || "0") > 0n) && <p className="text-sm text-slate-400">No indexed sell-fee events for your launches yet.</p>}
          </div>
        </section>
        <section className="mt-4 grid gap-4 sm:grid-cols-2">
          <Stat label="Current curve liquidity" value={loading ? "—" : totals.liquidityKnown ? usd(totals.liquidity) : "Unavailable"} note="Combined live bonding-curve reserves · USD estimate" />
          <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
            <p className="text-sm font-medium text-slate-400">Connected creator wallet</p>
            <p className="mt-3 break-all font-mono text-sm font-semibold">{short(account.address)}</p>
            <p className="mt-2 text-xs text-slate-400">Creator identity is matched against the on-chain TokenLaunched event.</p>
          </div>
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-5">
            <div><h2 className="text-lg font-bold">Your tokens</h2><p className="mt-1 text-xs text-slate-400">Live reserve and indexed trading performance per launch</p></div>
            <span className="rounded-lg bg-[#F3F4F6] px-3 py-1.5 text-xs text-[#525252]">{launches.length} confirmed launches</span>
          </div>
          {loading && !launches.length ? <p className="p-10 text-center text-sm text-slate-400">Loading your launches and on-chain activity…</p>
            : launches.length ? <div className="divide-y divide-[#F0F0F1]">
              {launches.map(({ launch, trades, volumeUsd: tokenVolume, traders }) => <div key={launch.token} className="grid gap-4 p-5 md:grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(0,1fr))] md:items-center">
                <a href={`/token/${encodeURIComponent(launch.token)}`} className="flex min-w-0 items-center gap-3 hover:underline">
                  {launch.logoUrl ? <img src={launch.logoUrl} alt="" className="h-11 w-11 rounded-full object-cover" /> : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F3F4F6] text-sm font-bold">{launch.symbol?.slice(0, 1) || "?"}</span>}
                  <span className="min-w-0"><span className="block truncate text-sm font-semibold">{launch.name}</span><span className="text-xs text-slate-400">${launch.symbol} · {short(launch.token)}</span></span>
                </a>
                <div><p className="text-sm font-semibold">{usd(launch.fdv_usd)}</p><p className="mt-1 text-xs text-slate-400">Current FDV</p></div>
                <div><p className="text-sm font-semibold">{usd(launch.liquidityUsd)}</p><p className="mt-1 text-xs text-slate-400">{compact(Number(launch.liquidity_strk) || 0)} STRK liquidity</p></div>
                <div><p className="text-sm font-semibold">{usd(tokenVolume)}</p><p className="mt-1 text-xs text-slate-400">Indexed volume · {trades.length} trades</p></div>
                <div><p className="text-sm font-semibold">{compact(traders)}</p><p className="mt-1 text-xs text-slate-400">Unique traders</p></div>
              </div>)}</div>
              : <div className="px-6 py-16 text-center"><h3 className="text-lg font-semibold">No launches found for this wallet</h3><p className="mx-auto mt-2 max-w-lg text-sm text-slate-400">When this wallet creates a token through the StarkLaunch Factory, it will appear here with its live curve reserves and indexed trading activity.</p><a href="/#create-token" className="stark-primary-cta mt-5 inline-flex rounded-xl px-5 py-3 text-sm">Launch a Token</a></div>}
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
          <div className="border-b border-white/10 p-5"><h2 className="text-lg font-bold">Recent trades</h2><p className="mt-1 text-xs text-slate-400">Latest confirmed activity across your launches</p></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-[#FAFAFA] text-xs text-slate-400"><tr><th className="px-5 py-3 font-medium">Token</th><th className="px-5 py-3 font-medium">Side</th><th className="px-5 py-3 font-medium">Trader</th><th className="px-5 py-3 font-medium">STRK value</th><th className="px-5 py-3 font-medium">USD estimate</th><th className="px-5 py-3 font-medium">Time</th><th className="px-5 py-3 text-right font-medium">Transaction</th></tr></thead>
              <tbody className="divide-y divide-[#F0F0F1]">
                {recentTrades.map((trade) => <tr key={trade.rowKey} className="hover:bg-[#FAFAFA]">
                  <td className="px-5 py-3"><a href={`/token/${encodeURIComponent(trade.launch.token)}`} className="font-semibold hover:underline">{trade.launch.name}<span className="ml-1 text-xs font-normal text-slate-400">${trade.launch.symbol}</span></a></td>
                  <td className="px-5 py-3"><span className={`rounded-md px-2 py-1 text-xs font-semibold ${trade.type === "buy" ? "bg-[#F0FDF4] text-[#166534]" : "bg-[#FEF2F2] text-[#991B1B]"}`}>{trade.type.toUpperCase()}</span></td>
                  <td className="px-5 py-3 font-mono text-xs">{short(trade.trader)}</td>
                  <td className="px-5 py-3 tabular-nums">{compact(rawUnits(trade.strkAmount || trade.grossStrkAmount, 18))} STRK</td>
                  <td className="px-5 py-3 tabular-nums">{usd(trade.strkUsdValue)}</td>
                  <td className="px-5 py-3 text-xs text-slate-400">{timeLabel(trade.blockTimestamp)}</td>
                  <td className="px-5 py-3 text-right"><a href={`https://voyager.online/tx/${trade.transactionHash}`} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline underline-offset-2">View tx ↗</a></td>
                </tr>)}
                {!recentTrades.length && <tr><td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-400">{loading ? "Loading indexed trades…" : "No confirmed trades have been indexed for your launches yet."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <p className="mt-5 text-xs leading-5 text-slate-400">Trading volume and USD values are estimates based on indexed bonding-curve events and the latest available STRK/USD quote, not historical execution-time prices. Current liquidity and FDV are live reserve-derived estimates. Creator fee sharing is not configured in the deployed contracts. Sell fees are shown in their respective token denominations. External Ekubo swap fees and buyback balances are not included. Realised PnL is not calculated. It is analytics-only; no token or wallet actions are performed here.</p>
      </>}
    </div>
  </main>;
}
