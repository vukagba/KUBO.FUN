import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import {
  encryptSessionPrivateKey,
  generateStarknetSessionKeyPair,
} from "@/lib/portfolio-treasury/session-key-crypto";

const STARKNET_MAINNET = "SN_MAIN";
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
    const ownerAddress = normalizeAddress(body?.ownerAddress);
    if (!ownerAddress) {
      return NextResponse.json({ error: "Connect a valid Starknet owner wallet first." }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Sign in before preparing an automated trading session." }, { status: 401 });
    }

    const admin = createSupabaseAdminClient();
    const { data: identity, error: identityError } = await admin
      .from("wallet_auth_identities")
      .select("address_normalized")
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("address_normalized", ownerAddress)
      .maybeSingle();

    if (identityError) throw identityError;
    if (!identity) {
      return NextResponse.json({ error: "This owner wallet is not linked to your signed-in KuboFun account." }, { status: 403 });
    }

    const pair = generateStarknetSessionKeyPair();
    const encryptedPrivateKey = encryptSessionPrivateKey(pair.privateKey, {
      userId: user.id,
      accountAddress: ownerAddress,
      chainId: STARKNET_MAINNET,
      publicKey: pair.publicKey,
    });

    // Expire only stale setup requests. Multiple pending sessions are needed
    // when the owner creates several independent child accounts in one batch.
    const now = new Date();
    const { error: revokeError } = await admin
      .from("portfolio_session_keys")
      .update({ status: "revoked", updated_at: now.toISOString() })
      .eq("user_id", user.id)
      .eq("status", "pending")
      .lt("setup_expires_at", now.toISOString());
    if (revokeError) throw revokeError;

    const setupExpiresAt = new Date(now.getTime() + 15 * 60 * 1000);
    const sessionExpiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const { data: record, error: insertError } = await admin
      .from("portfolio_session_keys")
      .insert({
        user_id: user.id,
        chain_id: STARKNET_MAINNET,
        owner_address: ownerAddress,
        session_public_key: pair.publicKey,
        encrypted_private_key: encryptedPrivateKey,
        status: "pending",
        expires_at: sessionExpiresAt.toISOString(),
        setup_expires_at: setupExpiresAt.toISOString(),
      })
      .select("id, session_public_key, expires_at, setup_expires_at")
      .single();

    if (insertError || !record) throw insertError || new Error("Session setup could not be saved.");

    return NextResponse.json({
      sessionId: record.id,
      sessionPublicKey: record.session_public_key,
      sessionExpiresAt: record.expires_at,
      setupExpiresAt: record.setup_expires_at,
      permissions: [
        "Call only this child account's trade entrypoint",
        "Trade only with tokens explicitly allowlisted by the child-account owner",
        "Use only exact Ekubo pool keys approved by the child-account owner (token pair, fee, tick spacing, and extension)",
        "Respect token-specific per-trade and UTC-day input-spend limits",
        "No token transfers, approvals, recovery, ownership changes, or session management",
      ],
    });
  } catch (error) {
    console.error("Portfolio session preparation failed.");
    return NextResponse.json({
      error: "A secure trading session could not be prepared. Check the session-key encryption configuration.",
    }, { status: 503 });
  }
}
