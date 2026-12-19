import { describe, expect, it } from "vitest";
import {
  calculateKuboTreasuryQuoteBudget,
  KUBO_TREASURY_LAUNCH_BUDGET_USD_CENTS,
  KUBO_ORACLE_MAX_AGE_SECONDS,
  KUBO_ORACLE_PRICE_SCALE,
} from "./treasury-budget";

describe("Kubo treasury quote budget", () => {
  const nowSeconds = 1_800_000_000;

  it("caps one launch at USD 4,000 and converts STRK using a fresh oracle price", () => {
    const budget = calculateKuboTreasuryQuoteBudget({
      quoteDecimals: 18,
      oracle: {
        priceUsdE8: 10_000_000n, // $0.10 per STRK
        publishedAt: nowSeconds,
      },
      nowSeconds,
    });

    expect(budget.budgetUsdCents).toBe(400_000);
    expect(budget.quoteAmountBaseUnits).toBe(40_000n * 10n ** 18n);
  });

  it("converts native USDC using its own decimals and price", () => {
    const budget = calculateKuboTreasuryQuoteBudget({
      quoteDecimals: 6,
      oracle: {
        priceUsdE8: KUBO_ORACLE_PRICE_SCALE,
        publishedAt: nowSeconds,
      },
      nowSeconds,
    });

    expect(budget.quoteAmountBaseUnits).toBe(4_000n * 10n ** 6n);
  });

  it("supports a lower per-launch treasury limit", () => {
    const budget = calculateKuboTreasuryQuoteBudget({
      quoteDecimals: 18,
      oracle: {
        priceUsdE8: 20_000_000n,
        publishedAt: nowSeconds,
      },
      nowSeconds,
      requestedBudgetUsdCents: 125_000,
    });

    expect(budget.budgetUsdCents).toBe(125_000);
    expect(budget.quoteAmountBaseUnits).toBe(6_250n * 10n ** 18n);
  });

  it("rejects budgets above USD 4,000", () => {
    expect(() =>
      calculateKuboTreasuryQuoteBudget({
        quoteDecimals: 6,
        oracle: { priceUsdE8: KUBO_ORACLE_PRICE_SCALE, publishedAt: nowSeconds },
        nowSeconds,
        requestedBudgetUsdCents: KUBO_TREASURY_LAUNCH_BUDGET_USD_CENTS + 1,
      }),
    ).toThrow(/per-launch cap/);
  });

  it("rejects stale and future-dated oracle prices", () => {
    expect(() =>
      calculateKuboTreasuryQuoteBudget({
        quoteDecimals: 18,
        oracle: {
          priceUsdE8: 10_000_000n,
          publishedAt: nowSeconds - KUBO_ORACLE_MAX_AGE_SECONDS - 1,
        },
        nowSeconds,
      }),
    ).toThrow(/stale/);

    expect(() =>
      calculateKuboTreasuryQuoteBudget({
        quoteDecimals: 18,
        oracle: {
          priceUsdE8: 10_000_000n,
          publishedAt: nowSeconds + 16,
        },
        nowSeconds,
      }),
    ).toThrow(/future/);
  });

  it("rejects unsupported decimals and non-positive prices", () => {
    expect(() =>
      calculateKuboTreasuryQuoteBudget({
        quoteDecimals: 19,
        oracle: { priceUsdE8: KUBO_ORACLE_PRICE_SCALE, publishedAt: nowSeconds },
        nowSeconds,
      }),
    ).toThrow(/decimals/);

    expect(() =>
      calculateKuboTreasuryQuoteBudget({
        quoteDecimals: 6,
        oracle: { priceUsdE8: 0n, publishedAt: nowSeconds },
        nowSeconds,
      }),
    ).toThrow(/positive/);
  });

  it("rounds down so quote-token precision cannot exceed the USD cap", () => {
    const budget = calculateKuboTreasuryQuoteBudget({
      quoteDecimals: 6,
      oracle: {
        priceUsdE8: 3n * KUBO_ORACLE_PRICE_SCALE,
        publishedAt: nowSeconds,
      },
      nowSeconds,
      requestedBudgetUsdCents: 1,
    });

    expect(budget.quoteAmountBaseUnits).toBe(3_333n);
  });
});
