import { RpcProvider, hash } from "starknet";
import { connection, NextResponse } from "next/server";

const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const LAUNCH_TX = "0x01eb7673c64640f4bdc84fb957f68234b176f36b624c5e7090b88f71729259b6";
const CACHE_TTL_MS = 30_000;
const STALE_TTL_MS = 10 * 60_000;

type Trade = {
  type: "buy" | "sell";
  trader: string;
  strkAmount?: string;
  grossStrkAmount?: string;
  fee: string;
  feeCurrency: "STRK" | "TOKEN";
  tokenAmount?: string;
  curveTokenAmount?: string;
  transactionHash: string;
  blockNumber: number;
  blockTimestamp?: number | null;
  strkUsdValue?: number | null;
};

type TradeCacheEntry = { trades: Trade[]; savedAt: number };
const tradeCache = new Map<string, TradeCacheEntry>();
const inFlight = new Map<string, Promise<Trade[]>>();

function asHex(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}

function readU256(low: string, high: string) {
  return (BigInt(low) + (BigInt(high) << 128n)).toString();
}

const PRAGMA_ORACLE = "0x2a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b";
const PRAGMA_STRK_USD_FEED = "0x5354524b2f555344";
const MAX_ORACLE_AGE_SECONDS = 10 * 60;
const blockTimestampCache = new Map<number, number>();

async function getStrkUsdPrice(provider: RpcProvider): Promise<number | null> {
  try {
    const result = await provider.callContract({
      contractAddress: PRAGMA_ORACLE,
      entrypoint: "get_data_median",
      calldata: ["0x0", PRAGMA_STRK_USD_FEED],
    });
    const rawPrice = BigInt(result[0] ?? "0");
    const decimals = Number(BigInt(result[1] ?? "0"));
    const updatedAt = Number(BigInt(result[2] ?? "0"));
    const sources = Number(BigInt(result[3] ?? "0"));
    const age = Math.floor(Date.now() / 1000) - updatedAt;

    if (
      rawPrice > 0n &&
      Number.isInteger(decimals) && decimals >= 0 && decimals <= 18 &&
      updatedAt > 0 && age >= 0 && age <= MAX_ORACLE_AGE_SECONDS &&
      Number.isInteger(sources) && sources > 0
    ) {
      const price = Number(rawPrice) / Math.pow(10, decimals);
      if (Number.isFinite(price) && price > 0) return price;
    }
  } catch (error) {
    console.warn("Trade history Pragma STRK/USD read failed; trying fallbacks:", error);
  }

  const fallbacks = [
    {
      url: "https://coins.llama.fi/prices/current/coingecko:starknet",
      read: (data: any) => data?.coins?.["coingecko:starknet"]?.price,
    },
    {
      url: "https://api.coingecko.com/api/v3/simple/price?ids=starknet&vs_currencies=usd",
      read: (data: any) => data?.starknet?.usd,
    },
  ];

  for (const fallback of fallbacks) {
    try {
      const response = await fetch(fallback.url, {
        next: { revalidate: 60 },
        headers: { accept: "application/json" },
      });
      if (!response.ok) continue;
      const price = Number(fallback.read(await response.json()));
      if (Number.isFinite(price) && price > 0) return price;
    } catch (error) {
      console.warn("Trade history STRK/USD fallback failed:", error);
    }
  }
  return null;
}

