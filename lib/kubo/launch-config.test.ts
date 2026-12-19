import { KUBO_CHAIN_CONFIG } from "./network-config";
import { describe, expect, it } from "vitest";
import {
  KUBO_LAUNCH_CONFIG,
  KUBO_POOL_FEE_1_PERCENT,
  KUBO_QUOTE_ASSETS,
  isKuboQuoteAssetEnabled,
  validateKuboFeeSplit,
} from "./launch-config";
import { splitCreatorFeePot, splitNetPositionFees } from "./fee-accounting";

describe("Kubo launch configuration", () => {
  it("fixes supply at exactly one billion tokens", () => {
    expect(KUBO_LAUNCH_CONFIG.tokenSupply).toBe(1_000_000_000n);
    expect(KUBO_LAUNCH_CONFIG.tokenDecimals).toBe(18);
  });

  it("uses the approved opening market cap and launch fee", () => {
    expect(KUBO_LAUNCH_CONFIG.targetOpeningMarketCapUsd).toBe(4_000);
    expect(KUBO_LAUNCH_CONFIG.initialTokenPriceUsd).toBe(0.000004);
    expect(KUBO_LAUNCH_CONFIG.launchFeeStrk).toBe(50n * 10n ** 18n);
    expect(KUBO_LAUNCH_CONFIG.initialQuoteCapitalUsdCents).toBe(0);
    expect(KUBO_LAUNCH_CONFIG.treasuryLiquidityFunding).toBe(false);
    expect(KUBO_LAUNCH_CONFIG.creatorLiquidityFunding).toBe(false);
    expect(KUBO_LAUNCH_CONFIG.initialLiquidityMode).toBe("ONE_SIDED_CONCENTRATED");
    expect(KUBO_LAUNCH_CONFIG.ekuboTickSpacing).toBe(1);
    expect(KUBO_LAUNCH_CONFIG.initialPositionUpperTick).toBe(88_722_883);
    expect(KUBO_LAUNCH_CONFIG.launchTokenMustBeToken0).toBe(true);
    expect(KUBO_LAUNCH_CONFIG.usdcUsdPricing).toBe("PEG_1_USD");
    expect(KUBO_LAUNCH_CONFIG.strkUsdPricing).toBe("PRAGMA_MEDIAN_E8_FRESH_120S_2_SOURCES");
  });

  it("encodes exactly one percent using Ekubo's 0.128 pool-fee format", () => {
    expect(KUBO_POOL_FEE_1_PERCENT).toBe(3_402_823_669_209_384_634_633_746_074_317_682_114n);
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolSwapFeeBps).toBe(100);
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolFeeFixedPoint).toBe(KUBO_POOL_FEE_1_PERCENT);
  });

  it("allocates the gross pool fee 40/40/20 without a second Kubo surcharge", () => {
    expect(KUBO_LAUNCH_CONFIG.feeSplitBps).toEqual({
      creator: 4_000,
      kubo: 4_000,
      ekuboProtocol: 2_000,
    });
    expect(validateKuboFeeSplit()).toBe(true);
    expect("kuboPlatformFeeBps" in KUBO_LAUNCH_CONFIG).toBe(false);
  });

  it("splits the net LP fees equally after Ekubo's protocol deduction", () => {
    expect(splitNetPositionFees(8_000n)).toEqual({
      creator: 4_000n,
      kubo: 4_000n,
    });
    expect(splitNetPositionFees(9n)).toEqual({
      creator: 4n,
      kubo: 5n,
    });
  });

  it("splits the creator's net-fee pot according to the selected wallet, holder and burn shares", () => {
    expect(
      splitCreatorFeePot(4_000n, {
        creatorWalletBps: 5_000,
        holderRewardsBps: 3_000,
        burnBps: 2_000,
      }),
    ).toEqual({
      creatorWallet: 2_000n,
      holderRewards: 1_200n,
      burn: 800n,
    });
  });

  it("keeps creator allocation rounding dust with the creator wallet", () => {
    expect(
      splitCreatorFeePot(7n, {
        creatorWalletBps: 3_333,
        holderRewardsBps: 3_333,
        burnBps: 3_334,
      }),
    ).toEqual({
      creatorWallet: 3n,
      holderRewards: 2n,
      burn: 2n,
    });
  });

  it("rejects creator fee allocations that do not total 100 percent", () => {
    expect(() =>
      splitCreatorFeePot(100n, {
        creatorWalletBps: 5_000,
        holderRewardsBps: 2_000,
        burnBps: 2_000,
      }),
    ).toThrow("totalling 10,000");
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

  it("uses verified native quote-token and Ekubo addresses per network", () => {
    expect(KUBO_CHAIN_CONFIG.mainnet.usdc).toBe("0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb");
    expect(KUBO_CHAIN_CONFIG.sepolia.usdc).toBe("0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343");
    expect(KUBO_CHAIN_CONFIG.mainnet.ekuboCore).toBe("0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b");
    expect(KUBO_CHAIN_CONFIG.sepolia.ekuboCore).toBe("0x0444a09d96389aa7148f1aada508e30b71299ffe650d9c97fdaae38cb9a23384");
  });

  it("keeps SOL unavailable until its on-chain metadata is verified", () => {
    expect(isKuboQuoteAssetEnabled("STRK")).toBe(true);
    expect(isKuboQuoteAssetEnabled("USDC")).toBe(true);
    expect(isKuboQuoteAssetEnabled("SOL")).toBe(false);
  });
});
