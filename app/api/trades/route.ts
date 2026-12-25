import { connection } from "next/server";
import { cacheLife } from "next/cache";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_LAUNCH_CONFIG, KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";
import { getFactoryTwapExtension } from "@/lib/kubo/pool-cache";

const CHAIN_ID = "23448594291968334";
const MAX_TRADES = 30;

type EkuboPairEvent = {
  type: number;
  core_address: string;
  extension: string;
  fee: string;
  tick_spacing: number | string;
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
  const fraction = (absolute % scale)
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

function parseTimestamp(value: string): number {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.floor(numeric > 1e12 ? numeric / 1000 : numeric);
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

async function getJson(url: string, stage: string) {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    headers: { accept: "application/json" },
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(`${stage} returned HTTP ${response.status}.`);
  }

  return body;
}


async function getPositionExtension(
  tokenAddress: string,
  quoteAddress: string,
  positionId: string,
  coreAddress: string,
) {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
  const url = new URL(`https://prod-api.ekubo.org/pair/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/positions`);
  url.searchParams.set("coreAddress", coreAddress);
  const response = await getJson(url.toString(), "Ekubo KuboFun position lookup");
  const position = (Array.isArray(response.data) ? response.data : []).find((item: any) => {
    try {
      return BigInt(item.id) === BigInt(positionId);
    } catch {
      return false;
    }
  });
  const key = position?.pool_key;
  if (
    !key ||
    normalizeAddress(key.token0) !== normalizeAddress(tokenAddress) ||
    normalizeAddress(key.token1) !== normalizeAddress(quoteAddress) ||
    BigInt(key.fee) !== KUBO_POOL_FEE_1_PERCENT ||
    Number(BigInt(key.tick_spacing)) !== 1
  ) {
    throw new Error("The KuboFun launch position could not be verified against Ekubo.");
  }
  return normalizeAddress(key.extension);
}

async function getTraderAddresses(rpcUrl: string, hashes: string[]) {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 3600, expire: 86400 });
  const provider = new RpcProvider({ nodeUrl: rpcUrl, baseFetch: rpcFetch });
  const result = new Map<string, string | null>();

  for (let index = 0; index < hashes.length; index += 5) {
    const batch = hashes.slice(index, index + 5);

    const resolved = await Promise.all(
      batch.map(async (transactionHash) => {
        try {
          const transaction = await provider.getTransaction(
            transactionHash,
          ) as { sender_address?: string };

          return [
            transactionHash,
            transaction.sender_address
              ? normalizeAddress(transaction.sender_address)
              : null,
          ] as const;
        } catch {
          return [transactionHash, null] as const;
        }
      }),
    );

    for (const [hash, trader] of resolved) {
      result.set(hash, trader);
    }
  }

  return result;
}

