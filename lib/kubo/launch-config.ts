import { KUBO_CHAIN_CONFIG } from "./network-config";

export const EKUBO_FEE_DENOMINATOR = 1n << 128n;

// Ekubo encodes PoolKey.fee as a 0.128 fixed-point value.
export const KUBO_POOL_FEE_1_PERCENT = EKUBO_FEE_DENOMINATOR / 100n;

export const KUBO_LAUNCH_CONFIG = {
  tokenSupply: 1_000_000_000n,
  tokenDecimals: 18,
  targetOpeningMarketCapStrk: 50_000,
  initialTokenPriceStrk: 0.00005,
  // Fixed reference snapshot on 19 Dec 2026: 1 STRK = $0.046.
  strkUsdReferencePrice: 0.046,
  targetOpeningMarketCapUsdAtReference: 2_300,
  initialTokenPriceUsdAtReference: 0.0000023,
  targetOpeningMarketCapUsdc: 2_300,
  initialTokenPriceUsdc: 0.0000023,
  launchFeeStrk: 50n * 10n ** 18n,
  // The opening valuation is virtual; no quote capital is deposited.
  initialQuoteCapitalQuoteUnits: 0,
  treasuryLiquidityFunding: false,
  creatorLiquidityFunding: false,
  initialLiquidityMode: "ONE_SIDED_CONCENTRATED",
  ekuboTickSpacing: 1,
  ekuboPoolExtension: "KUBO_TWAP_EXTENSION",
  buybackTwapWindowSeconds: 1_800,
  buybackMinOutputBps: 9_500,
  twapObservationCapacity: 8_192,
  initialPositionUpperTick: 88_722_883,
  launchTokenMustBeToken0: true,
  usdcUsdPricing: "PEG_1_USD",
  // Oracle may power optional USD display/analytics, never launch eligibility or opening ticks.
  strkUsdPricing: "OPTIONAL_ORACLE_DISPLAY_ONLY",
  // One 1% Ekubo pool fee, shared by all trades through this pool.
  ekuboPoolSwapFeeBps: 100,
  ekuboPoolFeeFixedPoint: KUBO_POOL_FEE_1_PERCENT,
  feeSplitBps: {
    creator: 4_000,
    kubo: 4_000,
    ekuboProtocol: 2_000,
  },
  // Canonical Starknet Positions removes the protocol share on fee collection.
  // The remaining net amount is split equally by Kubo custody.
  buyFeeCurrency: "QUOTE_ASSET",
  sellFeeCurrency: "TOKEN",
  creatorFirstBuyEnabled: false,
  initialPoolAllocationBps: 10_000,
  minimumPoolAllocationBps: 9_500,
  openingBuyProtection: false,
  openingBuyLimitBps: null,
  bondingCurveEnabled: false,
  graduationEnabled: false,
} as const;

export const KUBO_QUOTE_ASSETS = [
  {
    symbol: "STRK",
    address: KUBO_CHAIN_CONFIG.mainnet.strk,
    decimals: 18,
    status: "enabled",
  },
  {
    symbol: "USDC",
    address: KUBO_CHAIN_CONFIG.mainnet.usdc,
    decimals: 6,
    status: "enabled",
  },
  {
    symbol: "SOL",
    address: "0x0752c64c8430f1a81a8f87e6252a8853cb9428352d585d90b4151cfe3702dcfe",
    decimals: null,
    status: "pending-onchain-verification",
  },
] as const;

export type KuboQuoteAsset = (typeof KUBO_QUOTE_ASSETS)[number];

export function isKuboQuoteAssetEnabled(symbol: string): boolean {
  const asset = KUBO_QUOTE_ASSETS.find(
    (candidate) => candidate.symbol === symbol.toUpperCase(),
  );

  return asset?.status === "enabled";
}

export function validateKuboFeeSplit(): boolean {
  const { creator, kubo, ekuboProtocol } = KUBO_LAUNCH_CONFIG.feeSplitBps;
  return creator + kubo + ekuboProtocol === 10_000;
}
