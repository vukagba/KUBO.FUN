import { describe, expect, it } from "vitest";
import {
  KUBO_LAUNCH_CONFIG,
  KUBO_QUOTE_ASSETS,
  isKuboQuoteAssetEnabled,
  validateKuboFeeSplit,
} from "./launch-config";

describe("Kubo launch configuration", () => {
  it("fixes supply at exactly one billion tokens", () => {
    expect(KUBO_LAUNCH_CONFIG.tokenSupply).toBe(1_000_000_000n);
    expect(KUBO_LAUNCH_CONFIG.tokenDecimals).toBe(18);
  });

  it("uses the approved opening market cap and launch fee", () => {
    expect(KUBO_LAUNCH_CONFIG.targetOpeningMarketCapUsd).toBe(4_000);
    expect(KUBO_LAUNCH_CONFIG.launchFeeStrk).toBe(50n * 10n ** 18n);
  });

  it("charges buy fees in STRK and sell fees in the launched token", () => {
    expect(KUBO_LAUNCH_CONFIG.buyFeeCurrency).toBe("STRK");
    expect(KUBO_LAUNCH_CONFIG.sellFeeCurrency).toBe("TOKEN");
    expect(KUBO_LAUNCH_CONFIG.kuboPlatformFeeBps).toBe(100);
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolFeeTier).toBeNull();
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolFeesIncludedInKuboPlatformFee).toBe(false);
  });

  it("allocates the trading fee 50/30/20", () => {
    expect(KUBO_LAUNCH_CONFIG.feeSplitBps).toEqual({
      creator: 5_000,
      kubo: 3_000,
      ekuboPlatformShare: 2_000,
    });
    expect(validateKuboFeeSplit()).toBe(true);
  });

  it("has no opening-buy restriction, bonding curve, or graduation", () => {
    expect(KUBO_LAUNCH_CONFIG.openingBuyProtection).toBe(false);
    expect(KUBO_LAUNCH_CONFIG.openingBuyLimitBps).toBeNull();
    expect(KUBO_LAUNCH_CONFIG.bondingCurveEnabled).toBe(false);
    expect(KUBO_LAUNCH_CONFIG.graduationEnabled).toBe(false);
  });

  it("sets the creator first-buy and initial pool allocation limits", () => {
    expect(KUBO_LAUNCH_CONFIG.creatorFirstBuyMaxBps).toBe(500);
    expect(KUBO_LAUNCH_CONFIG.initialPoolAllocationBps).toBe(10_000);
    expect(KUBO_LAUNCH_CONFIG.minimumPoolAllocationBps).toBe(9_500);
  });

  it("registers STRK, native USDC, and the Starknet SOL representation", () => {
    expect(KUBO_QUOTE_ASSETS.map((asset) => asset.symbol)).toEqual([
      "STRK",
      "USDC",
      "SOL",
    ]);
  });

  it("keeps SOL unavailable until its on-chain metadata is verified", () => {
    expect(isKuboQuoteAssetEnabled("STRK")).toBe(true);
    expect(isKuboQuoteAssetEnabled("USDC")).toBe(true);
    expect(isKuboQuoteAssetEnabled("SOL")).toBe(false);
  });
});
