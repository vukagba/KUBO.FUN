import { randomUUID } from "node:crypto";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { NextRequest, NextResponse } from "next/server";
import { RpcProvider, type TypedData } from "starknet";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

const STARKNET_MAINNET = "SN_MAIN";
const RPC_URL = process.env.STARKNET_RPC_URL || KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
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

function validSignature(value: unknown): value is string[] {
  // Wallet Standard signatures are BigNumberish strings. Wallets may return
  // either hexadecimal (0x...) or decimal strings; both are valid Starknet
  // signature encodings and are accepted by starknet.js.
  return Array.isArray(value) && value.length >= 2 && value.length <= 8
    && value.every((part) =>
      typeof part === "string" && /^(?:0x[0-9a-fA-F]+|[0-9]+)$/i.test(part)
    );
}

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  let createdUserId: string | null = null;

  try {
    const body = await request.json();
    const address = normalizeAddress(body?.address);
    const nonce = typeof body?.nonce === "string" ? body.nonce : "";
    const signature = body?.signature;
    if (!address || body?.chainId !== STARKNET_MAINNET || !/^0x[0-9a-f]{62}$/.test(nonce) || !validSignature(signature)) {
      return NextResponse.json({ error: "The wallet sign-in response is invalid." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data: challenge, error: challengeError } = await admin
      .from("wallet_auth_challenges")
      .select("nonce, chain_id, address_normalized, domain, user_id, typed_data")
      .eq("nonce", nonce)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("address_normalized", address)
      .is("consumed_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (challengeError || !challenge) {
      return NextResponse.json({ error: "This sign-in request has expired or has already been used. Please try again." }, { status: 401 });
    }
    if (challenge.domain !== request.nextUrl.host) {
      return NextResponse.json({ error: "This sign-in request belongs to a different app domain." }, { status: 401 });
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch });
    let signatureValid = false;
    try {
      signatureValid = await provider.verifyMessageInStarknet(
        challenge.typed_data as TypedData,
        signature as Parameters<RpcProvider["verifyMessageInStarknet"]>[1],
        address,
      );
    } catch (error) {
      console.error("Starknet signature verification failed:", error instanceof Error ? error.name : "UnknownError");
      return NextResponse.json({ error: "Could not verify the signature on Starknet. Please try again." }, { status: 503 });
    }
    if (!signatureValid) {
      return NextResponse.json({ error: "The wallet signature could not be verified." }, { status: 401 });
    }

    // Atomic compare-and-set: only one request can consume this valid nonce.
    const { data: consumed, error: consumeError } = await admin
      .from("wallet_auth_challenges")
      .update({ consumed_at: new Date().toISOString() })
      .eq("nonce", nonce)
      .is("consumed_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("nonce")
      .maybeSingle();
    if (consumeError || !consumed) {
      return NextResponse.json({ error: "This sign-in request has already been used. Please try again." }, { status: 409 });
    }

    const { data: existingIdentity, error: identityError } = await admin
      .from("wallet_auth_identities")
      .select("user_id")
      .eq("chain_id", STARKNET_MAINNET)
      .eq("address_normalized", address)
      .maybeSingle();
    if (identityError) throw identityError;

    // Existing signed-in email users can link their wallet to that same account.
    if (challenge.user_id) {
      if (existingIdentity && existingIdentity.user_id !== challenge.user_id) {
        return NextResponse.json({ error: "This wallet is already linked to another KuboFun account. Sign in to that account first." }, { status: 409 });
      }
      if (!existingIdentity) {
        const { error } = await admin.from("wallet_auth_identities").insert({
          user_id: challenge.user_id,
          chain_id: STARKNET_MAINNET,
          address,
          address_normalized: address,
        });
        if (error) throw error;
      }
      return NextResponse.json({ linked: true });
    }

    let userId = existingIdentity?.user_id as string | undefined;
    if (!userId) {
      // Wallet-only accounts use a random internal email. No email is requested or sent.
      const internalEmail = "wallet-" + randomUUID() + "@wallet.kubofun.invalid";
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: internalEmail,
        email_confirm: true,
        user_metadata: { auth_method: "wallet", wallet_address: address, wallet_chain: STARKNET_MAINNET },
      });
      if (createError || !created.user) throw createError || new Error("Unable to create the wallet account.");

      createdUserId = created.user.id;
      userId = created.user.id;
      const { error: linkError } = await admin.from("wallet_auth_identities").insert({
        user_id: userId,
        chain_id: STARKNET_MAINNET,
        address,
        address_normalized: address,
      });

      if (linkError) {
        // A concurrent first login may have inserted this address first.
        await admin.auth.admin.deleteUser(createdUserId);
        createdUserId = null;
        const { data: racedIdentity, error: raceError } = await admin
          .from("wallet_auth_identities")
          .select("user_id")
          .eq("chain_id", STARKNET_MAINNET)
          .eq("address_normalized", address)
          .maybeSingle();
        if (raceError || !racedIdentity) throw linkError;
        userId = racedIdentity.user_id;
      }
    }

    if (!userId) throw new Error("Wallet account could not be resolved.");

    const { data: account, error: accountError } = await admin.auth.admin.getUserById(userId);
    if (accountError || !account.user?.email) throw accountError || new Error("Wallet account email is unavailable.");
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: account.user.email,
    });
    if (linkError || !link.properties?.hashed_token) {
      throw linkError || new Error("Unable to create a secure wallet session.");
    }

    return NextResponse.json({ linked: false, tokenHash: link.properties.hashed_token });
  } catch (error) {
    if (createdUserId) {
      try { await createSupabaseAdminClient().auth.admin.deleteUser(createdUserId); }
      catch { /* Preserve the original error. */ }
    }
    console.error("Wallet sign-in verification failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Wallet sign-in could not be completed. Please try again." }, { status: 503 });
  }
}


