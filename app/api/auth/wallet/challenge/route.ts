import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";

const STARKNET_MAINNET = "SN_MAIN";
const ADDRESS_LIMIT = 1n << 251n;

function normalizeAddress(value: unknown) {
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
    const address = normalizeAddress(body?.address);
    if (!address || body?.chainId !== STARKNET_MAINNET) {
      return NextResponse.json({ error: "Connect a valid Starknet Mainnet account to continue." }, { status: 400 });
    }

    const domain = request.nextUrl.host;
    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    const admin = createSupabaseAdminClient();
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = issuedAt + 300;
    const nonce = "0x" + randomBytes(31).toString("hex");

    const typedData = {
      types: {
        StarknetDomain: [
          { name: "name", type: "shortstring" },
          { name: "version", type: "shortstring" },
          { name: "chainId", type: "shortstring" },
          { name: "revision", type: "shortstring" },
        ],
        StarkSwapLogin: [
          { name: "statement", type: "string" },
          { name: "domain", type: "string" },
          { name: "address", type: "felt" },
          { name: "nonce", type: "felt" },
          { name: "issuedAt", type: "timestamp" },
          { name: "expirationTime", type: "timestamp" },
        ],
      },
      primaryType: "StarkSwapLogin",
      domain: { name: "StarkSwap", version: "1", chainId: STARKNET_MAINNET, revision: 1 },
      message: {
        statement: "Sign in to StarkSwap. This request does not make a transaction or spend funds.",
        domain,
        address,
        nonce,
        issuedAt,
        expirationTime: expiresAt,
      },
    };

    // Remove expired challenge rows so the server-only table stays bounded.
    await admin.from("wallet_auth_challenges").delete()
      .lt("expires_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    const { error } = await admin.from("wallet_auth_challenges").insert({
      nonce,
      chain_id: STARKNET_MAINNET,
      address,
      address_normalized: address,
      domain,
      user_id: user?.id ?? null,
      typed_data: typedData,
      expires_at: new Date(expiresAt * 1000).toISOString(),
    });

    if (error) {
      console.error("Wallet challenge insert failed:", error.message);
      return NextResponse.json({ error: "Unable to start wallet sign-in. Check the wallet-auth database migration." }, { status: 503 });
    }

    return NextResponse.json({ nonce, typedData, expiresAt });
  } catch (error) {
    console.error("Wallet challenge error:", error);
    return NextResponse.json({ error: "Wallet sign-in is not configured. Check the Supabase server settings and migration." }, { status: 503 });
  }
}


