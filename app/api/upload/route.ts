import { NextResponse } from "next/server";


const BUCKET = "token-media";
const MAX_SIZE = 8 * 1024 * 1024;

const TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

const FOLDERS = ["logos", "banners", "gallery"];

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json(
        { success: false, error: "Storage configuration is missing." },
        { status: 500 }
      );
    }

    const form = await request.formData();
    const file = form.get("file");
    const folder = form.get("folder");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: "Please select an image." },
        { status: 400 }
      );
    }

    if (typeof folder !== "string" || !FOLDERS.includes(folder)) {
      return NextResponse.json(
        { success: false, error: "Invalid image category." },
        { status: 400 }
      );
    }

    const extension = TYPES[file.type];

    if (!extension) {
      return NextResponse.json(
        { success: false, error: "Only PNG, JPG and WebP images are accepted." },
        { status: 400 }
      );
    }

    if (file.size === 0 || file.size > MAX_SIZE) {
      return NextResponse.json(
        { success: false, error: "Images must be between 1 byte and 8 MB." },
        { status: 400 }
      );
    }

    const path = `${folder}/${crypto.randomUUID()}.${extension}`;
    const uploadUrl = `${supabaseUrl}/storage/v1/object/${BUCKET}/${path}`;

    const upload = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": file.type,
        "x-upsert": "false",
      },
      body: await file.arrayBuffer(),
      cache: "no-store",
    });

    if (!upload.ok) {
      const details = await upload.text();
      console.error("Supabase image upload failed:", details);

      return NextResponse.json(
        { success: false, error: "Image upload failed. Please try again." },
        { status: 502 }
      );
    }

    const publicUrl =
      `${supabaseUrl}/storage/v1/object/public/${BUCKET}/${path}`;

    return NextResponse.json({
      success: true,
      url: publicUrl,
      path,
      type: file.type,
      size: file.size,
    });
  } catch (error) {
    console.error("Image upload error:", error);

    return NextResponse.json(
      { success: false, error: "Unable to upload image." },
      { status: 500 }
    );
  }
}
