import { connection } from "next/server";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";

const CHAIN_ID = "23448594291968334";
const MAX_TRADES = 30;

type EkuboPairEvent = {
  type: number;
  core_address: string;
  locker: string;
  timestamp: string;
  transaction_hash: string;
  delta0: string;
  delta1: string;
};

function normalizeAddress(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}

function formatUnits(raw: bigint, decimals: number): string {
  const negative = raw < 0n;
  const absolute = negative ? -raw : raw;
  const scale = 10n ** BigInt(decimals);
  const whole = absolute / scale;
  const fraction = (absolute % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

function parseTimestamp(value: string): number {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

async function getJson(url: string, stage: string) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/json" },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${stage} returned HTTP ${response.status}.`);
  }
  return body;
}

async function getTraderAddresses(provider: RpcProvider, hashes: string[]) {
  const result = new Map<string, string | null>();
  for (let index = 0; index < hashes.length; index += 5) {
    const batch = hashes.slice(index, index + 5);
    const resolved = await Promise.all(batch.map(async (transactionHash) => {
      try {
        const transaction = await provider.getTransaction(transactionHash) as { sender_address?: string };
        return [transactionHash, transaction.sender_address ? normalizeAddress(transaction.sender_address) : null] as const;
      } catch {
        return [transactionHash, null] as const;
      }
    }));
    for (const [transactionHash, trader] of resolved) result.set(transactionHash, trader);
  }
  return result;
}

export async function GET(request: Request) {
  await connection();

  try {
    const { searchParams } = new URL(request.url);
    const tokenInput = searchParams.get("token") ?? "";
    const quoteSymbol = (searchParams.get("quoteAsset") ?? "USDC").toUpperCase();

    if (!/^0x[0-9a-fA-F]{1,64}$/.test(tokenInput) || BigInt(tokenInput) === 0n) {
      return Response.json({ success: false, error: "A valid KuboFun token address is required." }, { status: 400 });
    }
    if (quoteSymbol !== "STRK" && quoteSymbol !== "USDC") {
      return Response.json({ success: false, error: "Unsupported KuboFun quote asset." }, { status: 400 });
    }

    const network = KUBO_CHAIN_CONFIG.mainnet;
    const tokenAddress = normalizeAddress(tokenInput);
    const quoteAddress = quoteSymbol === "STRK" ? network.strk : network.usdc;
    if (BigInt(tokenAddress) >= BigInt(quoteAddress)) {
      return Response.json({ success: false, error: "The token is not ordered as token0 for its KuboFun launch pool." }, { status: 409 });
    }

    const factoryAddress =
      process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      "";
    if (!factoryAddress) {
      return Response.json({ success: false, error: "KuboFun factory address is not configured." }, { status: 503 });
    }

    const provider = new RpcProvider({ nodeUrl: network.rpcUrl });
    const [extensionResult, decimalsResult] = await Promise.all([
      provider.callContract({
        contractAddress: factoryAddress,
        entrypoint: "get_twap_extension",
        calldata: [],
      }, "latest"),
      provider.callContract({
        contractAddress: tokenAddress,
        entrypoint: "decimals",
        calldata: [],
      }, "latest"),
    ]);

    const extensionAddress = normalizeAddress(extensionResult[0] ?? "0x0");
    if (BigInt(extensionAddress) === 0n) throw new Error("KuboFun factory returned no TWAP extension.");
    const tokenDecimals = Number(BigInt(decimalsResult[0] ?? "0"));
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      throw new Error("On-chain KuboFun token decimals are invalid or unavailable.");
    }
    const quoteDecimals = quoteSymbol === "STRK" ? 18 : 6;

    const poolUrl = new URL(`https://prod-api.ekubo.org/poolKeys/${CHAIN_ID}/${network.ekuboCore}`);
    poolUrl.searchParams.set("tokenA", tokenAddress);
    poolUrl.searchParams.set("tokenB", quoteAddress);
    poolUrl.searchParams.set("extension", extensionAddress);
    poolUrl.searchParams.set("limit", "200");

    let pool: { pool_id: string; pool_key: { token0: string; token1: string; fee: string; tick_spacing: number | string; extension: string } } | null = null;
    let cursor: string | null = null;
    for (let page = 0; page < 5 && !pool; page++) {
      const url = new URL(poolUrl);
      if (cursor) url.searchParams.set("after", cursor);
      const poolResponse = await getJson(url.toString(), "KuboFun Ekubo pool lookup");
      pool = (poolResponse.pools ?? []).find((candidate: any) => {
        const key = candidate.pool_key;
        return key &&
          normalizeAddress(key.token0) === tokenAddress &&
          normalizeAddress(key.token1) === normalizeAddress(quoteAddress) &&
          BigInt(key.fee) === KUBO_POOL_FEE_1_PERCENT &&
          Number(key.tick_spacing) === 1 &&
          BigInt(key.extension) === BigInt(extensionAddress);
      }) ?? null;
      cursor = poolResponse.next_cursor ?? null;
      if (!pool && !poolResponse.has_more) break;
    }

    if (!pool?.pool_id) {
      return Response.json({ success: false, error: "The KuboFun 1% pool is not indexed yet." }, { status: 404 });
    }

    const eventsUrl = new URL(
      `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`,
    );
    eventsUrl.searchParams.set("coreAddress", network.ekuboCore);
    eventsUrl.searchParams.set("poolId", BigInt(pool.pool_id).toString());
    const eventResponse = await getJson(eventsUrl.toString(), "Ekubo pool events");
    const events = (eventResponse.data ?? []) as EkuboPairEvent[];

    // Ekubo pair-event type 0 is a Core Swapped event; type 1 is a
    // position update and must never be presented as a user trade.
    const swaps = events
      .filter((event) => event.type === 0)
      .map((event) => {
        const deltaToken = BigInt(event.delta0);
        const deltaQuote = BigInt(event.delta1);
        if (deltaToken === 0n || deltaQuote === 0n || (deltaToken < 0n) === (deltaQuote < 0n)) return null;
        return {
          side: deltaToken < 0n ? "BUY" as const : "SELL" as const,
          tokenAmountRaw: (deltaToken < 0n ? -deltaToken : deltaToken).toString(),
          quoteAmountRaw: (deltaQuote < 0n ? -deltaQuote : deltaQuote).toString(),
          tokenAmount: formatUnits(deltaToken < 0n ? -deltaToken : deltaToken, tokenDecimals),
          quoteAmount: formatUnits(deltaQuote < 0n ? -deltaQuote : deltaQuote, quoteDecimals),
          timestamp: parseTimestamp(event.timestamp),
          transactionHash: event.transaction_hash,
          executor: normalizeAddress(event.locker),
          poolFeeBps: 100,
        };
      })
      .filter((trade): trade is NonNullable<typeof trade> => trade !== null)
      .filter((trade) => trade.timestamp > 0 && Boolean(trade.transactionHash))
      // The upstream event feed's ordering is not part of our API contract.
      // Sort explicitly so the UI always receives the newest 30 swaps.
      .sort((left, right) => right.timestamp - left.timestamp)
      .slice(0, MAX_TRADES);

    const traderByHash = await getTraderAddresses(
      provider,
      [...new Set(swaps.map((trade) => trade.transactionHash))],
    );
    const trades = swaps.map((trade) => ({
      ...trade,
      trader: traderByHash.get(trade.transactionHash) ?? null,
    }));

    return Response.json({
      success: true,
      source: "Ekubo indexed Core Swapped events",
      network: "Starknet Mainnet",
      poolId: BigInt(pool.pool_id).toString(),
      token: tokenAddress,
      quoteAsset: quoteSymbol,
      count: trades.length,
      trades,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Could not load KuboFun trade history.",
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
