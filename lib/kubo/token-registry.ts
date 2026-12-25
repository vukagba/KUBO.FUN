import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ADDRESS_LIMIT = 1n << 251n;

export function normalizeRegistryAddress(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n || parsed >= ADDRESS_LIMIT) return null;
    return `0x${parsed.toString(16)}`;
  } catch {
    return null;
  }
}

export function registryLogoPath(address: string): string {
  return `/api/tokens/${address}/logo`;
}

const LAUNCH_COLUMNS =
  "token_address,transaction_hash,block_number,creator_address,token_name,token_symbol,quote_asset,quote_symbol,position_id,initial_tick,token_supply_raw,token_amount_in_pool_raw,token_decimals,launch_fee_strk,indexed_at";

export type RegistryLookup =
  | { kind: "all"; limit: number; offset: number }
  | { kind: "address"; address: string }
  | { kind: "symbol"; symbol: string };

export async function loadTokenRegistry(lookup: RegistryLookup) {
  const admin = createSupabaseAdminClient();
  let query = admin
    .from("kubo_factory_launches")
    .select(LAUNCH_COLUMNS)
    .order("block_number", { ascending: false });

  if (lookup.kind === "address") {
    query = query.eq("token_address", lookup.address);
  } else if (lookup.kind === "symbol") {
    query = query.ilike("token_symbol", lookup.symbol);
  } else {
    query = query.range(lookup.offset, lookup.offset + lookup.limit - 1);
  }

  if (lookup.kind !== "all") query = query.limit(2);

  const { data: launches, error: launchError } = await query;
  if (launchError) throw new Error("The verified token registry is temporarily unavailable.");

  const rows = launches ?? [];
  const addresses = rows
    .map((row) => normalizeRegistryAddress(row.token_address))
    .filter((value): value is string => value !== null);

  const metadataByAddress = new Map<string, Record<string, unknown>>();
  if (addresses.length > 0) {
    const { data: metadata, error: metadataError } = await admin
      .from("token_metadata")
      .select("token_address,logo_url,description,website_url,x_url,telegram_url,metadata_version,updated_at")
      .in("token_address", addresses);

    if (metadataError) {
      throw new Error("Token profile metadata is temporarily unavailable.");
    }

    for (const item of metadata ?? []) {
      const address = normalizeRegistryAddress(item.token_address);
      if (address) metadataByAddress.set(address, item as Record<string, unknown>);
    }
  }

  const factoryAddress = normalizeRegistryAddress(
    process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS,
  );

  return rows.flatMap((launch) => {
    const address = normalizeRegistryAddress(launch.token_address);
    if (!address) return [];

    const metadata = metadataByAddress.get(address);
    const logoUrl = metadata?.logo_url ? registryLogoPath(address) : null;

    return [{
      chain: "starknet",
      chain_id: "SN_MAIN",
      contract_address: address,
      name: launch.token_name,
      symbol: launch.token_symbol,
      decimals: launch.token_decimals ?? null,
      logo_url: logoUrl,
      description: metadata?.description ?? null,
      website: metadata?.website_url ?? null,
      socials: {
        x: metadata?.x_url ?? null,
        telegram: metadata?.telegram_url ?? null,
      },
      metadata_version: Number(metadata?.metadata_version ?? 1),
      metadata_updated_at: metadata?.updated_at ?? launch.indexed_at,
      provenance: {
        verified: true,
        source: "KuboFun TokenLaunched factory event",
        factory_address: factoryAddress,
        transaction_hash: launch.transaction_hash,
        block_number: launch.block_number,
        creator_address: launch.creator_address,
        quote_asset: launch.quote_asset,
        quote_symbol: launch.quote_symbol,
        position_id: String(launch.position_id),
        initial_tick: launch.initial_tick,
        token_supply_raw: String(launch.token_supply_raw),
        token_amount_in_pool_raw: String(launch.token_amount_in_pool_raw),
        launch_fee_strk: String(launch.launch_fee_strk),
      },
      source: "KuboFun",
    }];
  });
}
