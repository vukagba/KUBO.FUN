import { NextRequest, NextResponse } from "next/server";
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
// History starts just before KuboFun's first launches.
const DAYS_BACK = 30;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  try {
    const wallet = norm(params.get("wallet") ?? "");
    const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch });
    const answer = (body: object) => NextResponse.json({ success: true, ...body }, { headers: { "Cache-Control": "no-store" } });

    const dir = params.get("dir");
    if (dir === "out" || dir === "in") {
      let from = Number(params.get("from"));
      if (!from) {
        const latest = await provider.getBlockNumber();
        const sample = 2000;
        const [newer, older] = await Promise.all([provider.getBlockWithTxHashes(latest), provider.getBlockWithTxHashes(latest - sample)]);
        const secondsPerBlock = Math.max(0.5, (Number((newer as any).timestamp) - Number((older as any).timestamp)) / sample);
        from = Math.max(0, latest - Math.ceil((DAYS_BACK * 86_400) / secondsPerBlock));
      }
      const page = await provider.getEvents({
        keys: dir === "out" ? [[TRANSFER], [wallet]] : [[TRANSFER], [], [wallet]],
        from_block: { block_number: from },
        to_block: "latest" as never,
        chunk_size: 100,
        continuation_token: params.get("cursor") || undefined,
      });
      return answer({ from, cursor: page.continuation_token ?? null, found: page.events.map((e) => [e.transaction_hash, e.block_number ?? 0]) });
    }

    if (params.get("tx")) {
      const trades: Trade[] = [];
      for (const tx of params.get("tx")!.split(",").slice(0, 6)) {
        const receipt: any = await provider.getTransactionReceipt(tx);
        const transfers: Transfer[] = (receipt.events ?? [])
          .filter((e: any) => e.keys?.length >= 3 && norm(e.keys[0]) === TRANSFER && e.data?.length >= 2)
          .map((e: any) => ({ token: norm(e.from_address), from: norm(e.keys[1]), to: norm(e.keys[2]), amount: BigInt(e.data[0]) + (BigInt(e.data[1]) << 128n) }));
        const trade = toTrade(tx, 0, wallet, transfers, QUOTES, BigInt(receipt.actual_fee?.amount ?? 0));
        if (!trade) continue;
        const block: any = await provider.getBlockWithTxHashes(receipt.block_number);
        trades.push({ ...trade, time: Number(block.timestamp) });
      }
      return answer({ trades });
    }

    const balances: Record<string, string> = {};
    for (const token of (params.get("balances") ?? "").split(",").filter(Boolean).slice(0, 20)) {
      const result = await provider.callContract({ contractAddress: token, entrypoint: "balanceOf", calldata: [wallet] }).catch(() => null);
      if (result) balances[norm(token)] = (BigInt(result[0]) + (BigInt(result[1] ?? 0) << 128n)).toString();
    }
    return answer({ balances });
  } catch (error) {
    console.error("my-trades failed", error);
    return NextResponse.json({ success: false, error: "Your trades could not be loaded. Please try again in a moment." }, { status: 502 });
  }
}
