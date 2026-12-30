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
  it("prices both base and quote tokens from a USD-priced pair", () => {
    expect(getPairPriceCandidates(pair)).toEqual([
      {
        address: "0x1",
        priceUsd: 2,
        liquidityUsd: 12000,
        volume24hUsd: 3000,
        trades24h: 13,
        pairAddress: "0xpool",
      },
      {
        address: "0x2",
        priceUsd: 0.5,
        liquidityUsd: 12000,
        volume24hUsd: 3000,
        trades24h: 13,
        pairAddress: "0xpool",
      },
    ]);
  });

  it("does not invent a quote price when the native ratio is missing", () => {
    expect(getPairPriceCandidates({ ...pair, priceNative: "0" })).toHaveLength(1);
  });

  it("does not emit invalid or non-positive prices", () => {
    expect(getPairPriceCandidates({ ...pair, priceUsd: "0" })).toEqual([]);
    expect(getPairPriceCandidates({ ...pair, priceUsd: "NaN" })).toEqual([]);
  });

  it("prefers deeper pools, then higher volume, then more trades", () => {
    const candidates = getPairPriceCandidates(pair);
    expect(isBetterPairPrice(candidates[0], undefined)).toBe(true);
    expect(isBetterPairPrice({ ...candidates[0], liquidityUsd: 12001 }, candidates[0])).toBe(true);
    expect(isBetterPairPrice({ ...candidates[0], liquidityUsd: 11999 }, candidates[0])).toBe(false);
    expect(isBetterPairPrice({ ...candidates[0], volume24hUsd: 3001 }, candidates[0])).toBe(true);
    expect(isBetterPairPrice({ ...candidates[0], trades24h: 14 }, candidates[0])).toBe(true);
  });
});
