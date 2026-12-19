import { NextResponse } from "next/server";

/**
 * The legacy sale-contract event indexer is disabled. Kubo trade history
 * will be sourced from direct Ekubo pool and custody events.
 */
export async function GET() {
  return NextResponse.json(
    {
      success: true,
      source: "kubo-direct-ekubo",
      count: 0,
      trades: [],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
