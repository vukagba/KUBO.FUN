import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getKuboDevUserIds } from "@/lib/social/dev";

// The newest posts across every token.
export async function GET(request: NextRequest) {
  const following = request.nextUrl.searchParams.get("feed") === "following";
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  const reply = (posts: object[]) => NextResponse.json({ posts, signedIn: Boolean(user) }, { headers: { "Cache-Control": "no-store" } });
  const failed = () => NextResponse.json({ error: "Could not load the feed." }, { status: 500 });

  let query = supabase.from("kubofun_token_theses").select("id,token_address,author_user_id,body,created_at").order("created_at", { ascending: false }).limit(30);
  if (following) {
    if (!user) return reply([]);
    const { data, error } = await supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id", user.id);
    if (error) return failed();
    if (!data?.length) return reply([]);
    query = query.in("author_user_id", data.map((row) => row.followed_user_id));
  }
  const { data: theses, error } = await query;
  if (error) return failed();
  if (!theses?.length) return reply([]);

  const ids = theses.map((t) => t.id);
  const authors = [...new Set(theses.map((t) => t.author_user_id))];
  const [profiles, likes, comments, devs] = await Promise.all([
    supabase.from("kubofun_social_profiles").select("user_id,username,display_name,avatar_url").in("user_id", authors),
    supabase.from("kubofun_thesis_likes").select("thesis_id,user_id").in("thesis_id", ids).limit(2000),
    supabase.from("kubofun_thesis_comments").select("thesis_id").in("thesis_id", ids).limit(1000),
    getKuboDevUserIds(authors),
  ]);
  if (profiles.error || likes.error || comments.error) return failed();

  return reply(theses.map((post) => ({
    ...post,
    profile: profiles.data.find((p) => p.user_id === post.author_user_id) ?? null,
    isDev: devs.has(post.author_user_id),
    likeCount: likes.data.filter((l) => l.thesis_id === post.id).length,
    liked: likes.data.some((l) => l.thesis_id === post.id && l.user_id === user?.id),
    commentCount: comments.data.filter((c) => c.thesis_id === post.id).length,
  })));
}
