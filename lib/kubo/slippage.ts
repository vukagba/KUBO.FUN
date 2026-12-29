export const MAX_SLIPPAGE_BPS = 500n;
export const HIGH_SLIPPAGE_CONFIRMATION_BPS = 200n;

export function parseSlippageBps(value: string): bigint {
  const normalized = value.trim();
  if (!/^(?:\d{1,2})(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error("Slippage must be between 0.01% and 5%.");
  }
  const [whole, fraction = ""] = normalized.split(".");
  const basisPoints = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (basisPoints < 1n || basisPoints > MAX_SLIPPAGE_BPS) {
    throw new Error("Slippage must be between 0.01% and 5%.");
  }
  return basisPoints;
}