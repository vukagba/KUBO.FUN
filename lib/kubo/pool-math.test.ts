import { describe, expect, it } from "vitest";
import {
  calculatePositionLiquidityUsd,
  sqrtRatioAtTick,
} from "./pool-math";

describe("Ekubo concentrated position math", () => {
  it("calculates token and quote value for a live KUBO position", () => {
    const liquidityUsd = calculatePositionLiquidityUsd({
      liquidityRaw: "7071066059228444773902915",
      sqrtRatioRaw: "2460223594560861346914090622994470817",
      lowerTick: -9903493,
      upperTick: 88722883,
      tokenDecimals: 18,
      quoteDecimals: 18,
      tokenUsdPrice: 0.000002565869108511499,
      quoteUsdPrice: 0.04875473619958459,
    });

    expect(liquidityUsd).not.toBeNull();
    expect(liquidityUsd!).toBeGreaterThan(2500);
    expect(liquidityUsd!).toBeLessThan(2600);
  });

  it("returns a positive, increasing sqrt ratio across adjacent ticks", () => {
    const lower = sqrtRatioAtTick(-9_903_493);
    const upper = sqrtRatioAtTick(-9_903_492);

    expect(lower).toBeGreaterThan(0n);
    expect(upper).toBeGreaterThan(lower);
  });

  it("handles a position below its active range with token-only value", () => {
    const value = calculatePositionLiquidityUsd({
      liquidityRaw: "1000000000000000000",
      sqrtRatioRaw: sqrtRatioAtTick(-10).toString(),
      lowerTick: 0,
      upperTick: 10,
      tokenDecimals: 18,
      quoteDecimals: 6,
      tokenUsdPrice: 1,
      quoteUsdPrice: 1,
    });

    expect(value).not.toBeNull();
    expect(value!).toBeGreaterThan(0);
  });

  it("handles a position above its active range with quote-only value", () => {
    const value = calculatePositionLiquidityUsd({
      liquidityRaw: "1000000000000000000",
      sqrtRatioRaw: sqrtRatioAtTick(10).toString(),
      lowerTick: -10,
      upperTick: 0,
      tokenDecimals: 18,
      quoteDecimals: 6,
      tokenUsdPrice: 1,
      quoteUsdPrice: 1,
    });

    expect(value).not.toBeNull();
    expect(value!).toBeGreaterThan(0);
  });

  it("returns null for invalid or empty position data", () => {
    expect(
      calculatePositionLiquidityUsd({
        liquidityRaw: "0",
        sqrtRatioRaw: "1",
        lowerTick: -10,
        upperTick: 10,
        tokenDecimals: 18,
        quoteDecimals: 18,
        tokenUsdPrice: 1,
        quoteUsdPrice: 1,
      }),
    ).toBeNull();
  });
});
