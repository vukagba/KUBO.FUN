export function normalizeAddress(value) {
  return `0x${BigInt(value).toString(16)}`;
}

export function parseI129(data, index) {
  const magnitude = BigInt(data[index]);
  const negative = BigInt(data[index + 1]) !== 0n;
  return negative ? -magnitude : magnitude;
}

export function classifyEkuboSwap(data, monitoredToken) {
  if (!Array.isArray(data) || data.length < 21) {
    return { type: "ignore", reason: "invalid_event" };
  }

  const token = normalizeAddress(monitoredToken);
  const token0 = normalizeAddress(data[1]);
  const token1 = normalizeAddress(data[2]);

  const tokenIndex =
    token0 === token ? 0 : token1 === token ? 1 : -1;

  if (tokenIndex === -1) {
    return { type: "ignore", reason: "token_not_in_pool" };
  }

  const delta0 = parseI129(data, 12);
  const delta1 = parseI129(data, 14);

  if (delta0 === 0n || delta1 === 0n || (delta0 > 0n) === (delta1 > 0n)) {
    return { type: "ignore", reason: "invalid_deltas" };
  }

  const tokenDelta = tokenIndex === 0 ? delta0 : delta1;
  const otherDelta = tokenIndex === 0 ? delta1 : delta0;
  const otherAddress = tokenIndex === 0 ? token1 : token0;

  if (tokenDelta < 0n) {
    if (otherDelta <= 0n) {
      return { type: "ignore", reason: "invalid_buy_amount" };
    }

    return {
      type: "buy",
      tokenAddress: token,
      spentAddress: otherAddress,
      tokenRaw: -tokenDelta,
      spentRaw: otherDelta,
    };
  }

  return {
    type: "sell",
    tokenAddress: token,
    receivedAddress: otherAddress,
    tokenRaw: tokenDelta,
    receivedRaw: -otherDelta,
  };
}
