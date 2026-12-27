import { connection, NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getPriceAtTimestamp,
  getStrkUsdPriceHistory,
  getStrkUsdSpotPrice,
} from "@/lib/kubo/quote-usd";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

type LaunchRow = {
  token_address: string;
  token_decimals: number | string | null;
  token_symbol: string;
  quote_asset: string;
  quote_symbol: string;
  launch_fee_strk: string | number;
  current_price_usd: string | number | null;
  price_status: string | null;
  price_updated_at: string | null;
  indexed_at: string;
};

type CollectionRow = {
  id: number;
  token_address: string;
  token_symbol: string | null;
  token_fees_text: string;
  quote_fees_text: string;
  status: string;
  created_at: string;
  tx_hash: string | null;
};

function normalizeAddress(value: string) {
  try {
    return "0x" + BigInt(value).toString(16);
  } catch {
    return value.toLowerCase();
  }
}

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Postgres NUMERIC values can arrive from PostgREST as scientific-notation
 * strings (or numbers). BigInt rejects exponent notation, so expand it to an
 * integer string before conversion. Raw fee columns are integer base units.
 */
function rawBigInt(value: unknown): bigint {
  // Fee base units must arrive as exact decimal text. Never recover them from
  // a JavaScript number because values above 2^53 may already be rounded.
  if (typeof value !== "string") {
    throw new Error("Fee amount was not returned as exact text; refusing to report an inaccurate total.");
  }
  const input = value.trim();
  if (/^[+-]?\d+$/.test(input)) return BigInt(input);

  const match = input.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
  if (!match) throw new Error("Fee amount is not a valid numeric value.");

  const sign = match[1] === "-" ? "-" : "";
  const fraction = match[3] ?? "";
  const exponent = Number(match[4] ?? "0");
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
    throw new Error("Fee amount exponent is outside the supported range.");
  }

  const digits = `${match[2]}${fraction}`.replace(/^0+(?=\d)/, "");
  const scale = exponent - fraction.length;
  if (scale >= 0) return BigInt(`${sign}${digits}${"0".repeat(scale)}`);
  const cut = -scale;
  const integerDigits = digits.slice(0, Math.max(0, digits.length - cut)) || "0";
  const remainder = digits.slice(Math.max(0, digits.length - cut));
  if (/[1-9]/.test(remainder)) {
    throw new Error("Raw fee amount contains fractional base units.");
  }
  return BigInt(`${sign}${integerDigits}`);
}

function inPeriod(value: string, period: string, now: number) {
  if (period === "all") return true;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;
  const days = period === "24h" ? 1 : period === "7d" ? 7 : 30;
  return timestamp >= now - days * 86_400_000 && timestamp <= now;
}

