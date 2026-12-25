import { NextRequest, NextResponse } from "next/server";
import { loadTokenRegistry } from "@/lib/kubo/token-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const rawLimit = Number(request.nextUrl.searchParams.get("limit") ?? "100");
  const rawOffset = Number(request.nextUrl.searchParams.get("offset") ?? "0");

  if (
    !Number.isInteger(rawLimit) ||
    rawLimit < 1 ||
    rawLimit > 200 ||
    !Number.isInteger(rawOffset) ||
    rawOffset < 0 ||
    rawOffset > 100_000
  ) {
    return NextResponse.json(
      { success: false, error: "limit must be 1–200 and offset must be a non-negative integer." },
      { status: 400 },
    );
  }

  try {
    const tokens = await loadTokenRegistry(
      { kind: "all", limit: rawLimit, offset: rawOffset },
      request.nextUrl.origin,
    );

    return NextResponse.json({
      success: true,
      schema_version: "1.0.0",
      chain: "starknet",
      chain_id: "SN_MAIN",
      count: tokens.length,
      limit: rawLimit,
      offset: rawOffset,
      tokens,
    }, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
    });
  } catch (error) {
    console.error("Public token registry read failed:", error);
    return NextResponse.json(
      { success: false, error: "The token registry is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
