import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json(
        { success: false, error: "Supabase server configuration is missing." },
        { status: 500 }
      );
    }

    const body = await request.json();
    const tokenAddress = String(body.tokenAddress || "").toLowerCase();

    if (!/^0x[0-9a-f]{1,64}$/.test(tokenAddress)) {
      return NextResponse.json(
        { success: false, error: "Invalid token address." },
        { status: 400 }
      );
    }

    const description = typeof body.description === "string" ? body.description.trim() : "";
    const websiteUrl = typeof body.websiteUrl === "string" ? body.websiteUrl.trim() : "";
    const xUrl = typeof body.xUrl === "string" ? body.xUrl.trim() : "";
    const telegramUrl = typeof body.telegramUrl === "string" ? body.telegramUrl.trim() : "";

    if (description.length > 500 || websiteUrl.length > 200 || xUrl.length > 200 || telegramUrl.length > 200) {
      return NextResponse.json(
        { success: false, error: "Token profile fields exceed the allowed length." },
        { status: 400 }
      );
    }

    for (const value of [websiteUrl, xUrl, telegramUrl]) {
      if (!value) continue;
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Invalid protocol");
      } catch {
        return NextResponse.json(
          { success: false, error: "Website and social links must be valid HTTP or HTTPS URLs." },
          { status: 400 }
        );
      }
    }

    const record = {
      token_address: tokenAddress,
      logo_url: body.logoUrl || null,
      banner_url: body.bannerUrl || null,
      gallery_urls: Array.isArray(body.galleryUrls) ? body.galleryUrls : [],
      description: description || null,
      website_url: websiteUrl || null,
      x_url: xUrl || null,
      telegram_url: telegramUrl || null
    };

    const response = await fetch(
      `${supabaseUrl}/rest/v1/token_metadata?on_conflict=token_address`,
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify(record),
        cache: "no-store",
      }
    );

    if (!response.ok) {
      const detail = await response.text();
      console.error("Supabase metadata save failed:", response.status, detail);
      return NextResponse.json(
        { success: false, error: "Supabase could not save token metadata. Check the token_metadata table and its token_address unique constraint." },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Token metadata save error:", error);
    return NextResponse.json(
      { success: false, error: "Could not save token metadata." },
      { status: 500 }
    );
  }
}


export async function GET(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json(
        { success: false, error: "Supabase server configuration is missing." },
        { status: 500 }
      );
    }

    const tokenAddress = String(request.nextUrl.searchParams.get("tokenAddress") || "").toLowerCase();
    if (!/^0x[0-9a-f]{1,64}$/.test(tokenAddress)) {
      return NextResponse.json(
        { success: false, error: "Invalid token address." },
        { status: 400 }
      );
    }

    const query = new URLSearchParams({
      select: "description,website_url,x_url,telegram_url,logo_url,banner_url,gallery_urls",
      token_address: `eq.${tokenAddress}`,
      limit: "1",
    });
    const response = await fetch(`${supabaseUrl}/rest/v1/token_metadata?${query.toString()}`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error("Supabase metadata read failed:", response.status, detail);
      return NextResponse.json(
        { success: false, error: "Could not load token metadata." },
        { status: 502 }
      );
    }

    const rows = await response.json();
    return NextResponse.json({ success: true, metadata: Array.isArray(rows) ? rows[0] ?? null : null });
  } catch (error) {
    console.error("Token metadata read error:", error);
    return NextResponse.json(
      { success: false, error: "Could not load token metadata." },
      { status: 500 }
    );
  }
}
