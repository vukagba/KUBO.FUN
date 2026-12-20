import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { verifyKuboLaunchEvent } from "@/lib/kubo/verify-launch-event";


const CHAIN_ID = "SN_MAIN";

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const address = body?.address;
    const tokenAddress = body?.tokenAddress;
    const transactionHash = body?.transactionHash;

    if (
      typeof address !== "string" ||
      typeof tokenAddress !== "string" ||
      typeof transactionHash !== "string" ||
      body?.chainId !== CHAIN_ID
    ) {
      return NextResponse.json({ error: "A Mainnet wallet, token and launch transaction are required." }, { status: 400 });
    }

    const launch = await verifyKuboLaunchEvent({
      transactionHash,
      tokenAddress,
      creatorAddress: address,
    });

    const admin = createSupabaseAdminClient();

    const { data: existing, error: existingError } = await admin
      .from("token_metadata")
      .select("token_address")
      .eq("token_address", launch.tokenAddress)
      .maybeSingle();

    if (existingError) throw existingError;

    if (existing) {
      return NextResponse.json(
        { error: "This token profile has already been submitted. Creators cannot edit profiles after launch." },
        { status: 409 }
      );
    }

    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = issuedAt + 300;
    const nonce = `0x${randomBytes(31).toString("hex")}`;
    const domain = request.nextUrl.host;

    const typedData = {
      types: {
        StarknetDomain: [
          { name: "name", type: "shortstring" },
          { name: "version", type: "shortstring" },
          { name: "chainId", type: "shortstring" },
          { name: "revision", type: "shortstring" },
        ],
        KuboFunCreatorProfile: [
          { name: "statement", type: "string" },
          { name: "domain", type: "string" },
          { name: "address", type: "felt" },
          { name: "tokenAddress", type: "felt" },
          { name: "transactionHash", type: "felt" },
          { name: "nonce", type: "felt" },
          { name: "issuedAt", type: "timestamp" },
          { name: "expirationTime", type: "timestamp" },
        ],
      },
      primaryType: "KuboFunCreatorProfile",
      domain: {
        name: "KuboFun",
        version: "1",
        chainId: CHAIN_ID,
        revision: 1,
      },
      message: {
        statement: "Authorize the initial KuboFun token profile submission. This is a signature only, not a transaction, and does not spend funds.",
        domain,
        address: launch.creatorAddress,
        tokenAddress: launch.tokenAddress,
        transactionHash: launch.transactionHash,
        nonce,
        issuedAt,
        expirationTime: expiresAt,
      },
    };

    await admin.from("wallet_auth_challenges")
      .delete()
      .lt("expires_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    const { error: insertError } = await admin
      .from("wallet_auth_challenges")
      .insert({
        nonce,
        chain_id: CHAIN_ID,
        address: launch.creatorAddress,
        address_normalized: launch.creatorAddress,
        domain,
        user_id: null,
        typed_data: typedData,
        expires_at: new Date(expiresAt * 1000).toISOString(),
      });

    if (insertError) {
      console.error("Creator profile challenge insert failed:", insertError.message);
      return NextResponse.json({ error: "Could not create the creator profile challenge. Check the wallet-auth migration." }, { status: 503 });
    }

    return NextResponse.json({
      nonce,
      typedData,
      expiresAt,
      tokenAddress: launch.tokenAddress,
    });
  } catch (error) {
    console.error("Creator profile challenge failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not verify the factory launch." },
      { status: 400 }
    );
  }
}
