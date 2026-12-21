import { connection } from "next/server";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { KUBO_POOL_FEE_1_PERCENT } from "@/lib/kubo/launch-config";
import {
  calculateUsdTradeValues,
  getQuoteUsdPrice,
  getStrkUsdPriceHistory,
} from "@/lib/kubo/quote-usd";

const CHAIN_ID = "23448594291968334";
const MAX_TRADES = 30;
export const maxDuration = 60;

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
  event_index?: number | string;
  transaction_index?: number | string;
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
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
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
  let cursor = 0;

  const worker = async () => {
    while (cursor < hashes.length) {
      const transactionHash = hashes[cursor++];
      let trader: string | null = null;

      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const transaction = await provider.getTransaction(
            transactionHash,
          ) as { sender_address?: string };
          trader = transaction.sender_address
            ? normalizeAddress(transaction.sender_address)
            : null;
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const rateLimited = /-32007|-32011|too many requests|request too fast|cu limit exceeded/i.test(message);
          if (!rateLimited || attempt === 3) break;
          await new Promise((resolve) => setTimeout(resolve, 300 * (2 ** attempt)));
        }
      }

      result.set(transactionHash, trader);
    }
  };

  await Promise.all([worker(), worker()]);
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

    const provider = new RpcProvider({ nodeUrl: network.rpcUrl });

    // Historical indexing runs on a protected scheduled job, never on a
    // user-facing request. This endpoint only reads and saves the requested
    // token's latest verified Ekubo pair events.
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

    if (BigInt(extensionAddress) === 0n) {
      throw new Error("KuboFun factory returned no TWAP extension.");
    }

    const tokenDecimals = Number(BigInt(decimalsResult[0] ?? "0"));

    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      throw new Error("On-chain KuboFun token decimals are invalid or unavailable.");
    }

    const quoteDecimals = quoteSymbol === "STRK" ? 18 : 6;

    // Ekubo pool token ordering is canonical numeric address order.
    // delta0 belongs to token0 and delta1 belongs to token1.
    const tokenIsToken0 = BigInt(tokenAddress) < BigInt(quoteAddress);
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

    const swaps = events
      .map((event) => ({
        event,
        eventIndex:
          event.event_index !== undefined &&
          Number.isSafeInteger(Number(event.event_index)) &&
          Number(event.event_index) >= 0
            ? Number(event.event_index)
            : null,
      }))
      .filter(({ event }) => {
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
      .map(({ event, eventIndex }) => {
        const deltaToken = BigInt(
          tokenIsToken0 ? event.delta0 : event.delta1,
        );
        const deltaQuote = BigInt(
          tokenIsToken0 ? event.delta1 : event.delta0,
        );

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
          eventIndex,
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
      .slice(0, MAX_TRADES);

    const traderByHash = await getTraderAddresses(
      provider,
      [...new Set(swaps.map((trade) => trade.transactionHash))],
    );

    let trades = swaps.map((trade) => ({
      ...trade,
      trader: traderByHash.get(trade.transactionHash) ?? null,
      quoteUsdPrice: null as number | null,
      priceUsd: null as number | null,
      volumeUsd: null as number | null,
    }));

    const tradeTimestamps = trades
      .map((trade) => trade.timestamp * 1000)
      .filter((timestamp) => Number.isFinite(timestamp) && timestamp > 0);
    const strkPrices = quoteSymbol === "STRK" && tradeTimestamps.length > 0
      ? await getStrkUsdPriceHistory(
          Math.min(...tradeTimestamps),
          Math.max(...tradeTimestamps),
        )
      : [];

    trades = trades.map((trade) => {
      const quoteUsdPrice = getQuoteUsdPrice(
        quoteAddress,
        trade.timestamp * 1000,
        strkPrices,
      );
      const usdValues = calculateUsdTradeValues(
        trade.quoteAmount,
        trade.tokenAmount,
        quoteUsdPrice,
      );

      return {
        ...trade,
        quoteUsdPrice,
        priceUsd: usdValues.priceUsd,
        volumeUsd: usdValues.volumeUsd,
      };
    });

    // Save only the already-verified exact-pool events. Repeated requests
    // upsert by token, quote asset, transaction and event index.
    let tradeIndexStatus: "saved" | "unavailable" | "error" = "unavailable";
    let tradeIndexError: string | null = null;

    try {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY;

      const persistableTrades = trades.filter(
        (trade): trade is typeof trade & { eventIndex: number } =>
          trade.eventIndex !== null,
      );

      if (supabaseUrl && supabaseKey) {
        if (persistableTrades.length > 0) {
        const rows = persistableTrades.map((trade) => ({
          token_address: tokenAddress,
          quote_asset: quoteAddress,
          transaction_hash: trade.transactionHash,
          event_index: trade.eventIndex,
          event_timestamp: new Date(trade.timestamp * 1000).toISOString(),
          trader_address: trade.trader,
          executor_address: trade.executor,
          side: trade.side,
          token_amount_raw: trade.tokenAmountRaw,
          quote_amount_raw: trade.quoteAmountRaw,
          token_amount: trade.tokenAmount,
          quote_amount: trade.quoteAmount,
          quote_usd_price: trade.quoteUsdPrice,
          price_usd: trade.priceUsd,
          volume_usd: trade.volumeUsd,
        }));

        const indexUrl = new URL(
          "/rest/v1/kubo_pool_trades",
          supabaseUrl,
        );
        indexUrl.searchParams.set(
          "on_conflict",
          "token_address,quote_asset,transaction_hash,event_index",
        );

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
            `Pool trade index returned HTTP ${indexResponse.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
          );
        }

        tradeIndexStatus = "saved";

        }

        // Read the durable, deduplicated trade history back for the response.
        const historyUrl = new URL(
          "/rest/v1/kubo_pool_trades",
          supabaseUrl,
        );
        historyUrl.searchParams.set(
          "select",
          "event_index,event_timestamp,transaction_hash,trader_address,executor_address,side,token_amount_raw,quote_amount_raw,token_amount,quote_amount,quote_usd_price,price_usd,volume_usd",
        );
        historyUrl.searchParams.set("token_address", `eq.${tokenAddress}`);
        historyUrl.searchParams.set("quote_asset", `eq.${quoteAddress}`);
        historyUrl.searchParams.set("order", "event_timestamp.desc");
        historyUrl.searchParams.set("limit", "1000");

        const historyResponse = await fetch(historyUrl.toString(), {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });

        if (historyResponse.ok) {
          const historyRows = await historyResponse.json();
          if (Array.isArray(historyRows) && historyRows.length > 0) {
            trades = historyRows.map((row: any) => ({
              eventIndex: Number(row.event_index || 0),
              side: row.side === "BUY" ? "BUY" as const : "SELL" as const,
              tokenAmountRaw: String(row.token_amount_raw),
              quoteAmountRaw: String(row.quote_amount_raw),
              tokenAmount: String(row.token_amount),
              quoteAmount: String(row.quote_amount),
              quoteUsdPrice: row.quote_usd_price == null ? null : Number(row.quote_usd_price),
              priceUsd: row.price_usd == null ? null : Number(row.price_usd),
              volumeUsd: row.volume_usd == null ? null : Number(row.volume_usd),
              timestamp: Math.floor(Date.parse(String(row.event_timestamp)) / 1000),
              transactionHash: normalizeAddress(String(row.transaction_hash)),
              executor: row.executor_address ? normalizeAddress(String(row.executor_address)) : "",
              trader: row.trader_address ? normalizeAddress(String(row.trader_address)) : null,
              poolFeeBps: 100,
            }));
          }
        }
      } else if (trades.length === 0) {
        tradeIndexStatus = "saved";
      }
    } catch (indexError) {
      tradeIndexStatus = "error";
      tradeIndexError =
        indexError instanceof Error
          ? indexError.message
          : "Pool trade index write failed.";
      console.error("Kubofun pool trade indexing failed:", tradeIndexError);
    }

    return Response.json({
      success: true,
      source: "Ekubo indexed pair swap events",
      network: "Starknet Mainnet",
      token: tokenAddress,
      quoteAsset: quoteSymbol,
      count: trades.length,
      indexing: {
        status: tradeIndexStatus,
        error: tradeIndexError,
      },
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
