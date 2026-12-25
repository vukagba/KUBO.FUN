import { cacheLife } from "next/cache";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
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

async function getLaunchesPayload() {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });

  const factoryAddress =
    process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    "";
  if (!factoryAddress) {
    return {
      success: true,
      source: "kubo-direct-ekubo",
      configured: false,
      count: 0,
      launches: [],
      strk_usd_price: null,
    };
  }

  try {
    const rpcUrl = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
    const provider = new RpcProvider({ nodeUrl: rpcUrl, baseFetch: rpcFetch });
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

    // A single malformed historical event must not take the entire factory
    // feed offline. Preserve every valid launch and report how many were skipped.
    let skippedEvents = 0;
    const launches = events
      .flatMap((event) => {
        try {
          return [decodeLaunch(event, strkTokenAddress)];
        } catch (eventError) {
          skippedEvents++;
          console.warn(
            "Skipping malformed KuboFun TokenLaunched event:",
            eventError instanceof Error ? eventError.message : "Unknown decode error",
          );
          return [];
        }
      })
      .sort((a, b) => b.blockNumber - a.blockNumber);

    // Launch dates are optional: a failed block lookup must not hide a launch.
    const blockTimes = new Map<number, number>();
    await Promise.all(
      [...new Set(launches.map((launch) => launch.blockNumber))].map(async (blockNumber) => {
        try {
          const block = await provider.getBlockWithTxHashes(blockNumber);
          blockTimes.set(blockNumber, Number(block.timestamp));
        } catch {
          // The page falls back to the launch number.
        }
      }),
    );
    for (const launch of launches) {
      Object.assign(launch, { launchedAt: blockTimes.get(launch.blockNumber) ?? null });
    }

    // Profile metadata is optional. Factory events remain the source of truth:
    // a Supabase outage must never hide valid launches.
    try {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY;

      if (supabaseUrl && supabaseKey && launches.length > 0) {
        const addresses = [...new Set(launches.map((launch) => launch.token))];
        const metadataQuery = new URLSearchParams({
          select: "token_address,logo_url,description,website_url,x_url,telegram_url",
          token_address: `in.(${addresses.join(",")})`,
        });

        const metadataResponse = await fetch(
          `${supabaseUrl}/rest/v1/token_metadata?${metadataQuery.toString()}`,
          {
            headers: {
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
            },
            next: { revalidate: 60 },
            signal: AbortSignal.timeout(8000),
          },
        );

        if (metadataResponse.ok) {
          const rows = await metadataResponse.json();
          const metadataByAddress = new Map(
            (Array.isArray(rows) ? rows : []).map((row: any) => [
              normalizeAddress(String(row.token_address)),
              row,
            ]),
          );

          for (const launch of launches) {
            const metadata: any = metadataByAddress.get(normalizeAddress(launch.token));
            if (metadata) {
              Object.assign(launch, {
                logo_url: metadata.logo_url ?? null,
                logoUrl: metadata.logo_url ?? null,
                description: metadata.description ?? null,
                website_url: metadata.website_url ?? null,
                x_url: metadata.x_url ?? null,
                telegram_url: metadata.telegram_url ?? null,
              });
            }
          }
        } else {
          console.warn("KuboFun profile metadata lookup failed:", metadataResponse.status);
        }
      }
    } catch (metadataError) {
      console.warn(
        "KuboFun profile metadata is temporarily unavailable:",
        metadataError instanceof Error ? metadataError.message : "Unknown metadata error",
      );
    }

    const visibleLaunches = launches.filter((launch) => normalizeAddress(launch.token) !== "0x3d81270cf581b79e34e0d30cc499d92a4c16bb47a6fa475416f068ddf3843cd");
    return {
      success: true,
      source: "kubo-direct-ekubo-factory-events",
      configured: true,
      network: "Starknet Mainnet",
      count: visibleLaunches.length,
      skippedEvents,
      launches: visibleLaunches,
      strk_usd_price: null,
    };
  } catch (error) {
    throw error;
  }
}

export async function GET() {
  try {
    const payload = await getLaunchesPayload();
    return Response.json(payload, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" },
    });
  } catch (error) {
    return Response.json({
      success: false,
      source: "kubo-direct-ekubo-factory-events",
      error: error instanceof Error ? error.message : "Unable to read KuboFun factory events.",
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
