"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import TokenLogo from "@/app/components/TokenLogo";

type Token = { address:string; name:string; symbol:string; logo_url?:string|null; usd_price?:number|null; fdv_usd?:number|null; volume24hUsd?:number; liquidityUsd?:number; sources?:string[] };
const SOURCES: Record<string,{name:string;description:string}> = {
  ekubo:{name:"Ekubo",description:"Tokens discovered through Ekubo's Starknet token registry and market activity feed."},
  "dex-screener":{name:"DEX Screener",description:"Tokens discovered or enriched through DEX Screener's Starknet discovery and pair feeds."},
  launchy:{name:"Launchy",description:"Tokens listed in Launchy's Starknet token catalogue."}
};
function money(v?:number|null){if(!v||!Number.isFinite(v))return "—";return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:2}).format(v);}
export default function SourcePage(){
 const params=useParams<{source:string}>(); const source=String(params.source||"").toLowerCase(); const info=SOURCES[source];
 const [tokens,setTokens]=useState<Token[]>([]); const [loading,setLoading]=useState(true); const [error,setError]=useState("");
 useEffect(()=>{let active=true; async function load(){try{const r=await fetch("/api/markets",{cache:"no-store"});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.error||"Unable to load source feed.");const rows=(Array.isArray(d.tokens)?d.tokens:[]).filter((t:Token)=>(t.sources||[]).some(s=>s.toLowerCase()===info.name.toLowerCase()));if(active)setTokens(rows.sort((a:Token,b:Token)=>(b.volume24hUsd||0)-(a.volume24hUsd||0)));}catch(e){if(active)setError(e instanceof Error?e.message:"Unable to load source feed.");}finally{if(active)setLoading(false);}} if(info)load();else setLoading(false);return()=>{active=false;};},[source]);
 if(!info)return <main className="min-h-screen p-8"><h1 className="text-2xl font-semibold">Source not found</h1><a href="/markets">Back to Markets</a></main>;
 return <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-10"><div className="mx-auto max-w-7xl">
 <a href="/markets" className="text-sm text-[#6B7280] hover:text-black">← All Markets</a>
 <header className="mt-6 flex flex-col gap-4 border-b border-white/10 pb-7 sm:flex-row sm:items-end sm:justify-between"><div><p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-slate-400">Starknet source feed</p><h1 className="text-3xl font-semibold sm:text-4xl">{info.name}</h1><p className="mt-2 max-w-2xl text-sm text-[#6B7280]">{info.description}</p></div><div className="rounded-xl border border-white/10 bg-[#17263A] px-4 py-3 text-sm"><span className="text-slate-400">Indexed tokens</span><strong className="ml-3">{tokens.length.toLocaleString()}</strong></div></header>
 <nav className="mt-5 flex flex-wrap gap-2">{Object.entries(SOURCES).map(([key,value])=><a key={key} href={"/markets/sources/"+key} className={"rounded-full border px-3 py-1.5 text-xs font-medium "+(key===source?"border-[#15171A] bg-[#D8B66C] text-[#101A2A]":"border-white/15 bg-[#17263A] hover:bg-white/10")}>{value.name}</a>)}</nav>
 <section className="mt-6 overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]"><div className="hidden grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_1fr] gap-4 border-b border-white/10 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF] md:grid"><span>Token</span><span>Price</span><span>FDV</span><span>24h volume</span><span>Liquidity</span></div>
 {loading?<p className="px-5 py-16 text-center text-sm text-slate-400">Loading {info.name} feed…</p>:error?<p className="px-5 py-16 text-center text-sm text-slate-400">{error}</p>:tokens.length===0?<p className="px-5 py-16 text-center text-sm text-slate-400">No tokens from this source are currently available.</p>:tokens.map(t=><a key={t.address} href={"/token/"+encodeURIComponent(t.address)} className="grid grid-cols-1 gap-2 border-b border-white/10 px-4 py-4 last:border-0 hover:bg-white/5 md:grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_1fr] md:items-center md:gap-4 md:px-5"><div className="flex min-w-0 items-center gap-3"><TokenLogo src={t.logo_url} symbol={t.symbol} className="h-9 w-9 border border-[#EEEEEE] bg-white/5" /><div className="min-w-0"><p className="truncate text-sm font-semibold">{t.name}</p><p className="text-xs text-slate-400">{t.symbol}</p></div></div><span className="text-sm">{t.usd_price?"$"+t.usd_price.toPrecision(5):"—"}</span><span className="text-sm">{money(t.fdv_usd)}</span><span className="text-sm">{money(t.volume24hUsd)}</span><span className="text-sm">{money(t.liquidityUsd)}</span></a>)}</section>
 <p className="mt-4 text-xs leading-5 text-[#9CA3AF]">A token may appear in more than one feed. Attribution reflects the providers currently reporting that token; individual providers may not supply every market metric.</p></div></main>;
}
