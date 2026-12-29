import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to upload a profile photo." }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose an image first." }, { status: 400 });
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return NextResponse.json({ error: "Use a JPG, PNG or WebP image." }, { status: 400 });
  }
  if (file.size > 3 * 1024 * 1024) return NextResponse.json({ error: "Profile photos must be 3 MB or smaller." }, { status: 400 });

  const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/png" ? "png" : "webp";
  const path = user.id + "/avatar." + extension;
  const { error: uploadError } = await supabase.storage.from("kubofun-avatars").upload(path, file, {
    upsert: true, contentType: file.type, cacheControl: "3600"
  });
  if (uploadError) return NextResponse.json({ error: "Photo upload is not ready yet. Please try again shortly." }, { status: 500 });

  const { data } = supabase.storage.from("kubofun-avatars").getPublicUrl(path);
  const { error: profileError } = await supabase.from("kubofun_social_profiles").upsert({
    user_id: user.id, avatar_url: data.publicUrl, updated_at: new Date().toISOString()
  }, { onConflict: "user_id" });
  if (profileError) return NextResponse.json({ error: "Photo uploaded, but the profile could not be updated." }, { status: 500 });
  return NextResponse.json({ success: true, avatarUrl: data.publicUrl });
}
