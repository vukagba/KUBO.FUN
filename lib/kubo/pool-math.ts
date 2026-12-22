const Q128 = 1n << 128n;

// Ekubo v5 uses sqrt(1.000001)^tick in Q128 fixed-point math.
const SQRT_TICK_BASE_Q128 = 340282537062079388658008856451427006220n;
const MIN_EKUBO_TICK = -88_722_883;
const MAX_EKUBO_TICK = 88_722_883;

export function sqrtRatioAtTick(tick: number): bigint {
  if (
    !Number.isSafeInteger(tick) ||
    tick < MIN_EKUBO_TICK ||
    tick > MAX_EKUBO_TICK
  ) {
    throw new RangeError("Ekubo tick is outside the supported range.");
  }

  let exponent = Math.abs(tick);
  let result = Q128;
  let factor = SQRT_TICK_BASE_Q128;

  while (exponent > 0) {
    if (exponent % 2 === 1) {
      result = (result * factor) / Q128;
    }
    factor = (factor * factor) / Q128;
    exponent = Math.floor(exponent / 2);
  }

  return tick < 0 ? (Q128 * Q128) / result : result;
}

export type PositionLiquidityInput = {
  liquidityRaw: string;
  sqrtRatioRaw: string;
  lowerTick: number;
  upperTick: number;
  tokenDecimals: number;
  quoteDecimals: number;
  tokenUsdPrice: number;
  quoteUsdPrice: number;
};

export function calculatePositionLiquidityUsd(
  input: PositionLiquidityInput,
): number | null {
  try {
    if (
      !Number.isInteger(input.tokenDecimals) ||
      !Number.isInteger(input.quoteDecimals) ||
      input.tokenDecimals < 0 ||
      input.tokenDecimals > 36 ||
      input.quoteDecimals < 0 ||
      input.quoteDecimals > 36 ||
      !Number.isFinite(input.tokenUsdPrice) ||
      !Number.isFinite(input.quoteUsdPrice) ||
      input.tokenUsdPrice <= 0 ||
      input.quoteUsdPrice <= 0 ||
      !Number.isInteger(input.lowerTick) ||
      !Number.isInteger(input.upperTick) ||
      input.lowerTick >= input.upperTick
    ) {
      return null;
    }

    const liquidity = BigInt(input.liquidityRaw);
    const current = BigInt(input.sqrtRatioRaw);
    if (liquidity <= 0n || current <= 0n) return null;

    const lower = sqrtRatioAtTick(input.lowerTick);
    const upper = sqrtRatioAtTick(input.upperTick);
    if (lower <= 0n || upper <= lower) return null;

    let tokenAmountRaw = 0n;
    let quoteAmountRaw = 0n;

    if (current <= lower) {
      tokenAmountRaw =
        (liquidity * (upper - lower) * Q128) / (lower * upper);
    } else if (current >= upper) {
      quoteAmountRaw = (liquidity * (upper - lower)) / Q128;
    } else {
      tokenAmountRaw =
        (liquidity * (upper - current) * Q128) / (current * upper);
      quoteAmountRaw = (liquidity * (current - lower)) / Q128;
    }

    const tokenAmount =
      Number(tokenAmountRaw) / 10 ** input.tokenDecimals;
    const quoteAmount =
      Number(quoteAmountRaw) / 10 ** input.quoteDecimals;
    const liquidityUsd =
      tokenAmount * input.tokenUsdPrice +
      quoteAmount * input.quoteUsdPrice;

    return Number.isFinite(liquidityUsd) && liquidityUsd >= 0
      ? liquidityUsd
      : null;
  } catch {
    return null;
  }
}
