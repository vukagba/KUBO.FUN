import { NextRequest, NextResponse } from "next/server";

type MetadataRecord = {
  token_address: string;
  logo_url: string | null;
  banner_url: string | null;
  gallery_urls: string[];
};

function configuration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase server configuration is missing.");
  return { url: url.replace(/\/$/, ""), key };
}

function validAddress(value: string) {
  return /^0x[0-9a-f]{1,64}$/.test(value);
}

export async function GET(request: NextRequest) {
  try {
    const address = String(request.nextUrl.searchParams.get("address") || "").toLowerCase();
    if (!validAddress(address)) {
      return NextResponse.json({ success: false, error: "A valid token address is required." }, { status: 400 });
    }
    const { url, key } = configuration();
    const query = new URLSearchParams({
      token_address: "eq." + address,
      select: "token_address,logo_url,banner_url,gallery_urls",
      limit: "1",
    });
    const response = await fetch(url + "/rest/v1/token_metadata?" + query.toString(), {
      headers: { apikey: key, Authorization: "Bearer " + key },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      return NextResponse.json({ success: false, error: "Could not load token metadata." }, { status: 502 });
    }
    const rows = await response.json() as MetadataRecord[];
    return NextResponse.json({ success: true, metadata: rows[0] ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Could not load token metadata." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { url, key } = configuration();
    const body = await request.json() as {
      tokenAddress?: string;
      logoUrl?: string | null;
      bannerUrl?: string | null;
      galleryUrls?: string[];
    };
    const tokenAddress = String(body.tokenAddress || "").toLowerCase();
    if (!validAddress(tokenAddress)) {
      return NextResponse.json({ success: false, error: "Invalid token address." }, { status: 400 });
    }
    const record = {
      token_address: tokenAddress,
      logo_url: body.logoUrl || null,
      banner_url: body.bannerUrl || null,
      gallery_urls: Array.isArray(body.galleryUrls) ? body.galleryUrls : [],
    };
    const response = await fetch(url + "/rest/v1/token_metadata?on_conflict=token_address", {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(record),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      return NextResponse.json({ success: false, error: "Supabase could not save token metadata. Check the token_metadata table and its token_address unique constraint." }, { status: 502 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Could not save token metadata." }, { status: 500 });
  }
}
