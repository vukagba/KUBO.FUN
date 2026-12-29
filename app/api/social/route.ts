import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getKuboDevUserIds } from "@/lib/social/dev";

const ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;
const clean = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = (url.searchParams.get("token") ?? "").toLowerCase();
  const feed = url.searchParams.get("feed") === "following" ? "following" : "everyone";
  if (!ADDRESS.test(token)) return NextResponse.json({ error: "Invalid token address." }, { status: 400 });
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  let followedIds: string[] = [];
  if (feed === "following") {
    if (!user) return NextResponse.json({ posts: [], signedIn: false, feed });
    const { data, error } = await supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id", user.id);
    if (error) return NextResponse.json({ error: "Could not load followed traders." }, { status: 500 });
    followedIds = (data ?? []).map(x => x.followed_user_id);
    if (!followedIds.length) return NextResponse.json({ posts: [], signedIn: true, feed });
  }
  let query = supabase.from("kubofun_token_theses").select("id,token_address,author_user_id,body,created_at").eq("token_address", token).order("created_at", { ascending: false }).limit(40);
  if (feed === "following") query = query.in("author_user_id", followedIds);
  const { data: theses, error } = await query;
  if (error) return NextResponse.json({ error: "Could not load token discussions." }, { status: 500 });
  const commentRowsForAuthors = await supabase.from("kubofun_thesis_comments").select("author_user_id").in("thesis_id", (theses ?? []).map(x => x.id));
  const ids = [...new Set([...(theses ?? []).map(x => x.author_user_id), ...(commentRowsForAuthors.data ?? []).map(x => x.author_user_id)])];
  const thesisIds = (theses ?? []).map(x => x.id);
  const [profiles, likes, comments, follows] = await Promise.all([
    ids.length ? supabase.from("kubofun_social_profiles").select("user_id,username,display_name,avatar_url,bio").in("user_id", ids) : Promise.resolve({data:[],error:null}),
    thesisIds.length ? supabase.from("kubofun_thesis_likes").select("thesis_id,user_id").in("thesis_id", thesisIds).limit(2000) : Promise.resolve({data:[],error:null}),
    thesisIds.length ? supabase.from("kubofun_thesis_comments").select("id,thesis_id,author_user_id,body,created_at").in("thesis_id", thesisIds).order("created_at", {ascending:true}).limit(200) : Promise.resolve({data:[],error:null}),
    user && ids.length ? supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id", user.id).in("followed_user_id", ids) : Promise.resolve({data:[],error:null}),
  ]);
  if (profiles.error || likes.error || comments.error || follows.error) return NextResponse.json({error:"Could not load social activity."},{status:500});
  const devUserIds = await getKuboDevUserIds(ids);
  const profileMap = new Map((profiles.data ?? []).map(x => [x.user_id,{...x,isDev:devUserIds.has(x.user_id)}]));
  const likeRows = likes.data ?? [], commentRows = comments.data ?? [];
  const liked = new Set(likeRows.filter(x => user && x.user_id === user.id).map(x => x.thesis_id));
  const followed = new Set((follows.data ?? []).map(x => x.followed_user_id));
  const posts = (theses ?? []).map(post => ({...post,profile:profileMap.get(post.author_user_id) ?? null,likeCount:likeRows.filter(x=>x.thesis_id===post.id).length,liked:liked.has(post.id),following:followed.has(post.author_user_id),isOwn:user?.id===post.author_user_id,comments:commentRows.filter(x=>x.thesis_id===post.id).map(x=>({...x,profile:profileMap.get(x.author_user_id)??null}))}));
  return NextResponse.json({posts,signedIn:Boolean(user),feed},{headers:{"Cache-Control":"no-store"}});
}

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient();
  const {data:{user}} = await supabase.auth.getUser();
  if (!user) return NextResponse.json({error:"Sign in with your existing KuboFun account to participate."},{status:401});
  const body = await request.json().catch(()=>null);
  if (!body || typeof body !== "object") return NextResponse.json({error:"Invalid request."},{status:400});
  const action = clean(body.action,24);
  if (action === "profile") {
    const username=clean(body.username,24), displayName=clean(body.displayName,40), bio=clean(body.bio,280);
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return NextResponse.json({error:"Username must be 3–24 characters using letters, numbers or underscores."},{status:400});
    const {error}=await supabase.from("kubofun_social_profiles").upsert({user_id:user.id,username,display_name:displayName||username,bio,updated_at:new Date().toISOString()},{onConflict:"user_id"});
    if(error) return NextResponse.json({error:error.code==="23505"?"That username is already taken.":"Could not save your profile."},{status:400});
    return NextResponse.json({success:true});
  }
  if (action === "thesis") {
    const token=clean(body.token,66).toLowerCase(), text=clean(body.body,1200);
    if(!ADDRESS.test(token)||!text) return NextResponse.json({error:"Enter a valid token and thesis."},{status:400});
    const {count}=await supabase.from("kubofun_token_theses").select("id",{count:"exact",head:true}).eq("author_user_id",user.id).gte("created_at",new Date(Date.now()-60000).toISOString());
    if((count??0)>=3) return NextResponse.json({error:"Please wait before publishing another thesis."},{status:429});
    const {data,error}=await supabase.from("kubofun_token_theses").insert({token_address:token,author_user_id:user.id,body:text}).select("id").single();
    if(error) return NextResponse.json({error:"Could not publish your thesis."},{status:400});
    await supabase.from("kubofun_social_profiles").upsert({user_id:user.id,display_name:"Kubo trader",updated_at:new Date().toISOString()},{onConflict:"user_id",ignoreDuplicates:true});
    return NextResponse.json({success:true,id:data.id});
  }
  if(action === "like") {
    const id=clean(body.thesisId,40); if(!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({error:"Invalid post."},{status:400});
    const {data:existing}=await supabase.from("kubofun_thesis_likes").select("thesis_id").eq("thesis_id",id).eq("user_id",user.id).maybeSingle();
    const result=existing?await supabase.from("kubofun_thesis_likes").delete().eq("thesis_id",id).eq("user_id",user.id):await supabase.from("kubofun_thesis_likes").insert({thesis_id:id,user_id:user.id});
    if(result.error) return NextResponse.json({error:"Could not update reaction."},{status:400});
    return NextResponse.json({success:true,liked:!existing});
  }
  if(action === "comment") {
    const id=clean(body.thesisId,40), text=clean(body.body,800);
    if(!/^[0-9a-f-]{36}$/i.test(id)||!text) return NextResponse.json({error:"Enter a comment."},{status:400});
    const {count}=await supabase.from("kubofun_thesis_comments").select("id",{count:"exact",head:true}).eq("author_user_id",user.id).gte("created_at",new Date(Date.now()-60000).toISOString());
    if((count??0)>=8) return NextResponse.json({error:"Please slow down before commenting again."},{status:429});
    const {error}=await supabase.from("kubofun_thesis_comments").insert({thesis_id:id,author_user_id:user.id,body:text});
    if(error) return NextResponse.json({error:"Could not publish comment."},{status:400});
    return NextResponse.json({success:true});
  }
  if(action === "follow") {
    const target=clean(body.userId,40); if(!/^[0-9a-f-]{36}$/i.test(target)||target===user.id) return NextResponse.json({error:"Invalid trader."},{status:400});
    const {data:existing}=await supabase.from("kubofun_social_follows").select("followed_user_id").eq("follower_user_id",user.id).eq("followed_user_id",target).maybeSingle();
    const result=existing?await supabase.from("kubofun_social_follows").delete().eq("follower_user_id",user.id).eq("followed_user_id",target):await supabase.from("kubofun_social_follows").insert({follower_user_id:user.id,followed_user_id:target});
    if(result.error) return NextResponse.json({error:"Could not update follow."},{status:400});
    return NextResponse.json({success:true,following:!existing});
  }
  return NextResponse.json({error:"Unsupported action."},{status:400});
}
