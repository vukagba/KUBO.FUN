export type NetPositionFeeSplit = {
  creator: bigint;
  kubo: bigint;
};

export type CreatorFeeAllocation = {
  creatorWalletBps: number;
  holderRewardsBps: number;
  burnBps: number;
};

export type CreatorFeeAllocationAmounts = {
  creatorWallet: bigint;
  holderRewards: bigint;
  burn: bigint;
};

/**
 * Split the amount returned by canonical Starknet Positions.
 * Ekubo's 20% protocol share has already been deducted by Positions.
 * The remainder is divided 50/50; indivisible base-unit dust goes to Kubo.
 */
export function splitNetPositionFees(netFees: bigint): NetPositionFeeSplit {
  if (netFees < 0n) {
    throw new Error("Net position fees cannot be negative.");
  }

  const creator = netFees / 2n;
  return {
    creator,
    kubo: netFees - creator,
  };
}

/**
 * Split the creator's 50% net-fee pot across the creator wallet, holder
 * rewards and buyback/burn. Integer rounding dust stays with the creator.
 */
export function splitCreatorFeePot(
  creatorPot: bigint,
  allocation: CreatorFeeAllocation,
): CreatorFeeAllocationAmounts {
  if (creatorPot < 0n) {
    throw new Error("Creator fee pot cannot be negative.");
  }

  const values = [
    allocation.creatorWalletBps,
    allocation.holderRewardsBps,
    allocation.burnBps,
  ];
  if (
    values.some((value) => !Number.isInteger(value) || value < 0 || value > 10_000) ||
    values.reduce((sum, value) => sum + value, 0) !== 10_000
  ) {
    throw new Error("Creator fee allocations must be whole basis points totalling 10,000.");
  }

  const holderRewards = (creatorPot * BigInt(allocation.holderRewardsBps)) / 10_000n;
  const burn = (creatorPot * BigInt(allocation.burnBps)) / 10_000n;
  const creatorWallet = creatorPot - holderRewards - burn;

  return { creatorWallet, holderRewards, burn };
}
