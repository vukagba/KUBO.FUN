import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createServerSupabaseClient();
  const [{ data: { user } }, profilesResult, followsResult, thesesResult] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("kubofun_social_profiles").select("user_id,username,display_name,avatar_url,bio,created_at").order("updated_at", { ascending: false }).limit(100),
    supabase.from("kubofun_social_follows").select("follower_user_id,followed_user_id").limit(5000),
    supabase.from("kubofun_token_theses").select("id,author_user_id,token_address,body,created_at").order("created_at", { ascending: false }).limit(3000),
  ]);
  if (profilesResult.error || followsResult.error || thesesResult.error) {
    return NextResponse.json({ error: "Could not load trader directory." }, { status: 500 });
  }
  const profiles = profilesResult.data ?? [];
  const follows = followsResult.data ?? [];
  const theses = thesesResult.data ?? [];
  const rows = profiles.map((profile) => {
    const authored = theses.filter((post) => post.author_user_id === profile.user_id);
    return {
      ...profile,
      followers: follows.filter((follow) => follow.followed_user_id === profile.user_id).length,
      following: follows.filter((follow) => follow.follower_user_id === profile.user_id).length,
      thesisCount: authored.length,
      latestThesis: authored[0] ?? null,
      isFollowing: Boolean(user && follows.some((follow) => follow.follower_user_id === user.id && follow.followed_user_id === profile.user_id)),
      isSelf: user?.id === profile.user_id,
    };
  }).sort((a, b) => b.followers - a.followers || b.thesisCount - a.thesisCount);
  return NextResponse.json({ traders: rows, signedIn: Boolean(user) }, { headers: { "Cache-Control": "no-store" } });
}
