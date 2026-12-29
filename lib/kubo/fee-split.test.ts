import { describe, expect, it } from "vitest";
import {
  calculateKuboTreasuryShare,
  EKUBO_FEE_SPLIT_BPS,
  EKUBO_FEE_SPLIT_TOTAL_BPS,
} from "./fee-split";

describe("KuboFun fee allocation", () => {
  it("allocates the complete pool fee as 40/40/20", () => {
    expect(EKUBO_FEE_SPLIT_BPS.creator).toBe(4_000);
    expect(EKUBO_FEE_SPLIT_BPS.kuboTreasury).toBe(4_000);
    expect(EKUBO_FEE_SPLIT_BPS.ekuboProtocol).toBe(2_000);
    expect(EKUBO_FEE_SPLIT_TOTAL_BPS).toBe(10_000);
  });

  it("calculates Kubo's 40 percent treasury share", () => {
    expect(calculateKuboTreasuryShare(100)).toBe(40);
    expect(calculateKuboTreasuryShare(0)).toBe(0);
  });

  it("rejects invalid collected fee amounts", () => {
    expect(() => calculateKuboTreasuryShare(-1)).toThrow();
    expect(() => calculateKuboTreasuryShare(Number.NaN)).toThrow();
    expect(() => calculateKuboTreasuryShare(Number.POSITIVE_INFINITY)).toThrow();
  });
});
