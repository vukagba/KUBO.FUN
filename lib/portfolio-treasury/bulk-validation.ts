const MAX_U128 = (1n << 128n) - 1n;

export function parseAmount(value: string, decimals: number): bigint {
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("Token decimals must be between 0 and 36.");
  }
  const trimmed = value.trim();
  if (!/^\d+(\.\d*)?$/.test(trimmed)) {
    throw new Error("Enter a valid amount.");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) {
    throw new Error("Too many decimal places for this token.");
  }
  const amount = BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (amount > MAX_U128) throw new Error("Amount exceeds the supported token limit.");
  return amount;
}

export function parseSlippageBps(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(trimmed)) {
    throw new Error("Enter slippage between 0.5% and 49%.");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  const basisPoints = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (basisPoints < 50n || basisPoints > 4900n) {
    throw new Error("Slippage must be between 0.5% and 49%.");
  }
  return basisPoints;
}
