"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Trader = {
  user_id: string; username: string | null; display_name: string | null;
  avatar_url: string | null; bio: string | null; followers: number;
  following: number; thesisCount: number; latestThesis: { token_address: string; body: string; created_at: string } | null;
  isFollowing: boolean; isSelf: boolean;
};

export default function CommunityPage() {
  const [traders, setTraders] = useState<Trader[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/social/traders", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load traders.");
      setTraders(data.traders || []);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load traders."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function toggleFollow(trader: Trader) {
    setBusy(trader.user_id); setError("");
    try {
      const response = await fetch("/api/social", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "follow", userId: trader.user_id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update follow.");
      setTraders((current) => current.map((item) => item.user_id === trader.user_id ? { ...item, isFollowing: Boolean(data.following), followers: Math.max(0, item.followers + (data.following ? 1 : -1)) } : item));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not update follow."); }
    finally { setBusy(null); }
  }

  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] md:px-6">
      <div className="mx-auto max-w-5xl">
        <Link href="/" className="text-sm text-[#D6B66C] hover:text-[#E5C982]">← Back to KuboFun</Link>
        <header className="mt-6 rounded-2xl border border-[#D6B66C]/25 bg-[#142238] p-6 sm:p-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#D6B66C]">KuboFun Social</p>
          <h1 className="mt-2 text-3xl font-black">Discover traders</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Find people sharing token research, follow their public theses and join the conversation. Rankings reflect community activity, not verified trading returns.</p>
        </header>
        {error && <p role="alert" className="mt-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-xs text-red-300">{error}</p>}
        <div className="mt-6 flex items-center justify-between gap-3"><h2 className="text-lg font-bold">Community traders</h2><button onClick={() => void load()} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:border-[#D6B66C]/40">Refresh</button></div>
        {loading ? <div className="mt-4 rounded-2xl border border-white/10 p-10 text-center text-sm text-slate-400">Loading traders...</div> :
          traders.length === 0 ? <div className="mt-4 rounded-2xl border border-white/10 p-10 text-center"><p className="font-semibold">The community is just getting started.</p><p className="mt-2 text-xs text-slate-400">Publish a token thesis to create your trader profile and appear here.</p></div> :
          <div className="mt-4 grid gap-3 md:grid-cols-2">{traders.map((trader, index) => {
            const title = trader.display_name || trader.username || "Kubo trader";
            return <article key={trader.user_id} className="rounded-2xl border border-white/10 bg-[#142238] p-5">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#D6B66C]/30 bg-[#101A2A] font-bold text-[#D6B66C]">{trader.avatar_url ? <img src={trader.avatar_url} alt="" className="h-full w-full object-cover" /> : title.slice(0,1).toUpperCase()}</div>
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Link href={"/trader/" + trader.user_id} className="font-bold hover:text-[#D6B66C]">{title}</Link>{trader.username && <span className="text-xs text-slate-500">@{trader.username}</span>}<span className="text-[10px] text-slate-500">#{index + 1}</span></div><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-400">{trader.bio || "No bio added yet."}</p></div>
                {!trader.isSelf && <button disabled={busy === trader.user_id} onClick={() => void toggleFollow(trader)} className="rounded-lg border border-[#D6B66C]/40 px-3 py-2 text-[11px] font-semibold text-[#D6B66C] disabled:opacity-50">{trader.isFollowing ? "Following" : "Follow"}</button>}
              </div>
              <div className="mt-4 flex gap-5 border-t border-white/10 pt-3 text-xs text-slate-400"><span><strong className="text-white">{trader.followers}</strong> followers</span><span><strong className="text-white">{trader.thesisCount}</strong> theses</span><span><strong className="text-white">{trader.following}</strong> following</span></div>
              {trader.latestThesis && <Link href={"/token/" + encodeURIComponent(trader.latestThesis.token_address)} className="mt-3 block rounded-xl bg-[#101A2A] p-3 hover:bg-[#0B1422]"><p className="text-[10px] font-bold uppercase tracking-wider text-[#D6B66C]">Latest thesis · open token</p><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-300">{trader.latestThesis.body}</p></Link>}
            </article>;
          })}</div>}
      </div>
    </main>
  );
}
