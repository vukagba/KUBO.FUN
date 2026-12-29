"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";

type Profile = { user_id: string; username: string | null; display_name: string | null; avatar_url: string | null; bio: string | null; created_at: string };
type Post = { id: string; token_address: string; body: string; created_at: string };

export default function TraderProfilePage() {
  const params = useParams();
  const userId = String(params.id ?? "");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [followers, setFollowers] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [isSelf, setIsSelf] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/social/profile?userId=" + encodeURIComponent(userId), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load profile.");
      setProfile(data.profile); setPosts(data.posts || []);
      setUsername(data.profile?.username || ""); setDisplayName(data.profile?.display_name || ""); setBio(data.profile?.bio || "");
      setFollowers(data.followers || 0); setFollowingCount(data.following || 0);
      setSignedIn(Boolean(data.signedIn)); setIsSelf(Boolean(data.isSelf)); setIsFollowing(Boolean(data.isFollowing));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load profile."); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault(); setError("");
    try {
      const response = await fetch("/api/social", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "profile", username, displayName, bio }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save profile.");
      setEditing(false); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save profile."); }
  }
  async function toggleFollow() {
    try {
      const response = await fetch("/api/social", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "follow", userId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update follow.");
      setIsFollowing(Boolean(data.following));
      setFollowers((value) => Math.max(0, value + (data.following ? 1 : -1)));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not update follow."); }
  }

  const title = profile?.display_name || profile?.username || "KuboFun trader";
  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] md:px-6">
      <div className="mx-auto max-w-4xl">
        <Link href="/" className="text-sm text-[#D6B66C] hover:text-[#E5C982]">← Back to KuboFun</Link>
        {loading ? <div className="mt-8 rounded-2xl border border-white/10 p-10 text-center text-sm text-slate-400">Loading trader profile...</div> :
          error && !profile ? <div role="alert" className="mt-8 rounded-2xl border border-red-400/20 p-6 text-sm text-red-300">{error}</div> :
          <><section className="mt-6 rounded-2xl border border-[#D6B66C]/25 bg-[#142238] p-6 sm:p-8">
            <div className="flex flex-wrap items-start gap-4">
              {profile?.avatar_url ? <img src={profile.avatar_url} alt="" className="h-16 w-16 rounded-full border border-[#D6B66C]/40 object-cover" /> : <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#D6B66C]/40 bg-[#101A2A] text-2xl font-bold text-[#D6B66C]">{title.slice(0,1).toUpperCase()}</div>}
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl font-black">{title}</h1>
                {profile?.username && <p className="mt-1 text-sm text-slate-400">@{profile.username}</p>}
                <p className="mt-3 max-w-2xl whitespace-pre-wrap text-sm leading-6 text-slate-300">{profile?.bio || "This trader hasn't added a bio yet."}</p>
                <div className="mt-4 flex flex-wrap gap-5 text-xs text-slate-400"><span><strong className="text-[#F4F0E6]">{followers}</strong> followers</span><span><strong className="text-[#F4F0E6]">{followingCount}</strong> following</span><span><strong className="text-[#F4F0E6]">{posts.length}</strong> theses</span></div>
              </div>
              {signedIn && isSelf && <button onClick={() => setEditing((value) => !value)} className="rounded-lg border border-[#D6B66C]/50 px-4 py-2.5 text-xs font-bold text-[#D6B66C]">{editing ? "Close editor" : "Edit profile"}</button>}{signedIn && !isSelf && <button onClick={() => void toggleFollow()} className="rounded-lg bg-[#D6B66C] px-4 py-2.5 text-xs font-bold text-[#101A2A] hover:bg-[#E5C982]">{isFollowing ? "Following" : "Follow trader"}</button>}
            </div>
          </section>
          {editing && <form onSubmit={(event) => void saveProfile(event)} className="mt-4 space-y-3 rounded-2xl border border-[#D6B66C]/25 bg-[#142238] p-5">
            <label className="block text-xs text-slate-300">Username<input required minLength={3} maxLength={24} pattern="[A-Za-z0-9_]{3,24}" value={username} onChange={(event) => setUsername(event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#101A2A] px-3 py-2.5 text-sm text-white outline-none focus:border-[#D6B66C]" /></label>
            <label className="block text-xs text-slate-300">Display name<input maxLength={40} value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#101A2A] px-3 py-2.5 text-sm text-white outline-none focus:border-[#D6B66C]" /></label>
            <label className="block text-xs text-slate-300">Bio<textarea maxLength={280} rows={3} value={bio} onChange={(event) => setBio(event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#101A2A] px-3 py-2.5 text-sm text-white outline-none focus:border-[#D6B66C]" /></label>
            <button className="rounded-lg bg-[#D6B66C] px-4 py-2.5 text-xs font-bold text-[#101A2A]">Save profile</button>
          </form>}
          <section className="mt-6 overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A]">
            <div className="border-b border-white/10 p-5"><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#D6B66C]">Trader activity</p><h2 className="mt-1 text-lg font-bold">Public theses</h2></div>
            {posts.length === 0 ? <p className="p-10 text-center text-sm text-slate-400">No public theses yet.</p> : <div className="divide-y divide-white/10">{posts.map((post) => <article key={post.id} className="p-5"><p className="whitespace-pre-wrap text-sm leading-6 text-slate-200">{post.body}</p><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><Link href={"/token/" + encodeURIComponent(post.token_address)} className="text-xs font-semibold text-[#D6B66C] hover:text-[#E5C982]">View token discussion ↗</Link><span className="text-[11px] text-slate-500">{new Date(post.created_at).toLocaleString()}</span></div></article>)}</div>}
          </section></>}
      </div>
    </main>
  );
}
