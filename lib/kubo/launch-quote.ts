import { RpcProvider, hash } from "starknet";
import { cacheLife } from "next/cache";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";

const CHAIN_ID = "23448594291968334";
const ROUTER = "0x0199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const MAX_U128 = (1n << 128n) - 1n;

type StarknetEvent = {
  keys: string[];
  data: string[];
  transaction_hash: string;
  block_number: number;
};

type PoolKey = {
  token0: string;
  token1: string;
  fee: string;
  tick_spacing: number | string;
  extension: string;
};

function normalizeAddress(value: string): string {
  return `0x${BigInt(value).toString(16)}`;
}

function felt(value: string | undefined): bigint {
  if (!value) throw new Error("Factory launch event is incomplete.");
  return BigInt(value);
}

function decodeByteArray(data: string[], start: number) {
  const wordCount = Number(felt(data[start]));
  if (!Number.isSafeInteger(wordCount) || wordCount < 0 || wordCount > 4) {
    throw new Error("Invalid factory event ByteArray.");
  }

  let cursor = start + 1;
  const fullWords = data.slice(cursor, cursor + wordCount);
  cursor += wordCount;

  const pendingWord = felt(data[cursor++]);
  const pendingLength = Number(felt(data[cursor++]));
  if (!Number.isSafeInteger(pendingLength) || pendingLength < 0 || pendingLength > 31) {
    throw new Error("Invalid factory event ByteArray length.");
  }

  const fullHex = fullWords
    .map((word) => felt(word).toString(16).padStart(62, "0"))
    .join("");
  const pendingHex = pendingLength === 0
    ? ""
    : pendingWord.toString(16).padStart(pendingLength * 2, "0").slice(-pendingLength * 2);

  return {
    value: Buffer.from(fullHex + pendingHex, "hex").toString("utf8"),
    next: cursor,
  };
}

function decodeLaunch(event: StarknetEvent) {
  const token = event.keys[1];
  if (!token) throw new Error("Factory event has no token address.");

  let cursor = 1; // creator is data[0]
  const name = decodeByteArray(event.data, cursor);
  cursor = name.next;
  const symbol = decodeByteArray(event.data, cursor);
  cursor = symbol.next;

  const quoteAsset = normalizeAddress(event.data[cursor++]);

  return {
    token: normalizeAddress(token),
    name: name.value,
    symbol: symbol.value,
    quoteAsset,
    blockNumber: event.block_number,
  };
}

async function getFactoryLaunchesCached(
  factoryAddress: string,
  fromBlock: number,
  rpcUrl: string,
) {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });

  const provider = new RpcProvider({ nodeUrl: rpcUrl, baseFetch: rpcFetch });
  const selector = hash.getSelectorFromName("TokenLaunched");
  const events: StarknetEvent[] = [];
  const seen = new Set<string>();
  let continuationToken: string | undefined;

  for (let page = 0; page < 1000; page++) {
    const result = await provider.getEvents({
      address: factoryAddress,
      from_block: { block_number: fromBlock },
      to_block: "latest",
      keys: [[selector]],
      chunk_size: 100,
      ...(continuationToken ? { continuation_token: continuationToken } : {}),
    });

    events.push(...(result.events as StarknetEvent[]));
    const next = result.continuation_token ?? undefined;

    if (!next) {
      continuationToken = undefined;
      break;
    }
    if (seen.has(next)) throw new Error("Factory event pagination cursor repeated.");

    seen.add(next);
    continuationToken = next;
  }

  if (continuationToken) {
    throw new Error("Factory event history exceeded the safe pagination limit.");
  }

  return events.map(decodeLaunch);
}

async function getFactoryExtensionCached(factoryAddress: string, rpcUrl: string) {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });

  const provider = new RpcProvider({ nodeUrl: rpcUrl, baseFetch: rpcFetch });
  const result = await provider.callContract({
    contractAddress: factoryAddress,
    entrypoint: "get_twap_extension",
    calldata: [],
  }, "latest");

  return normalizeAddress(result[0] ?? "0x0");
}

