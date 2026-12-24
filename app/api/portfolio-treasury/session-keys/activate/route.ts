import { NextRequest, NextResponse } from "next/server";
import { RpcProvider } from "starknet";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import {
  decryptSessionPrivateKey,
  encryptSessionPrivateKey,
  type EncryptedSessionKey,
} from "@/lib/portfolio-treasury/session-key-crypto";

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

function normalizeFelt(value: unknown): string | null {
  if (typeof value !== "string" || !/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed < 0n) return null;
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
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
    const accountAddress = normalizeAddress(body?.accountAddress);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) || !accountAddress) {
      return NextResponse.json({ error: "The session or child-account address is invalid." }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Sign in before activating an automated trading session." }, { status: 401 });
    }

    const admin = createSupabaseAdminClient();
    const { data: record, error: readError } = await admin
      .from("portfolio_session_keys")
      .select("id, user_id, owner_address, session_public_key, encrypted_private_key, status, expires_at, setup_expires_at")
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .gt("setup_expires_at", new Date().toISOString())
      .maybeSingle();

    if (readError) throw readError;
    if (!record) {
      return NextResponse.json({ error: "This session setup has expired or is no longer active. Prepare a new session." }, { status: 409 });
    }

    const expectedClassHash = normalizeFelt(process.env.KUBOFUN_CHILD_ACCOUNT_CLASS_HASH);
    if (!expectedClassHash) {
      return NextResponse.json({ error: "Smart-account verification is not configured yet." }, { status: 503 });
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const actualClassHash = normalizeFelt(await provider.getClassHashAt(accountAddress));
    if (!actualClassHash || actualClassHash !== expectedClassHash) {
      return NextResponse.json({ error: "This address is not a verified KuboFun child smart account." }, { status: 409 });
    }

    const managerAddress = normalizeAddress(process.env.NEXT_PUBLIC_PORTFOLIO_SMART_ACCOUNT_MANAGER_ADDRESS);
    if (!managerAddress) {
      return NextResponse.json({ error: "Smart-account manager is not configured yet." }, { status: 503 });
    }

    const [ownerResult, publicKeyResult, expiryResult, managerResult, walletIdResult, registeredResult] = await Promise.all([
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_owner", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_session_public_key", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_session_expiry", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_manager", calldata: [] }),
      provider.callContract({ contractAddress: accountAddress, entrypoint: "get_wallet_id", calldata: [] }),
      provider.callContract({
        contractAddress: managerAddress,
        entrypoint: "is_registered_wallet",
        calldata: [record.owner_address, accountAddress],
      }),
    ]);
    const walletId = Number(BigInt(walletIdResult[0] ?? "0"));
    const isRegistered = BigInt(registeredResult[0] ?? "0") !== 0n;

    const onchainOwner = normalizeAddress(ownerResult[0]);
    const onchainPublicKey = normalizeFelt(publicKeyResult[0]);
    const onchainExpiry = BigInt(expiryResult[0] ?? "0");
    const expectedOwner = normalizeAddress(record.owner_address);
    const expectedPublicKey = normalizeFelt(record.session_public_key);
    const expectedExpiry = BigInt(Math.floor(new Date(record.expires_at).getTime() / 1000));

    if (
      !onchainOwner ||
      !onchainPublicKey ||
      onchainOwner !== expectedOwner ||
      onchainPublicKey !== expectedPublicKey ||
      normalizeAddress(managerResult[0]) !== managerAddress ||
      !Number.isSafeInteger(walletId) || walletId < 1 ||
      normalizeAddress(registeredWallet[0]) !== accountAddress ||
      onchainExpiry <= BigInt(Math.floor(Date.now() / 1000)) ||
      (onchainExpiry > expectedExpiry ? onchainExpiry - expectedExpiry : expectedExpiry - onchainExpiry) > 60n
    ) {
      return NextResponse.json({
        error: "The child account does not match the owner and session key prepared for this setup.",
      }, { status: 409 });
    }

    const privateKey = decryptSessionPrivateKey(
      record.encrypted_private_key as EncryptedSessionKey,
      {
        userId: user.id,
        accountAddress: record.owner_address,
        chainId: STARKNET_MAINNET,
        publicKey: record.session_public_key,
      },
    );

    const encryptedPrivateKey = encryptSessionPrivateKey(privateKey, {
      userId: user.id,
      accountAddress,
      chainId: STARKNET_MAINNET,
      publicKey: record.session_public_key,
    });

    // Retire any previous active signer for this child before activating its replacement.
    // The on-chain public key was verified above, so the old key is already unusable.
    const now = new Date().toISOString();
    const { error: retireError } = await admin
      .from("portfolio_session_keys")
      .update({ status: "revoked", updated_at: now })
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("account_address", accountAddress)
      .eq("status", "active");
    if (retireError) throw retireError;

    const { data: activated, error: activateError } = await admin
      .from("portfolio_session_keys")
      .update({
        account_address: accountAddress,
        encrypted_private_key: encryptedPrivateKey,
        status: "active",
        updated_at: now,
      })
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .eq("status", "pending")
      .is("account_address", null)
      .gt("expires_at", now)
      .select("id, account_address, session_public_key, status")
      .maybeSingle();

    if (activateError) throw activateError;
    if (!activated) {
      return NextResponse.json({ error: "The session was already activated or expired. Refresh the wallet list." }, { status: 409 });
    }

    return NextResponse.json({
      sessionId: activated.id,
      accountAddress: activated.account_address,
      sessionPublicKey: activated.session_public_key,
      status: activated.status,
    });
  } catch (error) {
    console.error("Portfolio session activation failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({
      error: "The child account could not be verified for session activation.",
    }, { status: 503 });
  }
}
