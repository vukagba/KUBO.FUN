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
    expect(KUBO_LAUNCH_CONFIG.targetOpeningMarketCapStrk).toBe(50_000);
    expect(KUBO_LAUNCH_CONFIG.initialTokenPriceStrk).toBe(0.00005);
    expect(KUBO_LAUNCH_CONFIG.strkUsdReferencePrice).toBe(0.046);
    expect(KUBO_LAUNCH_CONFIG.targetOpeningMarketCapUsdAtReference).toBe(2_300);
    expect(KUBO_LAUNCH_CONFIG.initialTokenPriceUsdAtReference).toBe(0.0000023);
    expect(KUBO_LAUNCH_CONFIG.targetOpeningMarketCapUsdc).toBe(2_300);
    expect(KUBO_LAUNCH_CONFIG.initialTokenPriceUsdc).toBe(0.0000023);
    expect(KUBO_LAUNCH_CONFIG.launchFeeStrk).toBe(50n * 10n ** 18n);
    expect(KUBO_LAUNCH_CONFIG.initialQuoteCapitalQuoteUnits).toBe(0);
    expect(KUBO_LAUNCH_CONFIG.treasuryLiquidityFunding).toBe(false);
    expect(KUBO_LAUNCH_CONFIG.creatorLiquidityFunding).toBe(false);
    expect(KUBO_LAUNCH_CONFIG.initialLiquidityMode).toBe("ONE_SIDED_CONCENTRATED");
    expect(KUBO_LAUNCH_CONFIG.ekuboTickSpacing).toBe(1);
    expect(KUBO_LAUNCH_CONFIG.initialPositionUpperTick).toBe(88_722_883);
    expect(KUBO_LAUNCH_CONFIG.launchTokenMustBeToken0).toBe(true);
    expect(KUBO_LAUNCH_CONFIG.usdcUsdPricing).toBe("PEG_1_USD");
    expect(KUBO_LAUNCH_CONFIG.strkUsdPricing).toBe("OPTIONAL_ORACLE_DISPLAY_ONLY");
  });

  it("encodes exactly one percent using Ekubo's 0.128 pool-fee format", () => {
    expect(KUBO_POOL_FEE_1_PERCENT).toBe(3_402_823_669_209_384_634_633_746_074_317_682_114n);
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolSwapFeeBps).toBe(100);
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolFeeFixedPoint).toBe(KUBO_POOL_FEE_1_PERCENT);
  });

  it("uses a 30-minute Kubo TWAP and a 5% minimum-output guard for buybacks", () => {
    expect(KUBO_LAUNCH_CONFIG.ekuboPoolExtension).toBe("KUBO_TWAP_EXTENSION");
    expect(KUBO_LAUNCH_CONFIG.buybackTwapWindowSeconds).toBe(1_800);
    expect(KUBO_LAUNCH_CONFIG.buybackMinOutputBps).toBe(9_500);
    expect(KUBO_LAUNCH_CONFIG.twapObservationCapacity).toBe(8_192);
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

  it("keeps creator first-buy unavailable and enforces the initial pool allocation limits", () => {
    expect(KUBO_LAUNCH_CONFIG.creatorFirstBuyEnabled).toBe(false);
    expect("creatorFirstBuyMaxBps" in KUBO_LAUNCH_CONFIG).toBe(false);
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

  it("uses only verified Starknet Mainnet quote-token and Ekubo addresses", () => {
    expect(Object.keys(KUBO_CHAIN_CONFIG)).toEqual(["mainnet"]);
    expect(KUBO_CHAIN_CONFIG.mainnet.rpcUrl).toBe(process.env.NEXT_PUBLIC_STARKNET_RPC_URL || "https://api.zan.top/public/starknet-mainnet/rpc/v0_10");
    expect(KUBO_CHAIN_CONFIG.mainnet.usdc).toBe("0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb");
    expect(KUBO_CHAIN_CONFIG.mainnet.ekuboCore).toBe("0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b");
    expect(KUBO_CHAIN_CONFIG.mainnet.ekuboPositions).toBe("0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067");
    expect(KUBO_CHAIN_CONFIG.mainnet.pragmaOracle).toBe("0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b");
  });

  it("keeps both STRK and native USDC launches independent of oracle availability", () => {
    expect(isKuboQuoteAssetEnabled("STRK")).toBe(true);
    expect(isKuboQuoteAssetEnabled("USDC")).toBe(true);
    expect(isKuboQuoteAssetEnabled("SOL")).toBe(false);
  });
});