async function loadTrades(sale: string, requestedStartBlock: number | null): Promise<Trade[]> {
  const provider = new RpcProvider({ nodeUrl: RPC_URL });
  let startBlock = requestedStartBlock;

  // Older analytics callers may omit the token launch block. Token detail views
  // pass the exact Factory block; this fallback preserves older integrations.
  if (startBlock == null) {
    const receipt: any = await provider.getTransactionReceipt(LAUNCH_TX);
    if (receipt.block_number === undefined) {
      throw new Error("Launch block is not available yet.");
    }
    startBlock = Number(receipt.block_number);
  }

  const bought = hash.getSelectorFromName("Bought");
  const sold = hash.getSelectorFromName("Sold");
  const soldWithTokenFee = hash.getSelectorFromName("SoldWithTokenFee");
  const trades: Trade[] = [];
  let continuationToken: string | undefined;

  do {
    const page: any = await provider.getEvents({
      address: sale,
      from_block: { block_number: startBlock },
      to_block: "latest",
      keys: [[bought, sold, soldWithTokenFee]],
      chunk_size: 1000,
      continuation_token: continuationToken,
    });

    for (const event of page.events ?? []) {
      if (event.keys.length < 2) continue;
      const eventType = event.keys[0].toLowerCase();
      const data = event.data ?? [];

      if (eventType === bought.toLowerCase() && data.length >= 6) {
        trades.push({
          type: "buy",
          trader: asHex(event.keys[1]),
          strkAmount: readU256(data[0], data[1]),
          fee: readU256(data[2], data[3]),
          feeCurrency: "STRK",
          tokenAmount: readU256(data[4], data[5]),
          transactionHash: event.transaction_hash,
          blockNumber: event.block_number,
        });
      } else if (eventType === sold.toLowerCase() && data.length >= 8) {
        trades.push({
          type: "sell",
          trader: asHex(event.keys[1]),
          tokenAmount: readU256(data[0], data[1]),
          grossStrkAmount: readU256(data[2], data[3]),
          fee: readU256(data[4], data[5]),
          strkAmount: readU256(data[6], data[7]),
          feeCurrency: "STRK",
          transactionHash: event.transaction_hash,
          blockNumber: event.block_number,
        });
      } else if (eventType === soldWithTokenFee.toLowerCase() && data.length >= 8) {
        trades.push({
          type: "sell",
          trader: asHex(event.keys[1]),
          tokenAmount: readU256(data[0], data[1]),
          fee: readU256(data[2], data[3]),
          curveTokenAmount: readU256(data[4], data[5]),
          strkAmount: readU256(data[6], data[7]),
          feeCurrency: "TOKEN",
          transactionHash: event.transaction_hash,
          blockNumber: event.block_number,
        });
      }
    }

    continuationToken = page.continuation_token;
  } while (continuationToken);

  // Resolve each confirmed block's canonical timestamp once, with bounded RPC
  // concurrency. A missing timestamp stays null rather than being fabricated.
  const blockNumbers = [...new Set(trades.map((trade) => trade.blockNumber))];
  for (let offset = 0; offset < blockNumbers.length; offset += 8) {
    await Promise.all(blockNumbers.slice(offset, offset + 8).map(async (blockNumber) => {
      if (blockTimestampCache.has(blockNumber)) return;
      try {
        const block: any = await provider.getBlockWithTxHashes(blockNumber);
        if (Number.isFinite(Number(block.timestamp)) && Number(block.timestamp) > 0) {
          blockTimestampCache.set(blockNumber, Number(block.timestamp));
        }
      } catch (error) {
        console.warn("Could not resolve trade block timestamp:", blockNumber, error);
      }
    }));
  }

  const strkUsdPrice = await getStrkUsdPrice(provider);
  for (const trade of trades) {
    trade.blockTimestamp = blockTimestampCache.get(trade.blockNumber) ?? null;
    const rawStrk = trade.strkAmount ? BigInt(trade.strkAmount) : 0n;
    const strkAmount = Number(rawStrk) / 1e18;
    trade.strkUsdValue =
      strkUsdPrice != null && Number.isFinite(strkAmount)
        ? strkAmount * strkUsdPrice
        : null;
  }

  trades.sort((a, b) => Number(b.blockNumber) - Number(a.blockNumber));
  return trades;
}

export async function GET(request: Request) {
  await connection();

  const params = new URL(request.url).searchParams;
  const sale = params.get("sale");
  const rawStartBlock = params.get("startBlock");
  const requestedStartBlock = rawStartBlock == null ? null : Number(rawStartBlock);
  if (!sale || !/^0x[0-9a-fA-F]+$/.test(sale)) {
    return NextResponse.json({ success: false, error: "Invalid sale address." }, { status: 400 });
  }
  if (rawStartBlock != null && (!Number.isSafeInteger(requestedStartBlock) || (requestedStartBlock as number) < 0)) {
    return NextResponse.json({ success: false, error: "Invalid launch block." }, { status: 400 });
  }

  const cacheKey = sale.toLowerCase() + ":" + (requestedStartBlock == null ? "legacy" : String(requestedStartBlock));
  const cached = tradeCache.get(cacheKey);
  const now = Date.now();

  if (cached && now - cached.savedAt < CACHE_TTL_MS) {
    return NextResponse.json({ success: true, trades: cached.trades, cached: true });
  }

  try {
    let requestPromise = inFlight.get(cacheKey);
    if (!requestPromise) {
      requestPromise = loadTrades(sale, requestedStartBlock)
        .then((trades) => {
          tradeCache.set(cacheKey, { trades, savedAt: Date.now() });
          return trades;
        })
        .finally(() => inFlight.delete(cacheKey));
      inFlight.set(cacheKey, requestPromise);
    }

    const trades = await requestPromise;
    return NextResponse.json({ success: true, trades, cached: false, stale: false, indexedFromBlock: requestedStartBlock });
  } catch (error) {
    if (cached && Date.now() - cached.savedAt < STALE_TTL_MS) {
      console.warn("Trade history RPC limited; serving cached on-chain trades:", error);
      return NextResponse.json({
        success: true,
        trades: cached.trades,
        cached: true,
        stale: true,
      });
    }

    console.error("Trade history error:", error);
    return NextResponse.json(
      { success: false, error: "Trade history is temporarily rate-limited. Please retry shortly." },
      { status: 503, headers: { "Retry-After": "15" } }
    );
  }
}
