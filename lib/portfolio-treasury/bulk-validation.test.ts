import { describe, expect, it } from "vitest";
import { parseAmount, parseSlippageBps } from "./bulk-validation";

describe("bulk trade amount validation", () => {
  it("parses whole and fractional token amounts", () => {
    expect(parseAmount("1", 18)).toBe(1_000_000_000_000_000_000n);
    expect(parseAmount("0.5", 18)).toBe(500_000_000_000_000_000n);
    expect(parseAmount("12.34", 2)).toBe(1234n);
    expect(parseAmount("7", 0)).toBe(7n);
  });

  it("rejects malformed, over-precision and out-of-range amounts", () => {
    for (const value of ["", ".5", "-1", "1e3", "1,000", "1.001"]) {
      expect(() => parseAmount(value, 2)).toThrow();
    }
    expect(() => parseAmount("1", -1)).toThrow();
    expect(() => parseAmount("1", 37)).toThrow();
    expect(() => parseAmount("340282366920938463463374607431768211456", 0)).toThrow();
  });
});

describe("bulk trade slippage validation", () => {
  it("accepts supported percentages and converts them to basis points", () => {
    const cases: Array<[string, bigint]> = [
      ["0.5", 50n],
      ["1", 100n],
      ["1.25", 125n],
      ["49", 4900n],
      ["49.00", 4900n],
    ];
    for (const [value, expected] of cases) {
      expect(parseSlippageBps(value)).toBe(expected);
    }
  });

  it("rejects percentages outside the supported range or format", () => {
    for (const value of ["0.49", "49.01", "50", "", ".5", "-1", "1.234", "1e2"]) {
      expect(() => parseSlippageBps(value)).toThrow();
    }
  });
});
