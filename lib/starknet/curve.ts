
const MAX_RESERVE = 10n ** 38n;
const BPS_DENOMINATOR = 10_000n;

function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("Invalid divisor.");
  return a / b + (a % b === 0n ? 0n : 1n);
}

export function calculateFee(
  amount: bigint,
  feeBps: bigint,
): bigint {
  if (amount < 0n || feeBps < 0n || feeBps > 1000n) {
    throw new Error("Invalid fee calculation.");
  }

  return (amount / BPS_DENOMINATOR) * feeBps
    + ((amount % BPS_DENOMINATOR) * feeBps) / BPS_DENOMINATOR;
}

export function calculateBuyQuote(
  virtualStrkReserve: bigint,
  virtualTokenReserve: bigint,
  grossStrkIn: bigint,
  feeBps: bigint,
) {
  if (
    virtualStrkReserve <= 0n ||
    virtualTokenReserve <= 0n ||
    grossStrkIn <= 0n
  ) {
    throw new Error("Invalid buy amount or reserves.");
  }

  const fee = calculateFee(grossStrkIn, feeBps);
  const netInput = grossStrkIn - fee;

  if (netInput <= 0n) throw new Error("Buy amount is too small.");
  if (virtualStrkReserve + netInput > MAX_RESERVE) {
    throw new Error("STRK reserve exceeds protocol limit.");
  }

  const invariant = virtualStrkReserve * virtualTokenReserve;
  const newStrkReserve = virtualStrkReserve + netInput;
  const newTokenReserve = ceilDiv(invariant, newStrkReserve);
  const tokensOut = virtualTokenReserve - newTokenReserve;

  if (tokensOut <= 0n) throw new Error("Buy output is zero.");

  return {
    fee,
    netInput,
    tokensOut,
    newStrkReserve,
    newTokenReserve,
  };
}

export function calculateSellQuote(
  virtualStrkReserve: bigint,
  virtualTokenReserve: bigint,
  tokensIn: bigint,
  feeBps: bigint,
) {
  if (
    virtualStrkReserve <= 0n ||
    virtualTokenReserve <= 0n ||
    tokensIn <= 0n
  ) {
    throw new Error("Invalid sell amount or reserves.");
  }

  if (virtualTokenReserve + tokensIn > MAX_RESERVE) {
    throw new Error("Token reserve exceeds protocol limit.");
  }

  const newTokenReserve = virtualTokenReserve + tokensIn;
  const invariant = virtualStrkReserve * virtualTokenReserve;
  const newStrkReserve = ceilDiv(invariant, newTokenReserve);
  const grossOutput = virtualStrkReserve - newStrkReserve;
  const fee = calculateFee(grossOutput, feeBps);
  const netOutput = grossOutput - fee;

  if (netOutput <= 0n) throw new Error("Sell output is zero.");

  return {
    grossOutput,
    fee,
    netOutput,
    newStrkReserve,
    newTokenReserve,
  };
}

export function applySlippage(
  amount: bigint,
  slippageBps: bigint,
): bigint {
  if (
    amount <= 0n ||
    slippageBps < 0n ||
    slippageBps >= BPS_DENOMINATOR
  ) {
    throw new Error("Invalid slippage settings.");
  }

  return (amount * (BPS_DENOMINATOR - slippageBps))
    / BPS_DENOMINATOR;
}
