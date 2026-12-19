export const KUBO_LAUNCH_CONFIG = {
  tokenSupply: 1_000_000_000n,
  tokenDecimals: 18,
  targetOpeningMarketCapUsd: 4_000,
  launchFeeStrk: 50n * 10n ** 18n,
  kuboPlatformFeeBps: 100,
  ekuboPoolFeeTier: null,
  ekuboPoolFeesIncludedInKuboPlatformFee: false,
  buyFeeCurrency: "STRK",
  sellFeeCurrency: "TOKEN",
  feeSplitBps: {
    creator: 5_000,
    kubo: 3_000,
    ekuboPlatformShare: 2_000,
  },
  creatorFirstBuyMaxBps: 500,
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
    address: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    decimals: 18,
    status: "enabled",
  },
  {
    symbol: "USDC",
    address: "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb",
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
  const { creator, kubo, ekuboPlatformShare } = KUBO_LAUNCH_CONFIG.feeSplitBps;
  return creator + kubo + ekuboPlatformShare === 10_000;
}
