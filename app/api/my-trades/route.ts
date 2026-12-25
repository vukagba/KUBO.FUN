import { NextRequest, NextResponse } from "next/server";
import { RpcProvider, hash } from "starknet";
import { GET as getLaunches } from "@/app/api/launches/route";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { norm, toTrade, type Transfer, type Trade } from "@/lib/kubo/wallet-trades";

export const maxDuration = 60;
const MAX_TRANSACTIONS = 150;
const TRANSFER = norm(hash.getSelectorFromName("Transfer"));
const QUOTES = [
  KUBO_CHAIN_CONFIG.mainnet.strk,
  KUBO_CHAIN_CONFIG.mainnet.usdc,
  "0x49d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7",
].map(norm);

export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("wallet") ?? "";
  try {
    const wallet = norm(requested);
    const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch });
    const launchData = await (await getLaunches()).json();
    if (!launchData?.success) throw new Error("Launch list unavailable");
    const launches: { token: string; blockNumber: number }[] = launchData.launches;
    // History starts at the first KuboFun launch.
    const fromBlock = Math.min(...launches.map((l) => l.blockNumber));
    const tokens = [...new Set([...QUOTES, ...launches.map((l) => norm(l.token))])];

    let incomplete = false;
    const found = new Map<string, number>();
    for (const address of tokens) {
      for (const keys of [[[TRANSFER], [wallet]], [[TRANSFER], [], [wallet]]]) {
        let continuation_token: string | undefined;
        let pages = 0;
        do {
          const page = await provider.getEvents({ address, keys, from_block: { block_number: fromBlock }, to_block: "latest" as never, chunk_size: 100, continuation_token });
          for (const event of page.events) found.set(event.transaction_hash, event.block_number ?? 0);
          continuation_token = page.continuation_token;
        } while (continuation_token && ++pages < 20);
        if (continuation_token) incomplete = true;
      }
    }

    const hashes = [...found].sort((a, b) => b[1] - a[1]).map(([h]) => h);
    if (hashes.length > MAX_TRANSACTIONS) incomplete = true;
    const queue = hashes.slice(0, MAX_TRANSACTIONS);
    const times = new Map<number, Promise<number>>();
    const trades: Trade[] = [];
    async function worker() {
      for (let tx = queue.shift(); tx; tx = queue.shift()) {
        const receipt: any = await provider.getTransactionReceipt(tx);
        const transfers: Transfer[] = (receipt.events ?? [])
          .filter((e: any) => e.keys?.length >= 3 && norm(e.keys[0]) === TRANSFER && e.data?.length >= 2)
          .map((e: any) => ({ token: norm(e.from_address), from: norm(e.keys[1]), to: norm(e.keys[2]), amount: BigInt(e.data[0]) + (BigInt(e.data[1]) << 128n) }));
        const block = receipt.block_number;
        if (!times.has(block)) times.set(block, provider.getBlockWithTxHashes(block).then((b: any) => Number(b.timestamp)));
        const trade = toTrade(tx, await times.get(block)!, wallet, transfers, QUOTES, BigInt(receipt.actual_fee?.amount ?? 0));
        if (trade) trades.push(trade);
      }
    }
    await Promise.all([worker(), worker(), worker()]);

    const balances: Record<string, string> = {};
    for (const token of new Set([...launches.map((l) => norm(l.token)), ...trades.map((t) => t.token)])) {
      const result = await provider.callContract({ contractAddress: token, entrypoint: "balanceOf", calldata: [wallet] }).catch(() => null);
      if (result) balances[token] = (BigInt(result[0]) + (BigInt(result[1] ?? 0) << 128n)).toString();
    }
    trades.sort((a, b) => b.time - a.time);
    return NextResponse.json({ success: true, trades, balances, incomplete }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("my-trades failed", error);
    return NextResponse.json({ success: false, error: "Your trades could not be loaded. Please try again in a moment." }, { status: 502 });
  }
}
