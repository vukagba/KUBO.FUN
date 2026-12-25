import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ADDRESS_PATTERN = /^0x[0-9a-f]{1,64}$/i;
const SYMBOL_PATTERN = /^[a-zA-Z0-9._-]{1,20}$/;

function normalizeAddress(value: string): string {
  const parsed = BigInt(value);
  if (parsed <= 0n || parsed >= (1n << 251n)) {
    throw new Error("Invalid Starknet contract address.");
  }
  return `0x${parsed.toString(16)}`;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ identifier: string }> },
) {
  try {
    const { identifier: rawIdentifier } = await context.params;
    const identifier = decodeURIComponent(rawIdentifier).trim();
    const byAddress = ADDRESS_PATTERN.test(identifier);
    if (!byAddress && !SYMBOL_PATTERN.test(identifier)) {
      return NextResponse.json(
        { success: false, error: "Use a Starknet contract address or token symbol." },
        { status: 400 },
      );
    }

    const admin = createSupabaseAdminClient();
    const launchQuery = admin
      .from("kubo_factory_launches")
      .select(
        "token_address,transaction_hash,block_number,creator_address,token_name,token_symbol,quote_asset,quote_symbol,position_id,token_decimals,price_status,initial_price_quote,initial_price_usd,current_price_quote,current_price_usd,indexed_at,updated_at",
      );

    const { data, error } = byAddress
      ? await launchQuery.eq("token_address", normalizeAddress(identifier)).order("block_number", { ascending: false }).limit(2)
      : await launchQuery.eq("token_symbol", identifier.toUpperCase()).order("block_number", { ascending: false }).limit(2);
    if (error) throw error;

    if (!data?.length) {
      return NextResponse.json(
        { success: false, error: "Token not found in the verified KuboFun launch registry." },
        { status: 404 },
      );
    }

    if (!byAddress && data.length > 1) {
      return NextResponse.json(
        {
          success: false,
          error: "This symbol matches multiple launched tokens. Look up the token by contract address.",
          matches: data.map((row) => ({
            address: normalizeAddress(row.token_address),
            name: row.token_name,
            symbol: row.token_symbol,
            blockNumber: row.block_number,
          })),
        },
        { status: 409 },
      );
    }

    const launch = data[0];
    const address = normalizeAddress(launch.token_address);
    const { data: metadata, error: metadataError } = await admin
      .from("token_metadata")
      .select("logo_url,description,website_url,x_url,telegram_url,metadata_version,updated_at")
      .eq("token_address", address)
      .maybeSingle();

    if (metadataError) throw metadataError;

    const token = {
      chainId: "SN_MAIN",
      network: "Starknet Mainnet",
      address,
      name: launch.token_name,
      symbol: launch.token_symbol,
      decimals: launch.token_decimals ?? 18,
      logoURI: metadata?.logo_url ?? null,
      description: metadata?.description ?? null,
      website: metadata?.website_url ?? null,
      socials: {
        x: metadata?.x_url ?? null,
        telegram: metadata?.telegram_url ?? null,
      },
      provenance: {
        verified: true,
        factoryLaunchTransaction: launch.transaction_hash,
        blockNumber: launch.block_number,
        creator: normalizeAddress(launch.creator_address),
        quoteAsset: normalizeAddress(launch.quote_asset),
        quoteSymbol: launch.quote_symbol,
        positionId: String(launch.position_id),
      },
      market: {
        priceStatus: launch.price_status,
        initialPriceQuote: launch.initial_price_quote,
        initialPriceUsd: launch.initial_price_usd,
        currentPriceQuote: launch.current_price_quote,
        currentPriceUsd: launch.current_price_usd,
      },
      metadataVersion: metadata?.metadata_version ?? 1,
      updatedAt: metadata?.updated_at ?? launch.updated_at ?? launch.indexed_at,
    };

    return NextResponse.json(
      { success: true, registry: "KuboFun Token Registry", registryVersion: 1, token },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
          "X-KuboFun-Registry-Version": "1",
        },
      },
    );
  } catch (error) {
    console.error(
      "KuboFun token registry lookup failed:",
      error instanceof Error ? error.message : "Unknown registry error",
    );
    return NextResponse.json(
      { success: false, error: "Token registry is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
