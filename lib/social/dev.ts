import { createSupabaseAdminClient } from "@/lib/supabase/admin";

// The KuboFun admin wallet is the sole source of DEV status.
// Leading zeroes are ignored because Starknet addresses may be displayed in
// their shortened numeric form while wallet identity records retain padding.
const KUBOFUN_ADMIN_WALLET = "0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066";

function normalizeStarknetAddress(value: string) {
  const hex = value.toLowerCase().replace(/^0x/, "").replace(/^0+/, "");
  return "0x" + (hex || "0");
}

export async function getKuboDevUserIds(userIds: string[]) {
  if (!userIds.length) return new Set<string>();
  const admin = createSupabaseAdminClient();
  const target = normalizeStarknetAddress(KUBOFUN_ADMIN_WALLET);
  const variants = new Set<string>([
    KUBOFUN_ADMIN_WALLET.toLowerCase(),
    KUBOFUN_ADMIN_WALLET.toUpperCase(),
    target,
    target.toUpperCase(),
  ]);
  const { data, error } = await admin
    .from("wallet_auth_identities")
    .select("user_id,address")
    .in("address", [...variants])
    .in("user_id", userIds);
  if (error) return new Set<string>();
  return new Set(
    (data ?? [])
      .filter((row) => typeof row.address === "string" && normalizeStarknetAddress(row.address) === target)
      .map((row) => row.user_id as string),
  );
}
