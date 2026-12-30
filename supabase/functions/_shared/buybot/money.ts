function decimalFraction(value) {
  const text = String(value).trim().toLowerCase();
  const match = text.match(/^(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);

  if (!match) throw new Error("Invalid decimal value.");

  const whole = match[1];
  const fraction = match[2] || "";
  const exponent = Number(match[3] || 0);

  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) {
    throw new Error("Invalid decimal exponent.");
  }

  let numerator = BigInt(`${whole}${fraction}`);
  const scale = fraction.length - exponent;

  if (scale < 0) {
    numerator *= 10n ** BigInt(-scale);
    return { numerator, denominator: 1n };
  }

  return {
    numerator,
    denominator: 10n ** BigInt(scale),
  };
}

function formatScaledUsd(scaled) {
  const whole = scaled / 100000000n;
  const fraction = (scaled % 100000000n).toString().padStart(8, "0");
  return `${whole}.${fraction}`;
}

export function calculateUsd(rawAmount, decimals, price) {
  const raw = BigInt(rawAmount);

  if (raw < 0n) throw new Error("Token amount cannot be negative.");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error("Invalid token decimals.");
  }

  const { numerator, denominator } = decimalFraction(price);

  if (numerator <= 0n) throw new Error("USD price must be greater than zero.");

  const divisor = (10n ** BigInt(decimals)) * denominator;
  const scaled =
    (raw * numerator * 100000000n + divisor / 2n) / divisor;

  return {
    scaled,
    amount: Number(scaled) / 100000000,
    formatted: formatScaledUsd(scaled),
  };
}

export function minimumUsdScaled(value) {
  if (value === null || value === undefined || value === "") return 0n;

  const { numerator, denominator } = decimalFraction(value);

  if (numerator < 0n) {
    throw new Error("Minimum buy amount cannot be negative.");
  }

  const scaledNumerator = numerator * 100000000n;
  return (scaledNumerator + denominator - 1n) / denominator;
}

export function meetsMinimum(buyUsdScaled, groupMinimum, tokenMinimum) {
  const buy = BigInt(buyUsdScaled);
  const group = minimumUsdScaled(groupMinimum);
  const token = minimumUsdScaled(tokenMinimum);
  const required = group > token ? group : token;

  return {
    accepted: buy >= required,
    required,
    buy,
  };
}
