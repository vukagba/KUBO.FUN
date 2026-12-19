export type NetPositionFeeSplit = {
  creator: bigint;
  kubo: bigint;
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
