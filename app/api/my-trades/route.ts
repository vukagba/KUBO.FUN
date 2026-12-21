import { connection, NextRequest, NextResponse } from "next/server";


const PAGE_SIZE = 1000;
const MAX_PAGES = 100;

type TradeRow = {
  id: number;
  token_address: string;
  quote_asset: string;
  transaction_hash: string;
  event_index: number;
  block_number: number | null;
  event_timestamp: string;
  trader_address: string | null;
  executor_address: string | null;
  side: "BUY" | "SELL";
  token_amount: string | number | null;
  quote_amount: string | number | null;
  quote_usd_price: string | number | null;
  price_usd: string | number | null;
  volume_usd: string | number | null;
};

type LaunchRow = {
  token_address: string;
  token_name: string;
  token_symbol: string;
  token_decimals: number | null;
  quote_asset: string;
  quote_symbol: string | null;
  current_price_usd: string | number | null;
  price_status: string | null;
};

function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

function validAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{1,64}$/.test(value);
}

function numericOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getSupabaseCredentials() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    throw new Error("Supabase server credentials are unavailable.");
  }

  return { url, key };
}

async function supabaseGet<T>(
  url: URL,
  key: string,
  range?: { from: number; to: number },
): Promise<{ rows: T; contentRange: string | null }> {
  const response = await fetch(url.toString(), {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(range
        ? {
            Range: `${range.from}-${range.to}`,
            "Range-Unit": "items",
          }
        : {}),
      Prefer: "count=exact",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Supabase returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 250)}` : ""}`,
    );
  }

  return {
    rows: (await response.json()) as T,
    contentRange: response.headers.get("content-range"),
  };
}