export async function GET(request: NextRequest) {
  await connection();

  const period = request.nextUrl.searchParams.get("period") ?? "24h";
  if (!["24h", "7d", "30d", "all"].includes(period)) {
    return NextResponse.json(
      { success: false, error: "Invalid period." },
      { status: 400 },
    );
  }

  try {
    const supabase = createSupabaseAdminClient();
    const [{ data: launchRows, error: launchError }, { data: collectionRows, error: collectionError }] =
      await Promise.all([
        supabase
          .from("kubo_factory_launches")
          .select("token_address,token_decimals,token_symbol,quote_asset,quote_symbol,launch_fee_strk,current_price_usd,price_status,price_updated_at,indexed_at")
          .order("block_number", { ascending: true })
          .limit(10000),
        supabase
          .from("kubo_fee_collection_history")
          .select("id,position_id,token_address,token_symbol,token_fees_text:token_fees::text,quote_fees_text:quote_fees::text,status,created_at,tx_hash")
          .eq("status", "confirmed")
          .order("created_at", { ascending: false })
          .limit(10000),
      ]);

    if (launchError || collectionError) {
      throw new Error("Fee history could not be loaded.");
    }

    const now = Date.now();
    const launches = (launchRows ?? []) as LaunchRow[];
    const collections = ((collectionRows ?? []) as CollectionRow[]).filter((row) =>
      inPeriod(row.created_at, period, now),
    );
    const periodLaunches = launches.filter((row) =>
      inPeriod(row.indexed_at, period, now),
    );
    const strkAddress = normalizeAddress(KUBO_CHAIN_CONFIG.mainnet.strk);
    const usdcAddress = normalizeAddress(KUBO_CHAIN_CONFIG.mainnet.usdc);

    // Price every indexed launch so the table retains historical USD values
    // when headline totals are filtered to a shorter reporting period.
    const priceTimes = [
      ...launches.map((row) => Date.parse(row.indexed_at)),
      ...collections.map((row) => Date.parse(row.created_at)),
    ].filter((value) => Number.isFinite(value) && value > 0);
    const strkPrices = priceTimes.length
      ? await getStrkUsdPriceHistory(Math.min(...priceTimes), Math.max(...priceTimes))
      : [];
    const recentStrkPriceNeeded = [
      ...launches.map((row) => Date.parse(row.indexed_at)),
      ...collections
        .filter((row) => {
          const launch = launches.find(
            (item) => normalizeAddress(item.token_address) === normalizeAddress(row.token_address),
          );
          return launch && normalizeAddress(launch.quote_asset) === strkAddress;
        })
        .map((row) => Date.parse(row.created_at)),
    ].some((timestamp) =>
      Number.isFinite(timestamp) &&
      timestamp >= now - 15 * 60 * 1000 &&
      getPriceAtTimestamp(strkPrices, timestamp) === null,
    );
    const recentStrkSpotPrice = recentStrkPriceNeeded
      ? await getStrkUsdSpotPrice()
      : null;

    let launchFeeStrk = 0;
    let launchFeeUsd = 0;
    let launchFeeCoverage = 0;
    const launchFeesByToken: Record<string, number | null> = {};

    const periodLaunchAddresses = new Set(
      periodLaunches.map((row) => normalizeAddress(row.token_address)),
    );

    for (const launch of launches) {
      const feeStrk = numeric(launch.launch_fee_strk) ?? 0;
      const timestamp = Date.parse(launch.indexed_at);
      const historicalPrice = getPriceAtTimestamp(strkPrices, timestamp);
      const price = historicalPrice ?? (
        timestamp >= now - 15 * 60 * 1000
          ? recentStrkSpotPrice?.price ?? null
          : null
      );
      const usd = price == null ? null : feeStrk * price;
      launchFeesByToken[launch.token_address.toLowerCase()] = usd;

      // Only selected-period launches contribute to headline totals.
      if (periodLaunchAddresses.has(normalizeAddress(launch.token_address))) {
        launchFeeStrk += feeStrk;
        if (usd != null && Number.isFinite(usd)) {
          launchFeeUsd += usd;
          launchFeeCoverage++;
        }
      }
    }

    const launchFeeUsdComplete =
      periodLaunches.length === 0 || launchFeeCoverage === periodLaunches.length;

    const launchByToken = new Map(
      launches.map((launch) => [normalizeAddress(launch.token_address), launch]),
    );

    let collectedTokenFeesUsd = 0;
    let collectedQuoteFeesUsd = 0;
    let collectedFeesUsd = 0;
    let collectionCoverage = 0;
    let missingCollectionPrices = 0;

    for (const row of collections) {
      const tokenAddress = normalizeAddress(row.token_address);
      const launch = launchByToken.get(tokenAddress);
      if (!launch) {
        missingCollectionPrices++;
        continue;
      }

      const quoteAddress = normalizeAddress(launch.quote_asset);
      const tokenIsToken0 = BigInt(tokenAddress) < BigInt(quoteAddress);
      const tokenRaw = rawBigInt(tokenIsToken0 ? row.token_fees_text : row.quote_fees_text);
      const quoteRaw = rawBigInt(tokenIsToken0 ? row.quote_fees_text : row.token_fees_text);
      const tokenDecimals = Number(launch.token_decimals);
      if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
        // Never silently assume 18 decimals: that would materially misstate
        // token-denominated fees for tokens using another decimal scale.
        missingCollectionPrices++;
        continue;
      }
      const tokenAmount = Number(tokenRaw) / (10 ** tokenDecimals);
      const quoteDecimals = quoteAddress === usdcAddress ? 6 : 18;
      const quoteAmount = Number(quoteRaw) / (10 ** quoteDecimals);
      const tokenPriceUpdatedAt = launch.price_updated_at
        ? Date.parse(launch.price_updated_at)
        : NaN;
      const tokenPrice = launch.price_status === "available" &&
        Number.isFinite(tokenPriceUpdatedAt) &&
        tokenPriceUpdatedAt <= now + 60_000 &&
        now - tokenPriceUpdatedAt <= 15 * 60 * 1000
          ? numeric(launch.current_price_usd)
          : null;
      const quoteTimestamp = Date.parse(row.created_at);
      const historicalQuotePrice = quoteAddress === strkAddress
        ? getPriceAtTimestamp(strkPrices, quoteTimestamp)
        : null;
      const quotePrice = quoteAddress === usdcAddress
        ? 1
        : quoteAddress === strkAddress
          ? historicalQuotePrice ?? (
              quoteTimestamp >= now - 15 * 60 * 1000
                ? recentStrkSpotPrice?.price ?? null
                : null
            )
          : null;

      const tokenUsd = tokenAmount === 0 ? 0 : tokenPrice == null ? null : tokenAmount * tokenPrice;
      const quoteUsd = quoteAmount === 0 ? 0 : quotePrice == null ? null : quoteAmount * quotePrice;

      if (tokenUsd == null || quoteUsd == null) {
        missingCollectionPrices++;
        continue;
      }

      collectedTokenFeesUsd += tokenUsd;
      collectedQuoteFeesUsd += quoteUsd;
      collectedFeesUsd += tokenUsd + quoteUsd;
      collectionCoverage++;
    }

    const collectionsComplete =
      collections.length === 0 || collectionCoverage === collections.length;

    return NextResponse.json({
      success: true,
      period,
      launchFees: {
        totalStrk: launchFeeStrk,
        totalUsd: launchFeeUsdComplete ? launchFeeUsd : null,
        coverage: launchFeeCoverage,
        count: periodLaunches.length,
        byToken: launchFeesByToken,
        valuationSource: "STRK/USD historical market price at launch indexing time",
      },
      collectedPoolFees: {
        totalUsd: collectionsComplete ? collectedFeesUsd : null,
        tokenFeesUsd: collectedTokenFeesUsd,
        quoteFeesUsd: collectedQuoteFeesUsd,
        count: collections.length,
        coverage: collectionCoverage,
        missingPriceRecords: missingCollectionPrices,
        valuationSource: "Estimated: latest indexed token USD price for token-denominated fees; historical quote-asset USD price at collection time",
        tokenFeeValuation: "estimate",
      },
      updatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Kubofun fee metrics failed:", error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : "Fee metrics could not be loaded.",
    }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
