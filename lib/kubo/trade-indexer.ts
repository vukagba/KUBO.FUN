import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";
import { calculateUsdTradeValues, getQuoteUsdPrice, getStrkUsdPriceHistory, getStrkUsdSpotPrice } from "@/lib/kubo/quote-usd";

const network = KUBO_CHAIN_CONFIG.mainnet;
const SWAPPED_SELECTOR =
  "0x157717768aca88da4ac4279765f09f4d0151823d573537fbbeb950cdbd9a870";

// One scheduled run covers up to 1,000 blocks so the indexer can keep up
// within the monthly execution allowance of the Vercel Hobby Schedules plan.
const BLOCK_WINDOW = 1000;
const RPC_PAGE_SIZE = 100;
const MAX_PAGES = 100;

type Launch = {
  token_address: string;
  quote_asset: string;
  token_decimals: number | null;
  quote_usd_price: string | number | null;
};

type RpcEvent = {
  from_address: string;
  keys: string[];
  data: string[];
  transaction_hash: string;
  block_number: number;
};

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function withRpcRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const limited = /-32007|-32011|too many requests|request too fast|cu limit exceeded|method requested busy|\b429\b|\b503\b/i.test(message);
      if (!limited || attempt >= 4) throw error;

      // Add jitter so concurrent serverless invocations do not retry together.
      const exponentialDelay = Math.min(500 * (2 ** attempt), 8000);
      await wait(exponentialDelay + Math.floor(Math.random() * 500));
    }
  }
}

function normalize(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}

function units(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const whole = absolute / scale;
  const fraction = (absolute % scale)
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");

  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

function parseI129(data: string[], index: number): bigint {
  const magnitude = BigInt(data[index]);
  const negative = BigInt(data[index + 1]) !== 0n;
  return negative ? -magnitude : magnitude;
}

function sameEvent(a: any, b: RpcEvent): boolean {
  try {
    return (
      normalize(a.from_address) === normalize(b.from_address) &&
      a.keys.length === b.keys.length &&
      a.data.length === b.data.length &&
      a.keys.every((v: string, i: number) =>
        BigInt(v) === BigInt(b.keys[i]),
      ) &&
      a.data.every((v: string, i: number) =>
        BigInt(v) === BigInt(b.data[i]),
      )
    );
  } catch {
    return false;
  }
}

async function rest(
  url: string,
  key: string,
  init?: RequestInit,
) {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(
      `Indexer database request failed (${response.status}): ${body.slice(0, 400)}`,
    );
  }

  return body ? JSON.parse(body) : null;
}

async function getDecimals(
  provider: RpcProvider,
  launch: Launch,
): Promise<number> {
  const existing = Number(launch.token_decimals);

  if (
    Number.isInteger(existing) &&
    existing >= 0 &&
    existing <= 36
  ) {
    return existing;
  }

  const result = await withRpcRetry(() => provider.callContract({
    contractAddress: launch.token_address,
    entrypoint: "decimals",
    calldata: [],
  }, "latest"));

  const decimals = Number(BigInt(result[0] ?? "0"));

  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error(`Invalid decimals for ${launch.token_address}`);
  }

  return decimals;
}

async function getReceiptEventIndex(
  provider: RpcProvider,
  event: RpcEvent,
  cache: Map<string, Promise<any>>,
): Promise<number> {
  const transactionHash = normalize(event.transaction_hash);
  let receiptPromise = cache.get(transactionHash);
  if (!receiptPromise) {
    receiptPromise = withRpcRetry(() => provider.getTransactionReceipt(transactionHash));
    cache.set(transactionHash, receiptPromise);
  }
  const receipt: any = await receiptPromise;

  const receiptEvents = receipt.events ?? [];

  const index = receiptEvents.findIndex((candidate: any) =>
    sameEvent(candidate, event),
  );

  if (index < 0) {
    throw new Error(
      `Could not verify original event position for ${event.transaction_hash}`,
    );
  }

  return index;
}

