import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizeRegistryAddress } from "@/lib/kubo/token-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ identifier: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  const { identifier } = await context.params;
  const address = normalizeRegistryAddress(identifier);
  if (!address) {
    return NextResponse.json({ error: "Invalid token address." }, { status: 400 });
  }

  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("token_metadata")
      .select("logo_url")
      .eq("token_address", address)
      .maybeSingle();

    if (error) throw error;
    if (!data?.logo_url) {
      return NextResponse.json({ error: "Token logo not found." }, { status: 404 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!supabaseUrl) throw new Error("Supabase storage is not configured.");

    const logoUrl = new URL(data.logo_url);
    const configuredOrigin = new URL(supabaseUrl).origin;
    if (
      logoUrl.origin !== configuredOrigin ||
      !logoUrl.pathname.startsWith("/storage/v1/object/public/token-media/logos/")
    ) {
      return NextResponse.json({ error: "Stored logo URL is not a trusted token-media object." }, { status: 502 });
    }

    return NextResponse.redirect(logoUrl, {
      status: 307,
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400" },
    });
  } catch (error) {
    console.error("Public token logo lookup failed:", error);
    return NextResponse.json(
      { error: "Token logo is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
