"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Token = {
  address: string;
  name: string;
  symbol: string;
  logo_url?: string | null;
  usd_price?: number | null;
  fdv_usd?: number | null;
  volume24hUsd?: number;
  liquidityUsd?: number;
  sources?: string[];
};
type SourceInfo = { name: string; description: string };
const SOURCES: Record<string, SourceInfo> = {
  ekubo: { name: "Ekubo", description: "Tokens discovered through Ekubo's Starknet token registry and market activity feed." },
  "dex-screener": { name: "DEX Screener", description: "Tokens discovered or enriched through DEX Screener's Starknet discovery and pair feeds." },
  launchy: { name: "Launchy", description: "Tokens listed in Launchy's Starknet token catalogue." },
};

function money(value?: number | null) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 }).format(value);
}

export default function SourcePage() {
  const params = useParams<{ source: string }>();
  const source = String(params.source || "").toLowerCase();
  const info = SOURCES[source];
  const [tokens, setTokens] = useState<Token[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!info) return;
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/markets", { cache: "no-store" });
        const payload: unknown = await response.json();
        if (!response.ok || !payload || typeof payload !== "object") throw new Error("Unable to load source feed.");
        const data = payload as { success?: boolean; tokens?: Token[]; error?: string };
        if (!data.success || !Array.isArray(data.tokens)) throw new Error(data.error || "Unable to load source feed.");
        const rows = data.tokens.filter((token) => (token.sources || []).some((name) => name.toLowerCase() === info.name.toLowerCase()));
        if (active) setTokens(rows.sort((a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0)));
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Unable to load source feed.");
      } finally {
        if (active) setLoading(false);
      }
    }
    const initial = window.setTimeout(() => void load(), 0);
    return () => { active = false; window.clearTimeout(initial); };
  }, [info]);

  if (!info) return <main className="min-h-screen bg-[#101A2A] p-8 text-[#F4F0E6]"><h1 className="text-2xl font-semibold">Source not found</h1><Link href="/markets" className="mt-4 inline-block text-sm underline">Back to Markets</Link></main>;

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <Link href="/markets" className="text-sm text-slate-400 hover:text-white">← All Markets</Link>
        <header className="mt-6 flex flex-col gap-4 border-b border-white/10 pb-7 sm:flex-row sm:items-end sm:justify-between">
          <div><p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-slate-400">Starknet source feed</p><h1 className="text-3xl font-semibold sm:text-4xl">{info.name}</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">{info.description}</p></div>
          <div className="rounded-xl border border-white/10 bg-[#17263A] px-4 py-3 text-sm"><span className="text-slate-400">Indexed tokens</span><strong className="ml-3">{tokens.length.toLocaleString()}</strong></div>
        </header>
        <nav className="mt-5 flex flex-wrap gap-2">
          {Object.entries(SOURCES).map(([key, value]) => <Link key={key} href={"/markets/sources/" + key} className={"rounded-full border px-3 py-1.5 text-xs font-medium " + (key === source ? "border-[#D8B66C] bg-[#D8B66C] text-[#101A2A]" : "border-white/15 bg-[#17263A] hover:bg-white/10")}>{value.name}</Link>)}
        </nav>
        <section className="mt-6 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
          <div className="hidden grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_1fr] gap-4 border-b border-white/10 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 md:grid"><span>Token</span><span>Price</span><span>FDV</span><span>24h volume</span><span>Liquidity</span></div>
          {loading ? <p className="px-5 py-16 text-center text-sm text-slate-400">Loading {info.name} feed…</p> : error ? <p className="px-5 py-16 text-center text-sm text-slate-400">{error}</p> : tokens.length === 0 ? <p className="px-5 py-16 text-center text-sm text-slate-400">No tokens from this source are currently available.</p> : tokens.map((token) => (
            <Link key={token.address} href={"/token/" + encodeURIComponent(token.address)} className="grid grid-cols-1 gap-2 border-b border-white/10 px-4 py-4 last:border-0 hover:bg-white/5 md:grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_1fr] md:items-center md:gap-4 md:px-5">
              <div className="flex min-w-0 items-center gap-3">{token.logo_url ? <img src={token.logo_url} alt="" className="h-9 w-9 rounded-full border border-white/10 object-cover" /> : <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5 font-semibold">{token.symbol.slice(0, 1)}</div>}<div className="min-w-0"><p className="truncate text-sm font-semibold">{token.name}</p><p className="text-xs text-slate-400">{token.symbol}</p></div></div>
              <span className="text-sm">{token.usd_price ? "$" + token.usd_price.toPrecision(5) : "—"}</span><span className="text-sm">{money(token.fdv_usd)}</span><span className="text-sm">{money(token.volume24hUsd)}</span><span className="text-sm">{money(token.liquidityUsd)}</span>
            </Link>
          ))}
        </section>
        <p className="mt-4 text-xs leading-5 text-slate-400">A token may appear in more than one feed. Attribution reflects the providers currently reporting that token; individual providers may not supply every market metric.</p>
      </div>
    </main>
  );
}
