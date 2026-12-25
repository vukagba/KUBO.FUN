import { NextRequest, NextResponse } from "next/server";
import {
  loadTokenRegistry,
  normalizeRegistryAddress,
} from "@/lib/kubo/token-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ identifier: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const { identifier: rawIdentifier } = await context.params;
  const address = normalizeRegistryAddress(rawIdentifier);
  const symbol = rawIdentifier.trim();

  if (!address && !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(symbol)) {
    return NextResponse.json(
      { success: false, error: "Provide a valid Starknet contract address or token symbol." },
      { status: 400 },
    );
  }

  try {
    const tokens = await loadTokenRegistry(
      address ? { kind: "address", address } : { kind: "symbol", symbol },
      request.nextUrl.origin,
    );

    if (tokens.length === 0) {
      return NextResponse.json(
        { success: false, error: "Token not found in the verified KuboFun launch registry." },
        { status: 404 },
      );
    }

    if (tokens.length > 1) {
      return NextResponse.json({
        success: false,
        error: "This symbol is used by multiple tokens. Look up the token by contract address.",
        code: "AMBIGUOUS_SYMBOL",
        matches: tokens.map((token) => ({
          name: token.name,
          symbol: token.symbol,
          contract_address: token.contract_address,
        })),
      }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      schema_version: "1.0.0",
      token: tokens[0],
    }, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
    });
  } catch (error) {
    console.error("Public token lookup failed:", error);
    return NextResponse.json(
      { success: false, error: "The token registry is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
