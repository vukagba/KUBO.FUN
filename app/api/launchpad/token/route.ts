import { NextResponse } from "next/server";

/**
 * Legacy bonding-curve reads are disabled. This endpoint will be restored
 * against Kubo's direct-Ekubo factory and position-custody events.
 */
export async function GET() {
  return NextResponse.json(
    {
      success: false,
      error: "Kubo direct-Ekubo launch indexing is not configured yet. Legacy curve reads are disabled.",
    },
    {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
