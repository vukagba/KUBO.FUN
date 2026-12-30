import { describe, expect, it } from "vitest";
import { getPairPriceCandidates, isBetterPairPrice } from "./market-pricing";

const pair = {
  pairAddress: "0xpool",
  baseToken: { address: "0x01" },
  quoteToken: { address: "0x02" },
  priceUsd: "2",
  priceNative: "4",
  liquidity: { usd: 12000 },
  volume: { h24: 3000 },
  txns: { h24: { buys: 8, sells: 5 } },
};

describe("market pair price resolution", () => {
  it("returns the base USD price and derives the quote USD price", () => {
    expect(getPairPriceCandidates(pair).map(({ address, priceUsd }) => ({ address, priceUsd }))).toEqual([
      { address: "0x1", priceUsd: 2 },
      { address: "0x2", priceUsd: 0.5 },
    ]);
  });

  it("does not invent a quote price without a valid native ratio", () => {
    expect(getPairPriceCandidates({ ...pair, priceNative: "0" })).toHaveLength(1);
  });

  it("rejects invalid or non-positive base prices", () => {
    expect(getPairPriceCandidates({ ...pair, priceUsd: "0" })).toEqual([]);
    expect(getPairPriceCandidates({ ...pair, priceUsd: "NaN" })).toEqual([]);
  });

  it("prefers deeper pools, then volume, then trade count", () => {
    const [candidate] = getPairPriceCandidates(pair);
    expect(isBetterPairPrice(candidate, undefined)).toBe(true);
    expect(isBetterPairPrice({ ...candidate, liquidityUsd: 12001 }, candidate)).toBe(true);
    expect(isBetterPairPrice({ ...candidate, liquidityUsd: 11999 }, candidate)).toBe(false);
    expect(isBetterPairPrice({ ...candidate, volume24hUsd: 3001 }, candidate)).toBe(true);
    expect(isBetterPairPrice({ ...candidate, trades24h: 14 }, candidate)).toBe(true);
  });
});