async function getExactPool(
  token: string,
  quoteAsset: string,
  extension: string,
): Promise<PoolKey> {
  const network = KUBO_CHAIN_CONFIG.mainnet;
  const expectedFee = KUBO_POOL_FEE_1_PERCENT;
  let after: string | null = null;

  for (let page = 0; page < 5; page++) {
    const url = new URL(
      `https://prod-api.ekubo.org/poolKeys/${CHAIN_ID}/${network.ekuboCore}`,
    );
    url.searchParams.set("tokenA", token);
    url.searchParams.set("tokenB", quoteAsset);
    url.searchParams.set("extension", extension);
    url.searchParams.set("limit", "200");
    if (after) url.searchParams.set("after", after);

    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `KuboFun pool lookup failed (HTTP ${response.status}): ${errorBody.slice(0, 1000)}`
      );
    }

    const result = await response.json();
    const pool = (result.pools ?? []).find((candidate: any) => {
      const key = candidate.pool_key;
      if (!key) return false;

      return (
        normalizeAddress(key.token0) === token &&
        normalizeAddress(key.token1) === quoteAsset &&
        BigInt(key.fee) === expectedFee &&
        Number(key.tick_spacing) === 1 &&
        normalizeAddress(key.extension) === extension &&
        Boolean(candidate.pool_id) &&
        Boolean(candidate.state?.sqrt_ratio)
      );
    });

    if (pool) return pool.pool_key as PoolKey;

    after = result.next_cursor ?? null;
    if (!result.has_more || !after) break;
  }

  throw new Error(
    "The exact KuboFun 1% TWAP pool is not indexed yet. No alternative pool will be used.",
  );
}

function readSigned(data: string[], cursor: { value: number }) {
  const mag = BigInt(data[cursor.value++] ?? "0");
  const sign = BigInt(data[cursor.value++] ?? "0") !== 0n;
  return { mag, sign };
}

/**
 * Returns null for ordinary non-KuboFun pairs.
 * Throws when a KuboFun token is involved but the selected pair is invalid.
 */
