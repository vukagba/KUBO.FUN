import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const userId = new URL(request.url).searchParams.get("userId") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return NextResponse.json({ error: "Invalid trader." }, { status: 400 });
  const supabase = await createServerSupabaseClient();
  const [{ data: { user } }, profileResult, postsResult, followersResult, followingResult] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("kubofun_social_profiles").select("user_id,username,display_name,avatar_url,bio,created_at").eq("user_id", userId).maybeSingle(),
    supabase.from("kubofun_token_theses").select("id,token_address,body,created_at").eq("author_user_id", userId).order("created_at", { ascending: false }).limit(40),
    supabase.from("kubofun_social_follows").select("follower_user_id", { count: "exact", head: true }).eq("followed_user_id", userId),
    supabase.from("kubofun_social_follows").select("followed_user_id", { count: "exact", head: true }).eq("follower_user_id", userId),
  ]);
  if (profileResult.error || postsResult.error || followersResult.error || followingResult.error) {
    return NextResponse.json({ error: "Could not load trader profile." }, { status: 500 });
  }
  const { data: relation } = user && user.id !== userId
    ? await supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id", user.id).eq("followed_user_id", userId).maybeSingle()
    : { data: null };
  return NextResponse.json({
    profile: profileResult.data,
    posts: postsResult.data ?? [],
    followers: followersResult.count ?? 0,
    following: followingResult.count ?? 0,
    isSelf: user?.id === userId,
    isFollowing: Boolean(relation),
    signedIn: Boolean(user),
  }, { headers: { "Cache-Control": "no-store" } });
}
