import { describe, expect, it } from "vitest";
import {
  calculateUsd,
  minimumUsdScaled,
  meetsMinimum,
} from "./money.mjs";

describe("BuyBot USD calculations", () => {
  it("calculates USD using token decimals", () => {
    const result = calculateUsd(1250000n, 6, "2.50");
    expect(result.scaled).toBe(312500000n);
    expect(result.formatted).toBe("3.12500000");
  });

  it("supports prices written in scientific notation", () => {
    const result = calculateUsd(1000000n, 6, "2.5e-3");
    expect(result.formatted).toBe("0.00250000");
  });

  it("rounds to eight decimal places", () => {
    const result = calculateUsd(1n, 0, "0.000000005");
    expect(result.formatted).toBe("0.00000001");
  });

  it("handles very small amounts without floating-point loss", () => {
    const result = calculateUsd(1n, 18, "1");
    expect(result.scaled).toBe(0n);
    expect(result.formatted).toBe("0.00000000");
  });

  it("handles very large raw amounts with BigInt", () => {
    const result = calculateUsd(
      100000000000000000000000000000000000000n,
      18,
      "2500",
    );
    expect(result.formatted).toBe("250000000000000000000000.00000000");
  });

  it("converts fractional minimums without rounding them down", () => {
    expect(minimumUsdScaled("1.000000001")).toBe(100000001n);
  });

  it("accepts a buy exactly at the effective minimum", () => {
    const result = meetsMinimum(1000000000n, "10", "5");
    expect(result.accepted).toBe(true);
    expect(result.required).toBe(1000000000n);
  });

  it("rejects a buy below the higher group or token minimum", () => {
    const result = meetsMinimum(999999999n, "10", "5");
    expect(result.accepted).toBe(false);
    expect(result.required).toBe(1000000000n);
  });

  it("uses the token minimum when it is higher", () => {
    const result = meetsMinimum(1500000000n, "10", "15");
    expect(result.accepted).toBe(true);
    expect(result.required).toBe(1500000000n);
  });

  it("treats an unset minimum as zero", () => {
    expect(minimumUsdScaled(null)).toBe(0n);
    expect(minimumUsdScaled("")).toBe(0n);
  });

  it("rejects zero, negative, or invalid prices", () => {
    expect(() => calculateUsd(100n, 2, "0")).toThrow();
    expect(() => calculateUsd(100n, 2, "-1")).toThrow();
    expect(() => calculateUsd(100n, 2, "not-a-price")).toThrow();
  });

  it("rejects invalid token decimals and negative amounts", () => {
    expect(() => calculateUsd(100n, -1, "1")).toThrow();
    expect(() => calculateUsd(100n, 256, "1")).toThrow();
    expect(() => calculateUsd(-1n, 2, "1")).toThrow();
  });

  it("rejects negative minimums", () => {
    expect(() => minimumUsdScaled("-0.01")).toThrow();
  });
});
