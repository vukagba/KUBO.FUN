import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = (url.searchParams.get("token") ?? "").toLowerCase();
  const feed = url.searchParams.get("feed") === "following" ? "following" : "everyone";
  if (!ADDRESS.test(token)) return NextResponse.json({ error: "Invalid token address." }, { status: 400 });

  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  let followedIds: string[] = [];
  if (feed === "following") {
    if (!user) return NextResponse.json({ posts: [], followingOnly: true, signedIn: false });
    const { data: follows, error } = await supabase
      .from("kubofun_social_follows")
      .select("followed_user_id")
      .eq("follower_user_id", user.id);
    if (error) return NextResponse.json({ error: "Could not load followed traders." }, { status: 500 });
    followedIds = (follows ?? []).map((row) => row.followed_user_id);
    if (!followedIds.length) return NextResponse.json({ posts: [], followingOnly: true, signedIn: true });
  }

  let query = supabase
    .from("kubofun_token_theses")
    .select("id,token_address,author_user_id,body,created_at")
    .eq("token_address", token)
    .order("created_at", { ascending: false })
    .limit(40);
  if (feed === "following") query = query.in("author_user_id", followedIds);
  const { data: theses, error: thesisError } = await query;
  if (thesisError) return NextResponse.json({ error: "Could not load token discussions." }, { status: 500 });

  const ids = (theses ?? []).map((item) => item.author_user_id);
  const thesisIds = (theses ?? []).map((item) => item.id);
  const [profileResult, likeResult, commentResult, followingResult] = await Promise.all([
    ids.length ? supabase.from("kubofun_social_profiles").select("user_id,username,display_name,avatar_url,bio").in("user_id", ids) : Promise.resolve({ data: [], error: null }),
    thesisIds.length ? supabase.from("kubofun_thesis_likes").select("thesis_id,user_id").in("thesis_id", thesisIds).limit(2000) : Promise.resolve({ data: [], error: null }),
    thesisIds.length ? supabase.from("kubofun_thesis_comments").select("id,thesis_id,author_user_id,body,created_at").in("thesis_id", thesisIds).order("created_at", { ascending: true }).limit(200) : Promise.resolve({ data: [], error: null }),
    user && ids.length ? supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id", user.id).in("followed_user_id", ids) : Promise.resolve({ data: [], error: null }),
  ]);
  if (profileResult.error || likeResult.error || commentResult.error || followingResult.error) {
    return NextResponse.json({ error: "Could not load social activity." }, { status: 500 });
  }
  const profiles = new Map((profileResult.data ?? []).map((p) => [p.user_id, p]));
  const liked = new Set((likeResult.data ?? []).filter((x) => user && x.user_id === user.id).map((x) => x.thesis_id));
  const followed = new Set((followingResult.data ?? []).map((x) => x.followed_user_id));
  const likes = likeResult.data ?? [];
  const comments = commentResult.data ?? [];
  const posts = (theses ?? []).map((item) => ({
    ...item,
    profile: profiles.get(item.author_user_id) ?? null,
    likeCount: likes.filter((x) => x.thesis_id === item.id).length,
    liked: liked.has(item.id),
    following: followed.has(item.author_user_id),
    isOwn: user?.id === item.author_user_id,
    comments: comments.filter((x) => x.thesis_id === item.id).map((x) => ({
      ...x, profile: profiles.get(x.author_user_id) ?? null,
    })),
  }));
  return NextResponse.json({ posts, signedIn: Boolean(user), feed }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in with your wallet or account to participate." }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const action = cleanText(body.action, 24);

  if (action === "thesis") {
    const token = cleanText(body.token, 66).toLowerCase();
    const text = cleanText(body.body, 1200);
    if (!ADDRESS.test(token) || text.length < 1) return NextResponse.json({ error: "Enter a valid token and thesis." }, { status: 400 });
    const { count: recentPosts } = await supabase.from("kubofun_token_theses")
      .select("id", { count: "exact", head: true })
      .eq("author_user_id", user.id)
      .gte("created_at", new Date(Date.now() - 60_000).toISOString());
    if ((recentPosts ?? 0) >= 3) return NextResponse.json({ error: "Please wait a minute before publishing another thesis." }, { status: 429 });
    const { data, error } = await supabase.from("kubofun_token_theses")
      .insert({ token_address: token, author_user_id: user.id, body: text })
      .select("id").single();
    if (error) return NextResponse.json({ error: error.code === "23505" ? "That post already exists." : "Could not publish your thesis." }, { status: 400 });
    await supabase.from("kubofun_social_profiles").upsert({
      user_id: user.id,
      display_name: "Kubo trader",
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id", ignoreDuplicates: true });
    return NextResponse.json({ success: true, id: data.id });
  }

  if (action === "profile") {
    const username = cleanText(body.username, 24);
    const displayName = cleanText(body.displayName, 40);
    const bio = cleanText(body.bio, 280);
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return NextResponse.json({ error: "Username must be 3–24 characters using letters, numbers or underscores." }, { status: 400 });
    const { error } = await supabase.from("kubofun_social_profiles").upsert({
      user_id: user.id,
      username,
      display_name: displayName || username,
      bio,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (error) return NextResponse.json({ error: error.code === "23505" ? "That username is already taken." : "Could not save your profile." }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  if (action === "like") {
    const thesisId = cleanText(body.thesisId, 40);
    if (!/^[0-9a-f-]{36}$/i.test(thesisId)) return NextResponse.json({ error: "Invalid post." }, { status: 400 });
    const { data: existing } = await supabase.from("kubofun_thesis_likes").select("thesis_id").eq("thesis_id", thesisId).eq("user_id", user.id).maybeSingle();
    const result = existing
      ? await supabase.from("kubofun_thesis_likes").delete().eq("thesis_id", thesisId).eq("user_id", user.id)
      : await supabase.from("kubofun_thesis_likes").insert({ thesis_id: thesisId, user_id: user.id });
    if (result.error) return NextResponse.json({ error: "Could not update reaction." }, { status: 400 });
    return NextResponse.json({ success: true, liked: !existing });
  }

  if (action === "comment") {
    const thesisId = cleanText(body.thesisId, 40);
    const text = cleanText(body.body, 800);
    if (!/^[0-9a-f-]{36}$/i.test(thesisId) || !text) return NextResponse.json({ error: "Enter a comment." }, { status: 400 });
    const { count: recentComments } = await supabase.from("kubofun_thesis_comments")
      .select("id", { count: "exact", head: true })
      .eq("author_user_id", user.id)
      .gte("created_at", new Date(Date.now() - 60_000).toISOString());
    if ((recentComments ?? 0) >= 8) return NextResponse.json({ error: "Please slow down before adding another comment." }, { status: 429 });
    const { error } = await supabase.from("kubofun_thesis_comments").insert({ thesis_id: thesisId, author_user_id: user.id, body: text });
    if (error) return NextResponse.json({ error: "Could not publish comment." }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  if (action === "follow") {
    const target = cleanText(body.userId, 40);
    if (!/^[0-9a-f-]{36}$/i.test(target) || target === user.id) return NextResponse.json({ error: "Invalid trader." }, { status: 400 });
    const { data: existing } = await supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id", user.id).eq("followed_user_id", target).maybeSingle();
    const result = existing
      ? await supabase.from("kubofun_social_follows").delete().eq("follower_user_id", user.id).eq("followed_user_id", target)
      : await supabase.from("kubofun_social_follows").insert({ follower_user_id: user.id, followed_user_id: target });
    if (result.error) return NextResponse.json({ error: "Could not update follow." }, { status: 400 });
    return NextResponse.json({ success: true, following: !existing });
  }

  return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
}
