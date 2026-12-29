export const EKUBO_FEE_SPLIT_BPS = {
  creator: 4_000,
  kuboTreasury: 4_000,
  ekuboProtocol: 2_000,
} as const;

export const EKUBO_FEE_SPLIT_TOTAL_BPS =
  EKUBO_FEE_SPLIT_BPS.creator +
  EKUBO_FEE_SPLIT_BPS.kuboTreasury +
  EKUBO_FEE_SPLIT_BPS.ekuboProtocol;

export function calculateKuboTreasuryShare(totalCollected: number): number {
  if (!Number.isFinite(totalCollected) || totalCollected < 0) {
    throw new RangeError("Collected fees must be a finite, non-negative amount.");
  }
  return totalCollected * EKUBO_FEE_SPLIT_BPS.kuboTreasury / 10_000;
}
