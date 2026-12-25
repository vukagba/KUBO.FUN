import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PAGE_SIZE = 500;

function normalizeAddress(value: string): string {
  return `0x${BigInt(value).toString(16)}`;
}

export async function GET() {
  try {
    const admin = createSupabaseAdminClient();
    const launches: Record<string, any>[] = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await admin
        .from("kubo_factory_launches")
        .select(
          "token_address,transaction_hash,block_number,creator_address,token_name,token_symbol,quote_asset,quote_symbol,position_id,initial_tick,token_supply_raw,token_amount_in_pool_raw,token_decimals,price_status,initial_price_quote,initial_price_usd,current_price_quote,current_price_usd,indexed_at,updated_at",
        )
        .order("block_number", { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) throw error;
      const page = data ?? [];
      launches.push(...page);
      if (page.length < PAGE_SIZE) break;
    }

    const addresses = launches.map((row) => normalizeAddress(row.token_address));
    const metadataByAddress = new Map<string, Record<string, any>>();

    for (let offset = 0; offset < addresses.length; offset += PAGE_SIZE) {
      const batch = addresses.slice(offset, offset + PAGE_SIZE);
      if (batch.length === 0) continue;
      const { data, error } = await admin
        .from("token_metadata")
        .select("token_address,logo_url,description,website_url,x_url,telegram_url,metadata_version,updated_at")
        .in("token_address", batch);
      if (error) throw error;
      for (const row of data ?? []) {
        metadataByAddress.set(normalizeAddress(row.token_address), row);
      }
    }

    const tokens = launches.map((launch) => {
      const address = normalizeAddress(launch.token_address);
      const metadata = metadataByAddress.get(address);
      return {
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
    });

    return NextResponse.json(
      {
        success: true,
        registry: "KuboFun Token Registry",
        registryVersion: 1,
        chainId: "SN_MAIN",
        count: tokens.length,
        tokens,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
          "X-KuboFun-Registry-Version": "1",
        },
      },
    );
  } catch (error) {
    console.error(
      "KuboFun token registry list failed:",
      error instanceof Error ? error.message : "Unknown registry error",
    );
    return NextResponse.json(
      { success: false, error: "Token registry is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
