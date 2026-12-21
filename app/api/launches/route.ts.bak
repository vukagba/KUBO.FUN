import { connection } from "next/server";
import { RpcProvider, hash } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

type StarknetEvent = {
  keys: string[];
  data: string[];
  transaction_hash: string;
  block_number: number;
};

function felt(value: string | undefined): bigint {
  if (!value) throw new Error("Launch event is missing a required felt.");
  return BigInt(value);
}

function decodeByteArray(data: string[], start: number): { value: string; next: number } {
  const wordCount = Number(felt(data[start]));
  if (!Number.isSafeInteger(wordCount) || wordCount < 0 || wordCount > 4) {
    throw new Error("Invalid ByteArray word count in KuboFun launch event.");
  }

  let cursor = start + 1;
  const fullWords = data.slice(cursor, cursor + wordCount);
  cursor += wordCount;
  const pendingWord = felt(data[cursor++]);
  const pendingLength = Number(felt(data[cursor++]));

  if (!Number.isSafeInteger(pendingLength) || pendingLength < 0 || pendingLength > 31) {
    throw new Error("Invalid ByteArray pending length in KuboFun launch event.");
  }

  const fullHex = fullWords
    .map((word) => felt(word).toString(16).padStart(62, "0"))
    .join("");
  const pendingHex =
    pendingLength === 0
      ? ""
      : pendingWord.toString(16).padStart(pendingLength * 2, "0").slice(-pendingLength * 2);

  return {
    value: Buffer.from(fullHex + pendingHex, "hex").toString("utf8"),
    next: cursor,
  };
}

function normalizeAddress(value: string): string {
  return `0x${BigInt(value).toString(16)}`;
}

function decodeLaunch(event: StarknetEvent, strkTokenAddress: string) {
  const token = event.keys[1];
  if (!token) throw new Error("KuboFun launch event is missing its token key.");

  let cursor = 0;
  const creator = event.data[cursor++];
  const name = decodeByteArray(event.data, cursor);
  cursor = name.next;
  const symbol = decodeByteArray(event.data, cursor);
  cursor = symbol.next;
  const quoteAsset = event.data[cursor++];
  const positionId = felt(event.data[cursor++]).toString();
  const tickMagnitude = felt(event.data[cursor++]);
  const tickNegative = felt(event.data[cursor++]) !== 0n;
  const supply = felt(event.data[cursor++]).toString();
  const tokenAmountInPool = felt(event.data[cursor++]).toString();
  const launchFeeLow = felt(event.data[cursor++]);
  const launchFeeHigh = felt(event.data[cursor++]);
  const launchFee = launchFeeLow + (launchFeeHigh << 128n);

  return {
    token: normalizeAddress(token),
    name: name.value,
    symbol: symbol.value,
    creator: normalizeAddress(creator),
    quoteAsset: normalizeAddress(quoteAsset),
    quoteSymbol: normalizeAddress(quoteAsset) === normalizeAddress(strkTokenAddress) ? "STRK" : "USDC",
    positionId,
    initialTick: (tickNegative ? -tickMagnitude : tickMagnitude).toString(),
    tokenSupply: supply,
    tokenAmountInPool,
    launchFeeStrk: `${launchFee / 10n ** 18n}.${(launchFee % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "") || "0"}`,
    transactionHash: event.transaction_hash,
    blockNumber: event.block_number,
  };
}

export async function GET() {
  await connection();

  const factoryAddress =
    process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    "";
  if (!factoryAddress) {
    return Response.json(
      {
        success: true,
        source: "kubo-direct-ekubo",
        configured: false,
        count: 0,
        launches: [],
        strk_usd_price: null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const rpcUrl = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
    const provider = new RpcProvider({ nodeUrl: rpcUrl });
    const strkTokenAddress =
      "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
    const startBlockValue = process.env.KUBO_FACTORY_START_BLOCK;
    if (!startBlockValue) throw new Error("KUBO_FACTORY_START_BLOCK must be set to the verified factory deployment block.");
    const fromBlock = Number(startBlockValue);
    if (!Number.isSafeInteger(fromBlock) || fromBlock < 0) throw new Error("KUBO_FACTORY_START_BLOCK is invalid.");

    const eventSelector = hash.getSelectorFromName("TokenLaunched");
    const events: StarknetEvent[] = [];
    let continuationToken: string | undefined;
    const seenContinuationTokens = new Set<string>();

    // Read every page rather than silently truncating the factory feed after
    // 2,000 launches. Detect repeated cursors and cap pathological RPC loops.
    for (let page = 0; page < 1_000; page++) {
      const result = await provider.getEvents({
        address: factoryAddress,
        from_block: { block_number: fromBlock },
        to_block: "latest",
        keys: [[eventSelector]],
        chunk_size: 100,
        ...(continuationToken ? { continuation_token: continuationToken } : {}),
      });

      events.push(...(result.events as StarknetEvent[]));
      const nextToken = result.continuation_token ?? undefined;
      if (!nextToken) {
        continuationToken = undefined;
        break;
      }
      if (seenContinuationTokens.has(nextToken)) {
        throw new Error("Starknet RPC repeated a factory event pagination cursor.");
      }
      seenContinuationTokens.add(nextToken);
      continuationToken = nextToken;
    }

    if (continuationToken) {
      throw new Error("Factory event history exceeded the safe pagination limit; refusing to return an incomplete launch list.");
    }

    const launches = events
      .map((event) => decodeLaunch(event, strkTokenAddress))
      .sort((a, b) => b.blockNumber - a.blockNumber);

    return Response.json(
      {
        success: true,
        source: "kubo-direct-ekubo-factory-events",
        configured: true,
        network: "Starknet Mainnet",
        count: launches.length,
        launches,
        strk_usd_price: null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        success: false,
        source: "kubo-direct-ekubo-factory-events",
        error: error instanceof Error ? error.message : "Unable to read KuboFun factory events.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