export async function GET(request: NextRequest) {
  await connection();

  try {
    const requestedWallet = request.nextUrl.searchParams.get("wallet");

    if (!requestedWallet || !validAddress(requestedWallet)) {
      return NextResponse.json(
        { error: "A valid Starknet wallet address is required." },
        { status: 400 },
      );
    }

    const wallet = normalizeAddress(requestedWallet);
    const { url: supabaseUrl, key } = getSupabaseCredentials();

    // Fetch every indexed trade attributed to this wallet.
    // Stable identity ordering prevents timestamp ties from skipping rows.
    const trades: TradeRow[] = [];
    let pagesFetched = 0;
    let reachedEnd = false;
    let totalMatchingRows: number | null = null;

    for (let page = 0; page < MAX_PAGES; page++) {
      const offset = page * PAGE_SIZE;

      const historyUrl = new URL(
        "/rest/v1/kubo_pool_trades",
        supabaseUrl,
      );

      historyUrl.searchParams.set(
        "select",
        [
          "id",
          "token_address",
          "quote_asset",
          "transaction_hash",
          "event_index",
          "block_number",
          "event_timestamp",
          "trader_address",
          "executor_address",
          "side",
          "token_amount",
          "quote_amount",
          "quote_usd_price",
          "price_usd",
          "volume_usd",
        ].join(","),
      );

      historyUrl.searchParams.set("trader_address", `eq.${wallet}`);
      historyUrl.searchParams.set("order", "id.asc");
      historyUrl.searchParams.set("limit", String(PAGE_SIZE));

      const result = await supabaseGet<TradeRow[]>(
        historyUrl,
        key,
        { from: offset, to: offset + PAGE_SIZE - 1 },
      );

      const rows = Array.isArray(result.rows) ? result.rows : [];
      pagesFetched++;

      trades.push(...rows);

      if (result.contentRange) {
        const total = result.contentRange.split("/")[1];
        if (total && total !== "*") {
          const parsed = Number(total);
          if (Number.isFinite(parsed)) totalMatchingRows = parsed;
        }
      }

      if (rows.length < PAGE_SIZE) {
        reachedEnd = true;
        break;
      }

      if (
        totalMatchingRows !== null &&
        trades.length >= totalMatchingRows
      ) {
        reachedEnd = true;
        break;
      }
    }

    if (
      totalMatchingRows !== null &&
      trades.length >= totalMatchingRows
    ) {
      reachedEnd = true;
    }

    // Load factory launch metadata for the tokens in this wallet history.
    const tokenAddresses = [
      ...new Set(
        trades.map((trade) => normalizeAddress(trade.token_address)),
      ),
    ];

    const launches = new Map<string, LaunchRow>();

    if (tokenAddresses.length > 0) {
      const launchUrl = new URL(
        "/rest/v1/kubo_factory_launches",
        supabaseUrl,
      );

      launchUrl.searchParams.set(
        "select",
        [
          "token_address",
          "token_name",
          "token_symbol",
          "token_decimals",
          "quote_asset",
          "quote_symbol",
          "current_price_usd",
          "price_status",
        ].join(","),
      );

      launchUrl.searchParams.set(
        "token_address",
        `in.(${tokenAddresses.join(",")})`,
      );

      launchUrl.searchParams.set("limit", "10000");

      const result = await supabaseGet<LaunchRow[]>(launchUrl, key);

      for (const launch of Array.isArray(result.rows) ? result.rows : []) {
        launches.set(normalizeAddress(launch.token_address), launch);
      }
    }

    // Read indexer checkpoint. This is useful coverage information,
    // but does not by itself prove every historical wallet trade was attributed.
    let indexerState: {
      lastScannedBlock: number | null;
      lastError: string | null;
    } = {
      lastScannedBlock: null,
      lastError: null,
    };

    const factoryAddress = process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS;

    if (factoryAddress) {
      const stateUrl = new URL(
        "/rest/v1/kubo_indexer_state",
        supabaseUrl,
      );

      stateUrl.searchParams.set(
        "select",
        "last_scanned_block,last_error",
      );
      stateUrl.searchParams.set(
        "factory_address",
        `eq.${normalizeAddress(factoryAddress)}`,
      );
      stateUrl.searchParams.set("limit", "1");

      const result = await supabaseGet<
        Array<{
          last_scanned_block: number | string | null;
          last_error: string | null;
        }>
      >(stateUrl, key);

      const state = Array.isArray(result.rows)
        ? result.rows[0]
        : undefined;

      if (state) {
        indexerState = {
          lastScannedBlock: numericOrNull(state.last_scanned_block),
          lastError: state.last_error ?? null,
        };
      }
    }

    const formattedTrades = trades.map((trade) => {
      const tokenAddress = normalizeAddress(trade.token_address);
      const launch = launches.get(tokenAddress);

      const quoteSymbol =
        launch?.quote_symbol ||
        (normalizeAddress(trade.quote_asset) ===
        normalizeAddress(process.env.NEXT_PUBLIC_USDC_ADDRESS || "")
          ? "USDC"
          : "STRK");

      // Use indexed historical USD values only.
      // USDC is valued at face value as a disclosed stablecoin assumption.
      const storedUsd = numericOrNull(trade.volume_usd);
      const quoteAmount = numericOrNull(trade.quote_amount);

      const usdValue =
        storedUsd !== null
          ? storedUsd
          : quoteSymbol.toUpperCase() === "USDC" &&
              quoteAmount !== null
            ? quoteAmount
            : null;

      return {
        id: trade.id,
        token: tokenAddress,
        name: launch?.token_name || "Unknown token",
        symbol: launch?.token_symbol || "UNKNOWN",
        tokenDecimals: numericOrNull(launch?.token_decimals),
        quoteAsset: normalizeAddress(trade.quote_asset),
        quoteSymbol,
        side: trade.side,
        tokenAmount: numericOrNull(trade.token_amount),
        quoteAmount,
        usdValue,
        historicalQuoteUsdPrice: numericOrNull(
          trade.quote_usd_price,
        ),
        priceUsd: numericOrNull(trade.price_usd),
        timestamp: Math.floor(
          new Date(trade.event_timestamp).getTime() / 1000,
        ),
        transactionHash: trade.transaction_hash,
        eventIndex: Number(trade.event_index),
        blockNumber: numericOrNull(trade.block_number),
        trader: trade.trader_address,
        executor: trade.executor_address,
        currentPriceUsd:
          launch?.price_status === "available"
            ? numericOrNull(launch.current_price_usd)
            : null,
      };
    });

    const missingTraderAttribution = trades.filter(
      (trade) => !trade.trader_address,
    ).length;

    const missingHistoricalPrices = formattedTrades.filter(
      (trade) => trade.usdValue === null,
    ).length;

    return NextResponse.json(
      {
        wallet,
        trades: formattedTrades,
        coverage: {
          returnedTrades: trades.length,
          totalMatchingRows,
          pagesFetched,
          reachedEnd,
          responseLimitReached: !reachedEnd,
          missingTraderAttribution,
          missingHistoricalPrices,
          indexerLastScannedBlock: indexerState.lastScannedBlock,
          indexerError: indexerState.lastError,
          // We cannot prove lifetime completeness from this table alone.
          historyComplete: false,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    console.error("Kubofun wallet trade history failed:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not load wallet trade history.",
      },
      { status: 500 },
    );
  }
}
