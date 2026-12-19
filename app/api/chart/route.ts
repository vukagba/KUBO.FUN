import { RpcProvider, hash } from "starknet";
import { connection, NextResponse } from "next/server";

const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const STRK_DECIMALS = 18;

function readU256(low: string, high: string) {
  return (BigInt(low) + (BigInt(high) << 128n)).toString();
}

function toUnits(raw: string, decimals: number) {
  return Number(BigInt(raw)) / Math.pow(10, decimals);
}

type TradePoint = {
  time: number;
  price: number;
  volume: number;
  side: "buy" | "sell";
  blockNumber: number;
};

export async function GET(request: Request) {
  await connection();

  try {
    const params = new URL(request.url).searchParams;
    const sale = params.get("sale") || "";
    const startBlock = Number(params.get("startBlock"));
    const tokenDecimals = Number(params.get("decimals") ?? "18");
    const interval = Number(params.get("interval") ?? "60");

    if (!/^0x[0-9a-fA-F]+$/.test(sale)) {
      return NextResponse.json({ success: false, error: "Invalid sale contract address." }, { status: 400 });
    }
    if (!Number.isSafeInteger(startBlock) || startBlock < 0) {
      return NextResponse.json({ success: false, error: "Invalid launch block." }, { status: 400 });
    }
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      return NextResponse.json({ success: false, error: "Invalid token decimals." }, { status: 400 });
    }
    if (![60, 300, 900, 3600, 14400, 86400].includes(interval)) {
      return NextResponse.json({ success: false, error: "Unsupported chart interval." }, { status: 400 });
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const bought = hash.getSelectorFromName("Bought");
    const sold = hash.getSelectorFromName("Sold");
    const soldWithTokenFee = hash.getSelectorFromName("SoldWithTokenFee");
    const rawTrades: Array<{
      strkRaw: string;
      tokenRaw: string;
      side: "buy" | "sell";
      blockNumber: number;
    }> = [];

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
        if (!event.keys?.length || !event.data?.length || event.block_number == null) continue;
        const eventType = String(event.keys[0]).toLowerCase();
        const data = event.data as string[];
        const blockNumber = Number(event.block_number);
        if (!Number.isSafeInteger(blockNumber)) continue;

        if (eventType === bought.toLowerCase() && data.length >= 6) {
          rawTrades.push({
            strkRaw: readU256(data[0], data[1]),
            tokenRaw: readU256(data[4], data[5]),
            side: "buy",
            blockNumber,
          });
        } else if (eventType === sold.toLowerCase() && data.length >= 8) {
          rawTrades.push({
            tokenRaw: readU256(data[0], data[1]),
            strkRaw: readU256(data[2], data[3]),
            side: "sell",
            blockNumber,
          });
        } else if (eventType === soldWithTokenFee.toLowerCase() && data.length >= 8) {
          // Token-fee sells report the curve-executed token amount and net STRK
          // output in the final two u256 fields. Count actual curve volume only.
          rawTrades.push({
            tokenRaw: readU256(data[4], data[5]),
            strkRaw: readU256(data[6], data[7]),
            side: "sell",
            blockNumber,
          });
        }
      }

      continuationToken = page.continuation_token;
    } while (continuationToken);

    if (rawTrades.length === 0) {
      return NextResponse.json({ success: true, candles: [], tradeCount: 0, currentPrice: null });
    }

    const blockNumbers = [...new Set(rawTrades.map((trade) => trade.blockNumber))];
    const timestamps = new Map<number, number>();

    // Resolve block timestamps in small batches to avoid overwhelming the RPC.
    for (let offset = 0; offset < blockNumbers.length; offset += 12) {
      const batch = blockNumbers.slice(offset, offset + 12);
      const resolved = await Promise.all(batch.map(async (blockNumber) => {
        try {
          const block: any = await provider.getBlock(blockNumber);
          const timestamp = Number(block.timestamp);
          return Number.isFinite(timestamp) && timestamp > 0 ? [blockNumber, timestamp] as const : null;
        } catch {
          return null;
        }
      }));
      for (const item of resolved) {
        if (item) timestamps.set(item[0], item[1]);
      }
    }

    const points: TradePoint[] = [];
    for (const trade of rawTrades) {
      const timestamp = timestamps.get(trade.blockNumber);
      if (!timestamp) continue;

      const tokenAmount = toUnits(trade.tokenRaw, tokenDecimals);
      const strkAmount = toUnits(trade.strkRaw, STRK_DECIMALS);
      if (!(tokenAmount > 0) || !(strkAmount > 0)) continue;

      const price = strkAmount / tokenAmount;
      if (!Number.isFinite(price) || price <= 0) continue;

      points.push({
        time: timestamp,
        price,
        volume: strkAmount,
        side: trade.side,
        blockNumber: trade.blockNumber,
      });
    }

    points.sort((a, b) => a.blockNumber - b.blockNumber);

    const candlesByTime = new Map<number, {
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      buyVolume: number;
      sellVolume: number;
      buys: number;
      sells: number;
      trades: number;
    }>();

    for (const point of points) {
      const candleTime = Math.floor(point.time / interval) * interval;
      const existing = candlesByTime.get(candleTime);
      if (!existing) {
        candlesByTime.set(candleTime, {
          time: candleTime,
          open: point.price,
          high: point.price,
          low: point.price,
          close: point.price,
          volume: point.volume,
          buyVolume: point.side === "buy" ? point.volume : 0,
          sellVolume: point.side === "sell" ? point.volume : 0,
          buys: point.side === "buy" ? 1 : 0,
          sells: point.side === "sell" ? 1 : 0,
          trades: 1,
        });
      } else {
        existing.high = Math.max(existing.high, point.price);
        existing.low = Math.min(existing.low, point.price);
        existing.close = point.price;
        existing.volume += point.volume;
        if (point.side === "buy") { existing.buyVolume += point.volume; existing.buys += 1; }
        else { existing.sellVolume += point.volume; existing.sells += 1; }
        existing.trades += 1;
      }
    }

    const candles = [...candlesByTime.values()].sort((a, b) => a.time - b.time);
    const nowTimestamp = Math.floor(Date.now() / 1000);
    const cutoff24h = nowTimestamp - 86400;
    const latestPoint = points[points.length - 1];
    const baselinePoint = [...points].reverse().find((point) => point.time <= cutoff24h);
    const priceChange24h = baselinePoint && latestPoint
      ? ((latestPoint.price - baselinePoint.price) / baselinePoint.price) * 100
      : null;
    const last24h = points.filter((point) => point.time >= cutoff24h);
    const volume24h = last24h.reduce((sum, point) => sum + point.volume, 0);
    const buys24h = last24h.filter((point) => point.side === "buy");
    const sells24h = last24h.filter((point) => point.side === "sell");
    return NextResponse.json({
      success: true,
      candles,
      tradeCount: points.length,
      currentPrice: candles.length ? candles[candles.length - 1].close : null,
      volume24h,
      priceChange24h,
      buyVolume24h: buys24h.reduce((sum, point) => sum + point.volume, 0),
      sellVolume24h: sells24h.reduce((sum, point) => sum + point.volume, 0),
      buys24h: buys24h.length,
      sells24h: sells24h.length,
      quoteCurrency: "STRK",
      source: "StarkSwap Launchpad Factory sale events",
    });
  } catch (error) {
    console.error("Factory chart indexer error:", error);
    return NextResponse.json(
      { success: false, error: "Could not build the chart from Factory-indexed trades." },
      { status: 500 }
    );
  }
}