type PendingTrade = {
  id: number;
  transaction_hash: string;
  event_timestamp: string;
  quote_asset: string;
  quote_amount: string | number | null;
  token_amount: string | number | null;
  trader_address: string | null;
  quote_usd_price: string | number | null;
  price_usd: string | number | null;
  volume_usd: string | number | null;
};

async function backfillMissingTradeValues(
  provider: RpcProvider,
  base: string,
  supabaseKey: string,
) {
  const url = new URL(base + "/kubo_pool_trades");
  url.searchParams.set(
    "select",
    "id,transaction_hash,event_timestamp,quote_asset,quote_amount,token_amount,trader_address,quote_usd_price,price_usd,volume_usd",
  );
  url.searchParams.set("or", "(trader_address.is.null,quote_usd_price.is.null,price_usd.is.null,volume_usd.is.null)");
  url.searchParams.set("order", "event_timestamp.asc");
  url.searchParams.set("limit", "30");

  const pending = await rest(url.toString(), supabaseKey) as PendingTrade[];
  if (!Array.isArray(pending) || pending.length === 0) {
    return { selected: 0, updated: 0 };
  }

  const timestamps = pending
    .map((row) => Date.parse(row.event_timestamp))
    .filter((value) => Number.isFinite(value) && value > 0);
  const hasStrk = pending.some(
    (row) => normalize(row.quote_asset) === normalize(network.strk),
  );
  const strkPrices = hasStrk && timestamps.length > 0
    ? await getStrkUsdPriceHistory(Math.min(...timestamps), Math.max(...timestamps))
    : [];
  const now = Date.now();
  const recentMissingStrkPrice = pending.some((row) => {
    const timestamp = Date.parse(row.event_timestamp);
    return (
      normalize(row.quote_asset) === normalize(network.strk) &&
      timestamp >= now - 15 * 60 * 1000 &&
      getQuoteUsdPrice(row.quote_asset, timestamp, strkPrices) === null
    );
  });
  const recentSpotPrice = recentMissingStrkPrice
    ? await getStrkUsdSpotPrice()
    : null;

  const senderByHash = new Map<string, string | null>();
  for (const row of pending) {
    if (row.trader_address || !row.transaction_hash) continue;
    const transactionHash = normalize(row.transaction_hash);
    if (senderByHash.has(transactionHash)) continue;
    let sender: string | null = null;
    try {
      const transaction = await withRpcRetry(() =>
        provider.getTransaction(transactionHash),
      ) as { sender_address?: string };
      sender = transaction.sender_address
        ? normalize(transaction.sender_address)
        : null;
    } catch {
      sender = null;
    }
    senderByHash.set(transactionHash, sender);
    await wait(200);
  }

  const updates = pending.flatMap((row) => {
    const timestamp = Date.parse(row.event_timestamp);
    const historicalQuotePrice = getQuoteUsdPrice(
      row.quote_asset,
      timestamp,
      strkPrices,
    );
    const quoteUsdPrice = row.quote_usd_price != null
      ? Number(row.quote_usd_price)
      : historicalQuotePrice ?? (
          normalize(row.quote_asset) === normalize(network.strk) &&
          timestamp >= Date.now() - 15 * 60 * 1000
            ? recentSpotPrice?.price ?? null
            : null
        );
    const values = calculateUsdTradeValues(
      row.quote_amount,
      row.token_amount,
      Number.isFinite(quoteUsdPrice) ? quoteUsdPrice : null,
    );
    const patch: Record<string, unknown> = {};
    const sender = senderByHash.get(normalize(row.transaction_hash));

    if (!row.trader_address && sender) patch.trader_address = sender;
    if (row.quote_usd_price == null && quoteUsdPrice !== null && Number.isFinite(quoteUsdPrice)) {
      patch.quote_usd_price = quoteUsdPrice;
    }
    if (row.price_usd == null && values.priceUsd !== null) patch.price_usd = values.priceUsd;
    if (row.volume_usd == null && values.volumeUsd !== null) patch.volume_usd = values.volumeUsd;

    return Object.keys(patch).length > 0 ? [{ id: row.id, patch }] : [];
  });

  let updated = 0;
  for (let index = 0; index < updates.length; index += 5) {
    const batch = updates.slice(index, index + 5);
    const results = await Promise.all(batch.map(async (item) => {
      const patchUrl = new URL(base + "/kubo_pool_trades");
      patchUrl.searchParams.set("id", "eq." + item.id);
      await rest(patchUrl.toString(), supabaseKey, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(item.patch),
      });
      return 1;
    }));
    updated += results.length;
  }

  return { selected: pending.length, updated };
}

