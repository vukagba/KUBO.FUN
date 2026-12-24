import { NextRequest, NextResponse } from "next/server";
import { RpcProvider } from "starknet";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";

const STARKNET_MAINNET = "SN_MAIN";
const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const ADDRESS_LIMIT = 1n << 251n;

function normalizeAddress(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n || parsed >= ADDRESS_LIMIT) return null;
    return "0x" + parsed.toString(16);
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const accountAddress = normalizeAddress(body?.accountAddress);
    if (!accountAddress) {
      return NextResponse.json({ error: "A valid child-account address is required." }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Sign in before updating the session status." }, { status: 401 });
    }

    const admin = createSupabaseAdminClient();
    const { data: session, error: sessionError } = await admin
      .from("portfolio_session_keys")
      .select("id, owner_address, session_public_key, status")
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("account_address", accountAddress)
      .eq("status", "active")
      .maybeSingle();

    if (sessionError) throw sessionError;
    if (!session) {
      return NextResponse.json({ status: "revoked" });
    }

    const ownerAddress = normalizeAddress(session.owner_address);
    if (!ownerAddress) {
      return NextResponse.json({ error: "The session owner record is invalid." }, { status: 409 });
    }

    const { data: identity, error: identityError } = await admin
      .from("wallet_auth_identities")
      .select("address_normalized")
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("address_normalized", ownerAddress)
      .maybeSingle();

    if (identityError) throw identityError;
    if (!identity) {
      return NextResponse.json({ error: "The owner wallet is not linked to this account." }, { status: 403 });
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const [onchainOwner, onchainPublicKey] = await Promise.all([
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_owner", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_session_public_key", calldata: [] }),
    ]);

    const publicKey = BigInt(onchainPublicKey[0] ?? "0");
    if (normalizeAddress(onchainOwner[0]) !== ownerAddress || publicKey !== 0n) {
      return NextResponse.json({
        error: "The on-chain session has not been revoked yet. Revoke it directly from the child account owner wallet first.",
      }, { status: 409 });
    }

    const { error: updateError } = await admin
      .from("portfolio_session_keys")
      .update({ status: "revoked", updated_at: new Date().toISOString() })
      .eq("id", session.id)
      .eq("user_id", user.id)
      .eq("status", "active");

    if (updateError) throw updateError;
    return NextResponse.json({ status: "revoked" });
  } catch (error) {
    console.error("Portfolio session revoke sync failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "The revoked session status could not be synchronized." }, { status: 503 });
  }
}
