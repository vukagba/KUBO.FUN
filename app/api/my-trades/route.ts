import { NextRequest, NextResponse } from "next/server";
import { cacheLife } from "next/cache";
import { RpcProvider, hash } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { norm, toTrade, type Transfer, type Trade } from "@/lib/kubo/wallet-trades";

// The history is read in small steps so that no single request runs too long:
// `dir` lists transactions, `tx` reads a few of them, `balances` reads holdings.
const TRANSFER = norm(hash.getSelectorFromName("Transfer"));
const QUOTES = [
  KUBO_CHAIN_CONFIG.mainnet.strk,
  KUBO_CHAIN_CONFIG.mainnet.usdc,
  "0x49d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7",
].map(norm);
// History starts just before KuboFun's first launch, which keeps the search short.
const FIRST_BLOCK = 19_800_000;


async function readWalletEvents(wallet: string, dir: "out" | "in", cursor: string) {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });
  const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch });
  const page = await provider.getEvents({
    keys: dir === "out" ? [[TRANSFER], [wallet]] : [[TRANSFER], [], [wallet]],
    from_block: { block_number: FIRST_BLOCK },
    to_block: "latest" as never,
    chunk_size: 100,
    continuation_token: cursor || undefined,
  });
  return {
    from: FIRST_BLOCK,
    cursor: page.continuation_token ?? null,
    found: page.events.map((event) => [event.transaction_hash, event.block_number ?? 0]),
  };
}

async function readWalletTrades(wallet: string, txs: string[]) {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 3600, expire: 86400 });
  const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch });
  const read = async (tx: string): Promise<Trade | null> => {
    const receipt: any = await provider.getTransactionReceipt(tx);
    const transfers: Transfer[] = (receipt.events ?? [])
      .filter((event: any) => event.keys?.length >= 3 && norm(event.keys[0]) === TRANSFER && event.data?.length >= 2)
      .map((event: any) => ({
        token: norm(event.from_address),
        from: norm(event.keys[1]),
        to: norm(event.keys[2]),
        amount: BigInt(event.data[0]) + (BigInt(event.data[1]) << 128n),
      }));
    const trade = toTrade(tx, 0, wallet, transfers, QUOTES, BigInt(receipt.actual_fee?.amount ?? 0));
    if (!trade) return null;
    const block: any = await provider.getBlockWithTxHashes(receipt.block_number);
    return { ...trade, time: Number(block.timestamp) };
  };
  const results = await Promise.all(txs.slice(0, 6).map(read));
  return results.filter((trade): trade is Trade => trade !== null);
}

async function readWalletBalances(wallet: string, tokens: string[]) {
  "use cache";
  cacheLife({ stale: 10, revalidate: 15, expire: 60 });
  const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch });
  const entries = await Promise.all(tokens.slice(0, 20).map(async (token) => {
    try {
      const result = await provider.callContract({ contractAddress: token, entrypoint: "balanceOf", calldata: [wallet] });
      return [norm(token), (BigInt(result[0]) + (BigInt(result[1] ?? 0) << 128n)).toString()] as const;
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry !== null));
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  try {
    const wallet = norm(params.get("wallet") ?? "");
    const answer = (body: object) => NextResponse.json({ success: true, ...body }, { headers: { "Cache-Control": "no-store" } });

    const dir = params.get("dir");
    if (dir === "out" || dir === "in") {
      const page = await readWalletEvents(wallet, dir, params.get("cursor") || "");
      return answer(page);
    }

    if (params.get("tx")) {
      const txs = params.get("tx")!.split(",").slice(0, 6);
      const trades = await readWalletTrades(wallet, txs);
      return answer({ trades });
    }

    const tokens = (params.get("balances") ?? "").split(",").filter(Boolean).slice(0, 20);
    const balances = await readWalletBalances(wallet, tokens);
    return answer({ balances });
  } catch (error) {
    console.error("my-trades failed", error);
    return NextResponse.json({ success: false, error: "Your trades could not be loaded. Please try again in a moment." }, { status: 502 });
  }
}