export async function GET(request: Request) {
  await connection();

  try {
    const { searchParams } = new URL(request.url);
    const tokenInput = searchParams.get("token") ?? "";
    const quoteSymbol = (
      searchParams.get("quoteAsset") ?? "STRK"
    ).toUpperCase();

    if (!/^0x[0-9a-fA-F]{1,64}$/.test(tokenInput) || BigInt(tokenInput) === 0n) {
      return Response.json(
        { success: false, error: "A valid KuboFun token address is required." },
        { status: 400 },
      );
    }

    if (quoteSymbol !== "STRK" && quoteSymbol !== "USDC") {
      return Response.json(
        { success: false, error: "Unsupported KuboFun quote asset." },
        { status: 400 },
      );
    }

    const network = KUBO_CHAIN_CONFIG.mainnet;
    const tokenAddress = normalizeAddress(tokenInput);
    const quoteAddress = normalizeAddress(
      quoteSymbol === "STRK" ? network.strk : network.usdc,
    );

    const factoryAddress =
      process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
      "";

    if (!factoryAddress) {
      return Response.json(
        { success: false, error: "KuboFun factory address is not configured." },
        { status: 503 },
      );
    }

    const positionId = searchParams.get("positionId")?.trim() ?? "";
    const extensionAddress = positionId
      ? await getPositionExtension(tokenAddress, quoteAddress, positionId, network.ekuboCore)
      : normalizeAddress(await getFactoryTwapExtension(factoryAddress));

    if (BigInt(extensionAddress) === 0n) {
      throw new Error("KuboFun factory returned no TWAP extension.");
    }

    const tokenDecimals = KUBO_LAUNCH_CONFIG.tokenDecimals;

    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      throw new Error("On-chain KuboFun token decimals are invalid or unavailable.");
    }

    const quoteDecimals = quoteSymbol === "STRK" ? 18 : 6;

    // Query in token/quote order. Ekubo's pair endpoint returns
    // delta0 and delta1 in this requested pair order.
    const eventsUrl = new URL(
      `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${tokenAddress}/${quoteAddress}/events`,
    );

    const eventResponse = await getJson(
      eventsUrl.toString(),
      "Ekubo pair events",
    );

    const events = Array.isArray(eventResponse.data)
      ? eventResponse.data as EkuboPairEvent[]
      : [];

    const requestedLimit = Number(searchParams.get("limit") ?? MAX_TRADES);
    const tradeLimit = Number.isInteger(requestedLimit) ? Math.min(MAX_TRADES, Math.max(1, requestedLimit)) : MAX_TRADES;

    const swaps = events
      .filter((event) => {
        if (event.type !== 0) return false;

        try {
          return (
            normalizeAddress(event.core_address) ===
              normalizeAddress(network.ekuboCore) &&
            BigInt(event.extension) === BigInt(extensionAddress) &&
            BigInt(event.fee) === KUBO_POOL_FEE_1_PERCENT &&
            Number(event.tick_spacing) === 1
          );
        } catch {
          return false;
        }
      })
      .map((event) => {
        const deltaToken = BigInt(event.delta0);
        const deltaQuote = BigInt(event.delta1);

        if (
          deltaToken === 0n ||
          deltaQuote === 0n ||
          (deltaToken < 0n) === (deltaQuote < 0n)
        ) {
          return null;
        }

        const tokenAmountRaw = deltaToken < 0n
          ? -deltaToken
          : deltaToken;

        const quoteAmountRaw = deltaQuote < 0n
          ? -deltaQuote
          : deltaQuote;

        return {
          side: deltaToken < 0n ? "BUY" as const : "SELL" as const,
          tokenAmountRaw: tokenAmountRaw.toString(),
          quoteAmountRaw: quoteAmountRaw.toString(),
          tokenAmount: formatUnits(tokenAmountRaw, tokenDecimals),
          quoteAmount: formatUnits(quoteAmountRaw, quoteDecimals),
          timestamp: parseTimestamp(event.timestamp),
          transactionHash: normalizeAddress(event.transaction_hash),
          executor: normalizeAddress(event.locker),
          poolFeeBps: 100,
        };
      })
      .filter((trade): trade is NonNullable<typeof trade> => trade !== null)
      .filter((trade) => trade.timestamp > 0 && Boolean(trade.transactionHash))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, tradeLimit);

    const includeTrader = searchParams.get("includeTrader") !== "false";
    const traderByHash = includeTrader
      ? await getTraderAddresses(
          network.rpcUrl,
          [...new Set(swaps.map((trade) => trade.transactionHash))],
        )
      : new Map<string, string | null>();

    const trades = swaps.map((trade) => ({
      ...trade,
      trader: traderByHash.get(trade.transactionHash) ?? null,
    }));

    return Response.json({
      success: true,
      source: "Ekubo indexed pair swap events",
      network: "Starknet Mainnet",
      token: tokenAddress,
      quoteAsset: quoteSymbol,
      count: trades.length,
      trades,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error
        ? error.message
        : "Could not load KuboFun trade history.",
    }, {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