export async function getKuboLaunchQuote(
  tokenInValue: string,
  tokenOutValue: string,
  amountValue: string,
) {
  const tokenIn = normalizeAddress(tokenInValue);
  const tokenOut = normalizeAddress(tokenOutValue);
  const amount = BigInt(amountValue);

  if (amount <= 0n || amount > MAX_U128) {
    throw new Error("Trade amount is outside Ekubo's supported exact-input range.");
  }

  const factoryAddressValue =
    process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    "";
  if (!factoryAddressValue) throw new Error("KuboFun factory address is not configured.");

  const startBlockValue = process.env.KUBO_FACTORY_START_BLOCK;
  if (!startBlockValue) throw new Error("KUBO_FACTORY_START_BLOCK is not configured.");
  const fromBlock = Number(startBlockValue);
  if (!Number.isSafeInteger(fromBlock) || fromBlock < 0) {
    throw new Error("KUBO_FACTORY_START_BLOCK is invalid.");
  }

  const factoryAddress = normalizeAddress(factoryAddressValue);
  const rpcUrl = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
  // Factory history is shared through Next's server cache. Previously every
  // quote request rescanned every TokenLaunched event from the deployment block.
  const launches = await getFactoryLaunchesCached(factoryAddress, fromBlock, rpcUrl);

  const inputLaunch = launches.find((launch) => launch.token === tokenIn);
  const outputLaunch = launches.find((launch) => launch.token === tokenOut);

  if (!inputLaunch && !outputLaunch) return null;

  if (inputLaunch && outputLaunch) {
    throw new Error("Swapping directly between two KuboFun launch tokens is not supported.");
  }

  const launch = inputLaunch ?? outputLaunch!;
  const quoteAsset = launch.quoteAsset;
  const network = KUBO_CHAIN_CONFIG.mainnet;

  const supportedQuoteAssets = [
    normalizeAddress(network.strk),
    normalizeAddress(network.usdc),
  ];

  if (!supportedQuoteAssets.includes(quoteAsset)) {
    throw new Error("This KuboFun launch uses a quote asset not currently supported by in-app swaps.");
  }

  const expectedInput = inputLaunch ? launch.token : quoteAsset;
  const expectedOutput = inputLaunch ? quoteAsset : launch.token;

  if (tokenIn !== expectedInput || tokenOut !== expectedOutput) {
    throw new Error(
      `This launch can only be swapped against its recorded ${quoteAsset === normalizeAddress(network.strk) ? "STRK" : "USDC"} quote asset.`,
    );
  }

  const extension = await getFactoryExtensionCached(factoryAddress, rpcUrl);
  if (BigInt(extension) === 0n) {
    throw new Error("KuboFun factory has no configured TWAP extension.");
  }

  // Verified against KuboFun position NFT #2292487.
  // Do not depend on the public pool index or silently select another pool.
  const verifiedExtension =
    "0x2338c7029194894f231793e5d561110d794c4b8016e2554c3a6b50786014323";

  if (extension !== normalizeAddress(verifiedExtension)) {
    throw new Error(
      "Factory TWAP extension does not match the verified KuboFun pool."
    );
  }

  const poolKey = {
    token0: launch.token,
    token1: quoteAsset,
    fee: KUBO_POOL_FEE_1_PERCENT.toString(),
    tick_spacing: 1,
    extension,
  };

  if (BigInt(poolKey.token0) >= BigInt(poolKey.token1)) {
    throw new Error("Verified KuboFun pool token ordering is invalid.");
  }

  const provider = new RpcProvider({ nodeUrl: rpcUrl, baseFetch: rpcFetch });
  const quoteBlock = await provider.getBlockNumber();
  const route = [{
    pool_key: {
      token0: normalizeAddress(poolKey.token0),
      token1: normalizeAddress(poolKey.token1),
      fee: BigInt(poolKey.fee).toString(),
      tick_spacing: Number(poolKey.tick_spacing),
      extension: normalizeAddress(poolKey.extension),
    },
    sqrt_ratio_limit: "0",
    skip_ahead: 0,
  }];

  const calldata = [
    "1", // one split
    "1", // one hop
    route[0].pool_key.token0,
    route[0].pool_key.token1,
    route[0].pool_key.fee,
    route[0].pool_key.tick_spacing.toString(),
    route[0].pool_key.extension,
    "0", "0", // sqrt_ratio_limit = 0
    "0", // skip_ahead
    tokenIn,
    amount.toString(),
    "0", // positive exact-input amount
  ];

  const routerResult = await provider.callContract({
    contractAddress: ROUTER,
    entrypoint: "quote_multi_multihop_swap",
    calldata,
  }, quoteBlock);

  const cursor = { value: 0 };
  const splitCount = Number(BigInt(routerResult[cursor.value++] ?? "0"));
  if (splitCount !== 1) throw new Error("Ekubo router returned an unexpected split count.");

  const hopCount = Number(BigInt(routerResult[cursor.value++] ?? "0"));
  if (hopCount !== 1) throw new Error("Ekubo router returned an unexpected hop count.");

  const amount0 = readSigned(routerResult, cursor);
  const amount1 = readSigned(routerResult, cursor);

  const inputDelta = inputLaunch ? amount0 : amount1;
  const outputDelta = inputLaunch ? amount1 : amount0;

  if (inputDelta.sign || !outputDelta.sign ||
      inputDelta.mag !== amount || outputDelta.mag <= 0n) {
    throw new Error("Ekubo router returned invalid KuboFun pool quote deltas.");
  }

  if (cursor.value !== routerResult.length) {
    throw new Error("Ekubo router returned unexpected trailing quote data.");
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const quote = {
    block_number: quoteBlock,
    quote_timestamp: timestamp,
    total_calculated: outputDelta.mag.toString(),
    splits: [{
      amount_specified: amount.toString(),
      amount_calculated: outputDelta.mag.toString(),
      route,
    }],
  };

  return {
    quote,
    launchToken: launch.token,
    quoteAsset,
    quoteSymbol: quoteAsset === normalizeAddress(network.strk) ? "STRK" : "USDC",
    poolKey,
  };
}
