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

    // Persist only launches decoded from verified factory TokenLaunched events.
    // The upsert is idempotent and deliberately omits all market-price columns,
    // so a routine launch refresh cannot reset a previously indexed price.
    let launchIndexStatus: "saved" | "unavailable" | "error" = "unavailable";
    let launchIndexError: string | null = null;

    try {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY;

      if (supabaseUrl && supabaseKey && launches.length > 0) {
        const rows = launches.map((launch) => ({
          token_address: launch.token,
          transaction_hash: launch.transactionHash,
          block_number: launch.blockNumber,
          creator_address: launch.creator,
          token_name: launch.name,
          token_symbol: launch.symbol,
          quote_asset: launch.quoteAsset,
          quote_symbol: launch.quoteSymbol,
          position_id: launch.positionId,
          initial_tick: Number(launch.initialTick),
          token_supply_raw: launch.tokenSupply,
          token_amount_in_pool_raw: launch.tokenAmountInPool,
          launch_fee_strk: launch.launchFeeStrk,
          event_payload: launch,
        }));

        const indexUrl = new URL(
          "/rest/v1/kubo_factory_launches",
          supabaseUrl,
        );
        indexUrl.searchParams.set("on_conflict", "token_address");

        const indexResponse = await fetch(indexUrl.toString(), {
          method: "POST",
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(rows),
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });

        if (!indexResponse.ok) {
          const detail = await indexResponse.text().catch(() => "");
          throw new Error(
            `Factory launch index returned HTTP ${indexResponse.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
          );
        }

        launchIndexStatus = "saved";
      } else if (launches.length === 0) {
        launchIndexStatus = "saved";
      }
    } catch (indexError) {
      launchIndexStatus = "error";
      launchIndexError =
        indexError instanceof Error
          ? indexError.message
          : "Factory launch index write failed.";
      console.error("Kubofun factory launch indexing failed:", launchIndexError);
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
            cache: "no-store",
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

    return Response.json(
      {
        success: true,
        source: "kubo-direct-ekubo-factory-events",
        configured: true,
        network: "Starknet Mainnet",
        count: launches.length,
        launches,
        indexing: {
          status: launchIndexStatus,
          error: launchIndexError,
        },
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
