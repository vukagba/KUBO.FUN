"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type SocialProfile = { user_id: string; username: string | null; display_name: string | null; avatar_url: string | null; bio: string | null };
type SocialComment = { id: string; author_user_id: string; body: string; created_at: string; profile: SocialProfile | null };
type SocialPost = {
  id: string; author_user_id: string; body: string; created_at: string;
  profile: SocialProfile | null; likeCount: number; liked: boolean; following: boolean; isOwn: boolean; comments: SocialComment[];
};

function shortName(profile: SocialProfile | null, id: string) {
  return profile?.display_name || profile?.username || `Trader ${id.slice(0, 6)}`;
}
function ago(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
function Avatar({ profile, id }: { profile: SocialProfile | null; id: string }) {
  const label = shortName(profile, id);
  return profile?.avatar_url ? <img src={profile.avatar_url} alt="" className="h-10 w-10 rounded-full border border-[#D6B66C]/30 object-cover" /> : (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#D6B66C]/30 bg-[#17263A] text-sm font-bold text-[#D6B66C]">{label.slice(0, 1).toUpperCase()}</div>
  );
}

export default function TokenSocialFeed({ tokenAddress, tokenSymbol }: { tokenAddress: string; tokenSymbol: string }) {
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [feed, setFeed] = useState<"everyone" | "following">("everyone");
  const [signedIn, setSignedIn] = useState(false);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/social?token=${encodeURIComponent(tokenAddress)}&feed=${feed}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load community posts.");
      setPosts(data.posts || []);
      setSignedIn(Boolean(data.signedIn));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load community posts.");
    } finally {
      setLoading(false);
    }
  }, [tokenAddress, feed]);

  useEffect(() => { void load(); }, [load]);

  async function act(payload: Record<string, unknown>) {
    const response = await fetch("/api/social", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Social action failed.");
    return data;
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!body.trim() || posting) return;
    setPosting(true); setError("");
    try {
      await act({ action: "thesis", token: tokenAddress, body });
      setBody("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish.");
    } finally { setPosting(false); }
  }

  async function like(post: SocialPost) {
    if (!signedIn) { setError("Sign in to react to a thesis."); return; }
    setBusy(post.id); setError("");
    try {
      const result = await act({ action: "like", thesisId: post.id });
      setPosts((current) => current.map((item) => item.id === post.id ? { ...item, liked: result.liked, likeCount: Math.max(0, item.likeCount + (result.liked ? 1 : -1)) } : item));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not react."); }
    finally { setBusy(null); }
  }

  async function follow(post: SocialPost) {
    if (!signedIn) { setError("Sign in to follow traders."); return; }
    setBusy(post.author_user_id); setError("");
    try {
      const result = await act({ action: "follow", userId: post.author_user_id });
      setPosts((current) => current.map((item) => item.author_user_id === post.author_user_id ? { ...item, following: result.following } : item));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not follow trader."); }
    finally { setBusy(null); }
  }

  async function comment(event: FormEvent, post: SocialPost) {
    event.preventDefault();
    const text = (commentDrafts[post.id] || "").trim();
    if (!text) return;
    setBusy(`comment-${post.id}`); setError("");
    try {
      await act({ action: "comment", thesisId: post.id, body: text });
      setCommentDrafts((current) => ({ ...current, [post.id]: "" }));
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not comment."); }
    finally { setBusy(null); }
  }

  return (
    <section className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#D6B66C]">KuboFun Social</p>
          <h2 className="mt-1 text-lg font-bold text-[#F4F0E6]">{tokenSymbol} community</h2>
        </div>
        <a href="/community" className="rounded-lg border border-[#D6B66C]/35 px-3 py-2 text-xs font-semibold text-[#D6B66C] hover:bg-[#D6B66C]/10">Discover traders ↗</a>
        <div className="flex rounded-xl border border-white/10 bg-[#0B1422] p-1">
          {(["everyone", "following"] as const).map((item) => (
            <button key={item} type="button" onClick={() => setFeed(item)} className={`rounded-lg px-3 py-2 text-xs font-semibold capitalize ${feed === item ? "bg-[#D6B66C] text-[#101A2A]" : "text-slate-400 hover:text-white"}`}>{item === "everyone" ? "Everyone" : "Following"}</button>
          ))}
        </div>
      </div>

      <form onSubmit={publish} className="border-b border-white/10 p-4 sm:p-5">
        <label className="mb-2 block text-xs font-semibold text-slate-300">Share your thesis on {tokenSymbol}</label>
        <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={1200} rows={3} placeholder="What are you seeing? Share your research, conviction or concerns..." className="w-full resize-y rounded-xl border border-white/10 bg-[#0B1422] p-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-[#D6B66C]/60" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">{body.length}/1200 · Posts are public</span>
          <button disabled={!body.trim() || posting} className="rounded-lg bg-[#D6B66C] px-4 py-2.5 text-xs font-bold text-[#101A2A] transition hover:bg-[#E5C982] disabled:cursor-not-allowed disabled:opacity-50">{posting ? "Publishing..." : "Publish thesis"}</button>
        </div>
        {!signedIn && <p className="mt-2 text-[11px] text-slate-500">Sign in to publish, like, comment and follow traders.</p>}
      </form>

      {error && <p role="alert" className="mx-4 mt-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-xs text-red-300">{error}</p>}
      {loading ? <div className="p-10 text-center text-sm text-slate-400">Loading community activity...</div> :
        posts.length === 0 ? <div className="p-10 text-center"><p className="text-sm font-semibold text-[#F4F0E6]">{feed === "following" ? "Your followed traders haven't posted about this token yet." : "No theses yet. Start the conversation."}</p><p className="mt-2 text-xs text-slate-500">Share useful research and help the community make better-informed decisions.</p></div> :
        <div className="divide-y divide-white/10">
          {posts.map((post) => (
            <article key={post.id} className="p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <Avatar profile={post.profile} id={post.author_user_id} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <a href={`/trader/${post.author_user_id}`} className="text-sm font-bold text-[#F4F0E6] hover:text-[#D6B66C]">{shortName(post.profile, post.author_user_id)}</a>
                    {post.profile?.username && <span className="text-xs text-slate-500">@{post.profile.username}</span>}
                    <span className="text-xs text-slate-500">· {ago(post.created_at)}</span>
                    {signedIn && !post.isOwn && <button type="button" disabled={busy === post.author_user_id} onClick={() => void follow(post)} className="ml-auto text-xs font-semibold text-[#D6B66C] hover:text-[#E5C982] disabled:opacity-50">{post.following ? "Following" : "Follow"}</button>}
                  </div>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-200">{post.body}</p>
                  <div className="mt-4 flex items-center gap-4">
                    <button type="button" disabled={busy === post.id} onClick={() => void like(post)} className={`text-xs font-semibold ${post.liked ? "text-[#D6B66C]" : "text-slate-400 hover:text-white"}`}>{post.liked ? "♥" : "♡"} {post.likeCount}</button>
                    <button type="button" onClick={() => setExpanded(expanded === post.id ? null : post.id)} className="text-xs font-semibold text-slate-400 hover:text-white">💬 {post.comments.length} comments</button>
                  </div>
                  {expanded === post.id && <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
                    {post.comments.map((item) => <div key={item.id} className="flex gap-2"><Avatar profile={item.profile} id={item.author_user_id} /><div className="min-w-0 flex-1 rounded-xl bg-[#0B1422] p-3"><p className="text-xs font-semibold text-[#D6B66C]"><a href={`/trader/${item.author_user_id}`}>{shortName(item.profile, item.author_user_id)}</a> <span className="font-normal text-slate-500">· {ago(item.created_at)}</span></p><p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-slate-300">{item.body}</p></div></div>)}
                    <form onSubmit={(event) => void comment(event, post)} className="flex gap-2">
                      <input value={commentDrafts[post.id] || ""} onChange={(event) => setCommentDrafts((current) => ({ ...current, [post.id]: event.target.value }))} maxLength={800} placeholder="Add to the discussion..." className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B1422] px-3 py-2 text-xs text-white outline-none focus:border-[#D6B66C]/60" />
                      <button disabled={!commentDrafts[post.id]?.trim() || busy === `comment-${post.id}`} className="rounded-lg border border-[#D6B66C]/40 px-3 text-xs font-semibold text-[#D6B66C] disabled:opacity-40">Reply</button>
                    </form>
                  </div>}
                </div>
              </div>
            </article>
          ))}
        </div>}
    </section>
  );
}
