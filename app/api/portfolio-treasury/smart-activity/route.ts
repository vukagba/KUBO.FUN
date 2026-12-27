import { NextRequest, NextResponse } from "next/server";
import { hash, RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getPortfolioSmartAccountManagerAddress } from "@/lib/portfolio-treasury/client";

const ADDRESS_LIMIT = 1n << 251n;
const MAX_WALLETS = 100;
const MAX_PAGES_PER_WALLET = 3;
const RECENT_BLOCK_WINDOW = 100_000;
const STARKNET_MAINNET = "SN_MAIN";
const CHUNK_SIZE = 100;

type ChainEvent = {
  keys: string[];
  data: string[];
  block_number: number;
  transaction_hash: string;
};

function normalizeAddress(value: string): string | null {
  if (!/^0x[0-9a-f]{1,64}$/i.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n || parsed >= ADDRESS_LIMIT) return null;
    return `0x${parsed.toString(16)}`;
  } catch {
    return null;
  }
}

function selector(name: string): string {
  return BigInt(hash.starknetKeccak(name).toString()).toString();
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(request: NextRequest) {
  try {
    const owner = normalizeAddress(request.nextUrl.searchParams.get("owner") ?? "");
    if (!owner) {
      return NextResponse.json({ error: "A valid master-wallet address is required." }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Sign in to view Smart Account activity." }, { status: 401 });
    }
    const admin = createSupabaseAdminClient();
    const { data: identity, error: identityError } = await admin
      .from("wallet_auth_identities")
      .select("address_normalized")
      .eq("user_id", user.id)
      .eq("chain_id", STARKNET_MAINNET)
      .eq("address_normalized", owner)
      .maybeSingle();
    if (identityError) throw identityError;
    if (!identity) {
      return NextResponse.json({ error: "This master wallet is not linked to your signed-in KuboFun account." }, { status: 403 });
    }

    const manager = getPortfolioSmartAccountManagerAddress();
    if (!manager) {
      return NextResponse.json({ error: "Smart Account Manager is not configured." }, { status: 503 });
    }

    const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl });
    const countResult = await provider.callContract({
      contractAddress: manager,
      entrypoint: "get_wallet_count",
      calldata: [owner],
    });
    const count = Number(BigInt(countResult[0] ?? "0"));
    if (!Number.isSafeInteger(count) || count < 0 || count > MAX_WALLETS) {
      return NextResponse.json({ error: "The Smart Account wallet count is outside the supported range." }, { status: 409 });
    }

    const latestBlock = await provider.getBlockNumber();
    const historyFromBlock = Math.max(0, latestBlock - RECENT_BLOCK_WINDOW);
    const wanted = new Set([selector("Withdrawn"), selector("TradeExecuted")]);
    const events: Array<Record<string, string | number>> = [];

    for (let walletId = 1; walletId <= count; walletId += 1) {
      const walletResult = await provider.callContract({
        contractAddress: manager,
        entrypoint: "get_wallet",
        calldata: [owner, String(walletId)],
      });
      const childAddress = normalizeAddress(walletResult[0] ?? "");
      if (!childAddress) continue;

      let continuationToken: string | undefined;
      for (let page = 0; page < MAX_PAGES_PER_WALLET; page += 1) {
        const pageResult = await provider.getEvents({
          address: childAddress,
          from_block: { block_number: historyFromBlock },
          to_block: "latest",
          keys: [[
            `0x${BigInt(hash.starknetKeccak("Withdrawn").toString()).toString(16)}`,
            `0x${BigInt(hash.starknetKeccak("TradeExecuted").toString()).toString(16)}`,
          ]],
          chunk_size: CHUNK_SIZE,
          ...(continuationToken ? { continuation_token: continuationToken } : {}),
        });

        for (const event of pageResult.events as ChainEvent[]) {
          const eventKey = BigInt(event.keys[0] ?? "0").toString();
          if (!wanted.has(eventKey)) continue;
          const isTrade = eventKey === selector("TradeExecuted");
          const data = event.data ?? [];
          events.push({
            type: isTrade ? "Trade" : "Withdrawal",
            walletId,
            walletAddress: childAddress,
            block: event.block_number,
            transactionHash: event.transaction_hash,
            ...(isTrade ? {
              inputToken: data[0] ?? "",
              outputToken: data[1] ?? "",
              grossInput: data[2] ?? "0",
              fee: data[3] ?? "0",
              netInput: data[4] ?? "0",
              outputReceived: data[5] ?? "0",
            } : {
              token: data[0] ?? "",
              amount: data[1] ?? "0",
            }),
          });
        }

        continuationToken = pageResult.continuation_token;
        if (!continuationToken) break;
        if (page === MAX_PAGES_PER_WALLET - 1) {
          return NextResponse.json({ error: `Wallet ${walletId} has more activity than the safe retrieval limit. Use Voyager for its older history.` }, { status: 413 });
        }
        await wait(100);
      }
      await wait(100);
    }

    events.sort((a, b) => Number(b.block) - Number(a.block));
    return NextResponse.json({
      events: events.slice(0, 200),
      hasMore: events.length > 200,
      walletCount: count,
      historyFromBlock,
      latestBlock,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load Smart Account activity from Starknet." }, { status: 502 });
  }
}
