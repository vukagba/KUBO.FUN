export const KUBO_TREASURY_LAUNCH_BUDGET_USD_CENTS = 400_000;
export const KUBO_ORACLE_PRICE_SCALE = 100_000_000n;
export const KUBO_ORACLE_MAX_AGE_SECONDS = 120;
export const KUBO_ORACLE_MAX_FUTURE_SKEW_SECONDS = 15;

export type TreasuryOraclePrice = {
  /** USD price per whole quote token, scaled by 1e8. */
  priceUsdE8: bigint;
  /** Unix timestamp in seconds from the trusted price source. */
  publishedAt: number;
};

export type TreasuryBudgetInput = {
  quoteDecimals: number;
  oracle: TreasuryOraclePrice;
  nowSeconds: number;
  /** Optional lower per-launch limit, in USD cents. Cannot exceed Kubo's hard cap. */
  requestedBudgetUsdCents?: number;
};

export type TreasuryBudget = {
  quoteAmountBaseUnits: bigint;
  budgetUsdCents: number;
  quoteDecimals: number;
  oraclePriceUsdE8: bigint;
  oraclePublishedAt: number;
};

export function calculateKuboTreasuryQuoteBudget(
  input: TreasuryBudgetInput,
): TreasuryBudget {
  const {
    quoteDecimals,
    oracle,
    nowSeconds,
    requestedBudgetUsdCents = KUBO_TREASURY_LAUNCH_BUDGET_USD_CENTS,
  } = input;

  if (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > 18) {
    throw new Error("Unsupported quote-token decimals.");
  }
  if (oracle.priceUsdE8 <= 0n) {
    throw new Error("Quote-asset oracle price must be positive.");
  }
  if (!Number.isSafeInteger(oracle.publishedAt) || !Number.isSafeInteger(nowSeconds)) {
    throw new Error("Oracle timestamps must be safe Unix seconds.");
  }
  if (oracle.publishedAt > nowSeconds + KUBO_ORACLE_MAX_FUTURE_SKEW_SECONDS) {
    throw new Error("Quote-asset oracle timestamp is in the future.");
  }
  if (nowSeconds - oracle.publishedAt > KUBO_ORACLE_MAX_AGE_SECONDS) {
    throw new Error("Quote-asset oracle price is stale.");
  }
  if (
    !Number.isSafeInteger(requestedBudgetUsdCents) ||
    requestedBudgetUsdCents <= 0 ||
    requestedBudgetUsdCents > KUBO_TREASURY_LAUNCH_BUDGET_USD_CENTS
  ) {
    throw new Error("Requested treasury budget exceeds Kubo's per-launch cap.");
  }

  // Round up so the pool can reach the approved USD budget without exceeding
  // it by more than one smallest quote-token unit.
  const numerator =
    BigInt(requestedBudgetUsdCents) *
    10n ** BigInt(quoteDecimals) *
    KUBO_ORACLE_PRICE_SCALE;
  const denominator = 100n * oracle.priceUsdE8;
  const quoteAmountBaseUnits =
    (numerator + denominator - 1n) / denominator;

  return {
    quoteAmountBaseUnits,
    budgetUsdCents: requestedBudgetUsdCents,
    quoteDecimals,
    oraclePriceUsdE8: oracle.priceUsdE8,
    oraclePublishedAt: oracle.publishedAt,
  };
}