export async function runKuboTradeIndexer(
  provider: RpcProvider,
  factoryAddress: string,
) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error("Supabase service credentials are unavailable.");
  }

  const factory = normalize(factoryAddress);

  const extensionResult = await withRpcRetry(() => provider.callContract({
    contractAddress: factory,
    entrypoint: "get_twap_extension",
    calldata: [],
  }, "latest"));

  const factoryExtension = normalize(extensionResult[0] ?? "0x0");

  if (BigInt(factoryExtension) === 0n) {
    throw new Error("Factory TWAP extension is not configured.");
  }

  const base = `${supabaseUrl}/rest/v1`;

  const launches: Launch[] = await rest(
    `${base}/kubo_factory_launches?select=token_address,quote_asset,token_decimals,quote_usd_price&limit=10000`,
    supabaseKey,
  );

  if (!Array.isArray(launches)) {
    throw new Error("Factory launch index returned an invalid response.");
  }

  const launchMap = new Map<string, Launch>();

  for (const launch of launches) {
    try {
      const token = normalize(launch.token_address);
      const quote = normalize(launch.quote_asset);

      if (
        quote === normalize(network.strk) ||
        quote === normalize(network.usdc)
      ) {
        launchMap.set(`${token}:${quote}`, launch);
      }
    } catch {
      // Ignore malformed launch records.
    }
  }

  if (launchMap.size === 0) {
    return {
      status: "waiting",
      scanned: 0,
      indexed: 0,
      message: "No indexed factory launches are available yet.",
    };
  }

  const backfill = await backfillMissingTradeValues(provider, base, supabaseKey)
    .catch((error) => {
      console.warn(
        "Kubofun trade enrichment backfill failed:",
        error instanceof Error ? error.message : error,
      );
      return { selected: 0, updated: 0, error: "Backfill temporarily unavailable." };
    });

  const stateUrl = new URL(`${base}/kubo_indexer_state`);
  stateUrl.searchParams.set("factory_address", `eq.${factory}`);
  stateUrl.searchParams.set("select", "last_scanned_block,last_error");
  stateUrl.searchParams.set("limit", "1");

  const stateRows = await rest(stateUrl.toString(), supabaseKey);

  const configuredStart = Number(
    process.env.KUBO_FACTORY_START_BLOCK ?? "0",
  );

  if (!Number.isSafeInteger(configuredStart) || configuredStart <= 0) {
    throw new Error("KUBO_FACTORY_START_BLOCK is invalid.");
  }

  const lastScanned = stateRows?.[0]?.last_scanned_block;
  const fromBlock = lastScanned == null
    ? configuredStart
    : Number(lastScanned) + 1;

  const latestBlock = await withRpcRetry(() => provider.getBlockNumber());

  if (fromBlock > latestBlock) {
    return {
      status: "current",
      scanned: 0,
      indexed: 0,
      lastScannedBlock: latestBlock,
      backfill,
    };
  }

  const toBlock = Math.min(
    latestBlock,
    fromBlock + BLOCK_WINDOW - 1,
  );

  const tokenDecimals = new Map<string, number>();
  const rows: Record<string, unknown>[] = [];
  let continuationToken: string | undefined;
  let pages = 0;
  const blockCache = new Map<number, Promise<any>>();
  const receiptCache = new Map<string, Promise<any>>();
  let rpcEventsReturned = 0;
  let swappedEventsMatched = 0;
  let poolFeeEventsMatched = 0;
  let launchPairEventsMatched = 0;
  let extensionEventsMatched = 0;
  let validSwapEvents = 0;
  let malformedEvents = 0;
  const transactionCache = new Map<string, Promise<string | null>>();

  do {
    const page: any = await withRpcRetry(() => provider.getEvents({
      address: network.ekuboCore,
      from_block: { block_number: fromBlock },
      to_block: { block_number: toBlock },
      keys: [[SWAPPED_SELECTOR]],
      chunk_size: RPC_PAGE_SIZE,
      ...(continuationToken
        ? { continuation_token: continuationToken }
        : {}),
    }));

    pages += 1;

    if (pages > MAX_PAGES) {
      throw new Error("Ekubo event pagination exceeded the safety limit.");
    }

    const events = (page.events ?? []) as RpcEvent[];
    rpcEventsReturned += events.length;

    for (const event of events) {
      if (
        normalize(event.from_address) !== normalize(network.ekuboCore) ||
        BigInt(event.keys?.[0] ?? "0") !== BigInt(SWAPPED_SELECTOR)
      ) {
        continue;
      }

      swappedEventsMatched += 1;
      const data = event.data ?? [];

      // Ekubo Swapped layout:
      // locker[0], pool key[1..5], params[6..11],
      // delta0[12..13], delta1[14..15], remaining state[16..20].
      if (data.length < 21) {
        malformedEvents += 1;
        continue;
      }

      const token0 = normalize(data[1]);
      const token1 = normalize(data[2]);
      const fee = BigInt(data[3]);
      const tickSpacing = BigInt(data[4]);
      const extension = normalize(data[5]);

      if (
        fee !== KUBO_POOL_FEE_1_PERCENT ||
        tickSpacing !== 1n
      ) {
        continue;
      }
      poolFeeEventsMatched += 1;

      const delta0 = parseI129(data, 12);
      const delta1 = parseI129(data, 14);

      if (delta0 === 0n || delta1 === 0n) continue;
      if ((delta0 < 0n) === (delta1 < 0n)) continue;

      const transactionHash = normalize(event.transaction_hash);

      for (const launch of launchMap.values()) {
        const token = normalize(launch.token_address);
        const quote = normalize(launch.quote_asset);

        if (
          (token0 !== token && token1 !== token) ||
          (token0 !== quote && token1 !== quote)
        ) {
          continue;
        }

        launchPairEventsMatched += 1;

        // Only index the exact factory-configured Ekubo extension.
        if (extension !== factoryExtension) continue;
        extensionEventsMatched += 1;

        const tokenIsToken0 = token0 === token;
        const deltaToken = tokenIsToken0 ? delta0 : delta1;
        const deltaQuote = tokenIsToken0 ? delta1 : delta0;

        if (
          deltaToken === 0n ||
          deltaQuote === 0n ||
          (deltaToken < 0n) === (deltaQuote < 0n)
        ) {
          continue;
        }

        validSwapEvents += 1;

        const decimalsKey = token;
        let decimals = tokenDecimals.get(decimalsKey);

        if (decimals === undefined) {
          decimals = await getDecimals(provider, launch);
          tokenDecimals.set(decimalsKey, decimals);
        }

        const quoteDecimals =
          quote === normalize(network.strk) ? 18 : 6;

        const eventIndex = await getReceiptEventIndex(provider, event, receiptCache);

        const tokenRaw = deltaToken < 0n ? -deltaToken : deltaToken;
        const quoteRaw = deltaQuote < 0n ? -deltaQuote : deltaQuote;

        let blockPromise = blockCache.get(event.block_number);
        if (!blockPromise) {
          blockPromise = withRpcRetry(() => provider.getBlock(event.block_number));
          blockCache.set(event.block_number, blockPromise);
        }
        const block: any = await blockPromise;

        const timestamp = Number(block.timestamp);

        if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
          throw new Error(
            `Invalid block timestamp at block ${event.block_number}`,
          );
        }

        let senderPromise = transactionCache.get(transactionHash);
        if (!senderPromise) {
          senderPromise = withRpcRetry(async () => {
            const transaction = await provider.getTransaction(transactionHash) as { sender_address?: string };
            return transaction.sender_address ? normalize(transaction.sender_address) : null;
          }).catch(() => null);
          transactionCache.set(transactionHash, senderPromise);
        }
        const traderAddress = await senderPromise;

        rows.push({
          token_address: token,
          quote_asset: quote,
          transaction_hash: transactionHash,
          event_index: eventIndex,
          block_number: event.block_number,
          event_timestamp: new Date(timestamp * 1000).toISOString(),
          trader_address: traderAddress,
          executor_address: normalize(data[0]),
          side: deltaToken < 0n ? "BUY" : "SELL",
          token_amount_raw: tokenRaw.toString(),
          quote_amount_raw: quoteRaw.toString(),
          token_amount: units(tokenRaw, decimals),
          quote_amount: units(quoteRaw, quoteDecimals),
        });
      }
    }

    continuationToken = page.continuation_token ?? undefined;
  } while (continuationToken);

  // Value trades using historical STRK/USD prices. USDC is valued at its $1 face value.
  const strkRows = rows.filter((row) => normalize(String(row.quote_asset)) === normalize(network.strk));
  const timestamps = strkRows.map((row) => Date.parse(String(row.event_timestamp))).filter((value) => Number.isFinite(value) && value > 0);
  const strkPrices = timestamps.length > 0
    ? await getStrkUsdPriceHistory(Math.min(...timestamps), Math.max(...timestamps))
    : [];
  const now = Date.now();
  const recentMissingStrkPrice = strkRows.some((row) => {
    const timestamp = Date.parse(String(row.event_timestamp));
    return (
      timestamp >= now - 15 * 60 * 1000 &&
      getQuoteUsdPrice(String(row.quote_asset), timestamp, strkPrices) === null
    );
  });
  const recentSpotPrice = recentMissingStrkPrice
    ? await getStrkUsdSpotPrice()
    : null;

  for (const row of rows) {
    const timestamp = Date.parse(String(row.event_timestamp));
    const historicalQuotePrice = getQuoteUsdPrice(String(row.quote_asset), timestamp, strkPrices);
    const quoteUsdPrice = historicalQuotePrice ?? (
      normalize(String(row.quote_asset)) === normalize(network.strk) &&
      timestamp >= now - 15 * 60 * 1000
        ? recentSpotPrice?.price ?? null
        : null
    );
    const values = calculateUsdTradeValues(String(row.quote_amount), String(row.token_amount), quoteUsdPrice);
    row.quote_usd_price = quoteUsdPrice;
    row.price_usd = values.priceUsd;
    row.volume_usd = values.volumeUsd;
  }

  // Persist all matching events before moving the durable cursor.
  for (let index = 0; index < rows.length; index += 100) {
    const batch = rows.slice(index, index + 100);

    const url = new URL(`${base}/kubo_pool_trades`);
    url.searchParams.set(
      "on_conflict",
      "token_address,quote_asset,transaction_hash,event_index",
    );

    await rest(url.toString(), supabaseKey, {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(batch),
    });
  }

  // Cursor advances only after every event batch has been persisted.
  await rest(`${base}/kubo_indexer_state?on_conflict=factory_address`,
    supabaseKey,
    {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        factory_address: factory,
        last_scanned_block: toBlock,
        last_success_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }),
    },
  );

  return {
    status: "saved",
    scanned: toBlock - fromBlock + 1,
    indexed: rows.length,
    backfill,
    fromBlock,
    toBlock,
    chainTip: latestBlock,
    backlogBlocks: Math.max(0, latestBlock - toBlock),
    diagnostics: {
      rpcEventsReturned,
      swappedEventsMatched,
      poolFeeEventsMatched,
      launchPairEventsMatched,
      extensionEventsMatched,
      validSwapEvents,
      malformedEvents,
      rowsPrepared: rows.length,
    },
  };
}
