import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getKuboDevUserIds } from "@/lib/social/dev";

// This endpoint reads the signed-in user\x27s cookies and must run per request.
export const dynamic = "force-dynamic";

export async function GET() {
 const supabase=await createServerSupabaseClient();
 const {data:{user}}=await supabase.auth.getUser();
 if(user){
  const {error}=await supabase.from("kubofun_social_profiles").upsert({user_id:user.id,display_name:"Kubo trader",updated_at:new Date().toISOString()},{onConflict:"user_id",ignoreDuplicates:true});
  if(error) return NextResponse.json({error:"Could not prepare your trader profile."},{status:500});
 }
 const [profilesResult,followsResult,thesesResult]=await Promise.all([
  supabase.from("kubofun_social_profiles").select("user_id,username,display_name,avatar_url,bio,created_at").order("updated_at",{ascending:false}).limit(100),
  supabase.from("kubofun_social_follows").select("follower_user_id,followed_user_id").limit(5000),
  supabase.from("kubofun_token_theses").select("id,author_user_id,token_address,body,created_at").order("created_at",{ascending:false}).limit(3000)
 ]);
 if(profilesResult.error||followsResult.error||thesesResult.error) return NextResponse.json({error:"Could not load trader directory."},{status:500});
 const follows=followsResult.data??[], theses=thesesResult.data??[];
 const devUserIds=await getKuboDevUserIds((profilesResult.data??[]).map(p=>p.user_id));
 const traders=(profilesResult.data??[]).map(p=>{const authored=theses.filter(t=>t.author_user_id===p.user_id);return {...p,isDev:devUserIds.has(p.user_id),followers:follows.filter(f=>f.followed_user_id===p.user_id).length,following:follows.filter(f=>f.follower_user_id===p.user_id).length,thesisCount:authored.length,latestThesis:authored[0]??null,isFollowing:Boolean(user&&follows.some(f=>f.follower_user_id===user.id&&f.followed_user_id===p.user_id)),isSelf:user?.id===p.user_id};}).sort((a,b)=>b.followers-a.followers||b.thesisCount-a.thesisCount);
 return NextResponse.json({traders,signedIn:Boolean(user)},{headers:{"Cache-Control":"no-store"}});
}
