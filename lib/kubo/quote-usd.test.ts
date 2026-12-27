import { afterEach, describe, expect, it, vi } from "vitest";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("quote USD pricing", () => {
  it("interpolates only between nearby historical samples", async () => {
    vi.resetModules();
    const { getPriceAtTimestamp } = await import("./quote-usd");
    const points = [
      { timestamp: 1_000_000, price: 0.04 },
      { timestamp: 1_060_000, price: 0.06 },
    ];
    expect(getPriceAtTimestamp(points, 1_030_000)).toBeCloseTo(0.05);
  });

  it("rejects historical samples more than 90 minutes away", async () => {
    vi.resetModules();
    const { getPriceAtTimestamp } = await import("./quote-usd");
    const points = [
      { timestamp: 1_000_000, price: 0.04 },
      { timestamp: 1_000_000 + 4 * 60 * 60 * 1000, price: 0.06 },
    ];
    expect(getPriceAtTimestamp(points, 1_000_000 + 2 * 60 * 60 * 1000)).toBeNull();
  });

  it("uses the USDC face value and refuses unsupported quote assets", async () => {
    vi.resetModules();
    const { getQuoteUsdPrice } = await import("./quote-usd");
    expect(getQuoteUsdPrice(KUBO_CHAIN_CONFIG.mainnet.usdc, Date.now(), [])).toBe(1);
    expect(getQuoteUsdPrice("0x1234", Date.now(), [])).toBeNull();
  });

  it("calculates USD volume and price only when a verified quote price exists", async () => {
    vi.resetModules();
    const { calculateUsdTradeValues } = await import("./quote-usd");
    expect(calculateUsdTradeValues("2", "100", 0.5)).toEqual({
      volumeUsd: 1,
      priceUsd: 0.01,
    });
    expect(calculateUsdTradeValues("2", "100", null)).toEqual({
      volumeUsd: null,
      priceUsd: null,
    });
  });

  it("falls back from CoinGecko to a liquid Starknet STRK pair", async () => {
    vi.resetModules();
    const strkAddress = KUBO_CHAIN_CONFIG.mainnet.strk;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        pairs: [{
          chainId: "starknet",
          baseToken: { address: strkAddress, symbol: "STRK" },
          quoteToken: { address: "0x1234", symbol: "USDC" },
          priceUsd: "0.055",
          liquidity: { usd: 50_000 },
        }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { getStrkUsdSpotPrice } = await import("./quote-usd");
    const result = await getStrkUsdSpotPrice();

    expect(result).toMatchObject({
      price: 0.055,
      source: "dexscreener",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
