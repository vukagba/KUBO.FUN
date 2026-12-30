"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import KuboDevBadge from "@/app/components/KuboDevBadge";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import TiltCard from "@/app/creator/TiltCard";

type Profile = { username: string | null; display_name: string | null; avatar_url: string | null } | null;
type Post = { id: string; token_address: string; body: string; created_at: string; author_user_id: string; profile: Profile; isDev: boolean; likeCount: number; liked: boolean; commentCount: number };
type Trader = { user_id: string; username: string | null; display_name: string | null; avatar_url: string | null; bio: string | null; followers: number; thesisCount: number; isDev: boolean; isFollowing: boolean; isSelf: boolean };
type Token = { token: string; symbol: string };

const card = "kubo-social-card rounded-2xl p-4";
const pill = (on: boolean) => `rounded-lg px-4 py-2 text-sm font-semibold transition ${on ? "bg-[#D6B66C] text-[#101A2A] shadow-lg" : "kubo-social-muted"}`;
const ago = (iso: string) => {
  const minutes = Math.max(1, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
};

function Avatar({ name, url }: { name: string; url?: string | null }) {
  return <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#D6B66C]/40 font-bold text-[#D6B66C]">{url ? <img src={url} alt="" className="h-full w-full object-cover" /> : name.slice(0, 1).toUpperCase()}</span>;
}

export default function CommunityPage() {
  const [tab, setTab] = useState<"everyone" | "following" | "traders">("everyone");
  const [posts, setPosts] = useState<Post[]>([]);
  const [traders, setTraders] = useState<Trader[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [token, setToken] = useState("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const get = async (url: string) => {
    const response = await fetch(url, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  };
  const loadFeed = useCallback(async (feed: string) => {
    try { setPosts((await get(`/api/social/feed?feed=${feed}`)).posts); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load the feed."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { if (tab !== "traders") { setLoading(true); void loadFeed(tab); } }, [tab, loadFeed]);
  useEffect(() => {
    void get("/api/social/traders").then((d) => setTraders(d.traders ?? [])).catch(() => {});
    void get("/api/launches").then((d) => {
      setTokens(d.launches ?? []);
      setToken((d.launches?.find((l: Token) => l.symbol === "KUBO") ?? d.launches?.[0])?.token ?? "");
    }).catch(() => {});
  }, []);

  async function act(body: object) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/social", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Please sign in first.");
      return data;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (await act({ action: "thesis", token, body: text })) { setText(""); if (tab === "traders") setTab("everyone"); else await loadFeed(tab); }
  }
  async function like(post: Post) {
    const data = await act({ action: "like", thesisId: post.id });
    if (data) setPosts((all) => all.map((p) => (p.id === post.id ? { ...p, liked: data.liked, likeCount: Math.max(0, p.likeCount + (data.liked ? 1 : -1)) } : p)));
  }
  async function follow(trader: Trader) {
    const data = await act({ action: "follow", userId: trader.user_id });
    if (data) setTraders((all) => all.map((t) => (t.user_id === trader.user_id ? { ...t, isFollowing: data.following, followers: Math.max(0, t.followers + (data.following ? 1 : -1)) } : t)));
  }

  const same = (a: string, b: string) => { try { return BigInt(a) === BigInt(b); } catch { return false; } };
  const symbol = (address: string) => tokens.find((t) => same(t.token, address))?.symbol ?? `${address.slice(0, 6)}…`;
  const nameOf = (p: Profile | Trader) => p?.display_name || p?.username || "Kubo trader";
  const ranked = [...traders].sort((a, b) => b.followers - a.followers || b.thesisCount - a.thesisCount);
  const found = ranked.filter((t) => `${t.display_name} ${t.username}`.toLowerCase().includes(search.toLowerCase()));
  const hot = [...new Set(posts.map((p) => p.token_address))].map((address) => ({ address, count: posts.filter((p) => p.token_address === address).length })).sort((a, b) => b.count - a.count).slice(0, 5);

  return (
    <main className="kubo-social-page min-h-screen px-4 py-8 md:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="!bg-transparent flex flex-wrap items-center gap-4">
          <img src="/kubofun-logo-clear.png" alt="" className="kubofun-launch-logo h-14 w-14 motion-safe:animate-[kubofun-turn_5s_ease-in-out_infinite]" />
          <div className="mr-auto"><h1 className="text-3xl font-black">Community</h1><p className="kubo-social-muted text-sm">Ideas from KuboFun traders. Not financial advice.</p></div>
          <Link href="/account" className="kubo-social-button rounded-xl px-4 py-2 text-sm font-semibold">My profile</Link>
        </header>
        {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">{error}</p>}

        <div className="mt-6 grid items-start gap-5 lg:grid-cols-[1fr_300px]">
          <div className="min-w-0 space-y-4">
            <div className={card}>
              <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1200} rows={3} placeholder="What are you watching today?" className="kubo-social-inset w-full rounded-xl p-3 text-sm outline-none" />
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <select value={token} onChange={(e) => setToken(e.target.value)} aria-label="Token" className="kubo-social-button rounded-lg px-3 py-2 text-sm">{tokens.map((t) => <option key={t.token} value={t.token}>${t.symbol}</option>)}</select>
                <span className="kubo-social-muted mr-auto text-xs">{text.length}/1200 · public</span>
                <button type="button" disabled={busy || !token || !text.trim()} onClick={() => void publish()} className="kubo-social-primary rounded-xl px-5 py-2 text-sm font-bold disabled:opacity-50">Post</button>
              </div>
            </div>

            <div className="flex gap-1">{([["everyone", "Latest"], ["following", "Following"], ["traders", "Traders"]] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setTab(key)} className={pill(tab === key)}>{label}</button>)}</div>

            {tab === "traders" ? (
              <>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search traders" className="kubo-social-inset w-full rounded-xl p-3 text-sm" />
                {found.length === 0 && <p className={card}>No traders found.</p>}
                {found.map((t) => (
                  <TiltCard key={t.user_id} className="!bg-transparent">
                    <div className={`${card} flex items-center gap-3`}>
                      <Avatar name={nameOf(t)} url={t.avatar_url} />
                      <div className="min-w-0 flex-1"><Link href={`/trader/${t.user_id}`} className="font-bold">{nameOf(t)}</Link> {t.isDev && <KuboDevBadge />}<p className="kubo-social-muted truncate text-xs">{t.followers} followers · {t.thesisCount} posts{t.bio ? ` · ${t.bio}` : ""}</p></div>
                      {!t.isSelf && <button type="button" disabled={busy} onClick={() => void follow(t)} className="kubo-social-button rounded-lg px-3 py-2 text-xs font-semibold">{t.isFollowing ? "Following" : "Follow"}</button>}
                    </div>
                  </TiltCard>
                ))}
              </>
            ) : loading ? <p className={card}>Loading posts…</p>
              : posts.length === 0 ? <p className={card}>{tab === "following" ? "Sign in and follow traders to see their posts here." : "No posts yet. Be the first."}</p>
              : posts.map((post) => (
                <article key={post.id} className={card}>
                  <div className="flex items-center gap-3">
                    <Avatar name={nameOf(post.profile)} url={post.profile?.avatar_url} />
                    <div className="min-w-0 flex-1"><Link href={`/trader/${post.author_user_id}`} className="font-bold">{nameOf(post.profile)}</Link> {post.isDev && <KuboDevBadge />}<p className="kubo-social-muted text-xs">{ago(post.created_at)} ago</p></div>
                    <Link href={`/token/${post.token_address}`} className="rounded-full border border-[#D6B66C]/50 px-3 py-1 text-xs font-bold text-[#B58A3B]">${symbol(post.token_address)}<VerifiedBadge address={post.token_address} /></Link>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6">{post.body}</p>
                  <div className="kubo-social-muted mt-3 flex gap-5 text-sm">
                    <button type="button" disabled={busy} onClick={() => void like(post)} aria-label="Like">{post.liked ? "❤️" : "♡"} {post.likeCount}</button>
                    <Link href={`/token/${post.token_address}`}>💬 {post.commentCount}</Link>
                    <a target="_blank" rel="noreferrer" href={`https://x.com/intent/post?text=${encodeURIComponent(`Talking about $${symbol(post.token_address)} on KuboFun`)}&url=${encodeURIComponent(`https://kubofun.app/token/${post.token_address}`)}`}>Share</a>
                    <Link href={`/token/${post.token_address}`} className="ml-auto font-semibold text-[#B58A3B]">Trade →</Link>
                  </div>
                </article>
              ))}
          </div>

          <aside className="space-y-4">
            <div className={card}>
              <h2 className="font-bold">🔥 Being talked about</h2>
              {hot.length === 0 && <p className="kubo-social-muted mt-2 text-sm">Nothing yet.</p>}
              {hot.map((h) => <Link key={h.address} href={`/token/${h.address}`} className="mt-3 flex justify-between text-sm"><b>${symbol(h.address)}</b><span className="kubo-social-muted">{h.count} recent {h.count === 1 ? "post" : "posts"}</span></Link>)}
            </div>
            <div className={card}>
              <h2 className="font-bold">Top traders by followers</h2>
              {ranked.slice(0, 3).map((t) => <Link key={t.user_id} href={`/trader/${t.user_id}`} className="mt-3 flex items-center gap-2 text-sm"><Avatar name={nameOf(t)} url={t.avatar_url} /><span className="min-w-0 flex-1 truncate">{nameOf(t)}</span><span className="kubo-social-muted text-xs">{t.followers}</span></Link>)}
            </div>
            <p className="kubo-social-muted text-xs">Never share your seed phrase. Seen a scam link? <a className="underline" href="https://t.me/KuboFun" target="_blank" rel="noreferrer">Tell us on Telegram</a>.</p>
          </aside>
        </div>
      </div>
    </main>
  );
}
