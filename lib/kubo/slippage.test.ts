import { describe, expect, it } from "vitest";
import { MAX_SLIPPAGE_BPS, HIGH_SLIPPAGE_CONFIRMATION_BPS, parseSlippageBps } from "./slippage";

describe("parseSlippageBps", () => {
  it("parses common tolerances exactly", () => {
    expect(parseSlippageBps("0.5")).toBe(50n);
    expect(parseSlippageBps("1")).toBe(100n);
    expect(parseSlippageBps("2.25")).toBe(225n);
  });
  it("accepts the configured maximum", () => {
    expect(parseSlippageBps("5")).toBe(MAX_SLIPPAGE_BPS);
    expect(parseSlippageBps("5.00")).toBe(500n);
  });
  it("rejects values above the configured maximum", () => {
    expect(() => parseSlippageBps("5.01")).toThrow();
    expect(() => parseSlippageBps("49")).toThrow();
  });
  it("rejects zero and negative tolerances", () => {
    expect(() => parseSlippageBps("0")).toThrow();
    expect(() => parseSlippageBps("0.00")).toThrow();
    expect(() => parseSlippageBps("-1")).toThrow();
  });
  it("rejects malformed and over-precise values", () => {
    expect(() => parseSlippageBps("abc")).toThrow();
    expect(() => parseSlippageBps("1.001")).toThrow();
    expect(() => parseSlippageBps("")).toThrow();
  });
  it("sets high-slippage confirmation at two percent", () => {
    expect(HIGH_SLIPPAGE_CONFIRMATION_BPS).toBe(200n);
    expect(parseSlippageBps("2")).toBe(HIGH_SLIPPAGE_CONFIRMATION_BPS);
  });
});