import { NextResponse } from "next/server";

/**
 * Kubo's legacy StarkLaunch factory/indexer is intentionally disconnected.
 * Direct-Ekubo launch events will be indexed here after the new factory ABI
 * and deployment configuration are finalized.
 */
export async function GET() {
  return NextResponse.json(
    {
      success: true,
      source: "kubo-direct-ekubo",
      configured: Boolean(process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS),
      count: 0,
      launches: [],
      strk_usd_price: null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
