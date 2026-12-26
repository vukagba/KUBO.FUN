import { describe, expect, it } from "vitest";
import {
  normalizeRegistryAddress,
  registryLogoPath,
  registrySymbolPattern,
} from "./token-registry-utils";

describe("token registry utilities", () => {
  it("normalizes Starknet addresses to lowercase without leading zeroes", () => {
    expect(normalizeRegistryAddress("0x000ABC")).toBe("0xabc");
  });

  it("rejects malformed, zero, and out-of-range addresses", () => {
    expect(normalizeRegistryAddress("abc")).toBeNull();
    expect(normalizeRegistryAddress("0x0")).toBeNull();
    expect(normalizeRegistryAddress(`0x${(1n << 251n).toString(16)}`)).toBeNull();
  });

  it("escapes LIKE wildcards so symbols are matched literally", () => {
    expect(registrySymbolPattern("FOO_BAR")).toBe("FOO\\_BAR");
    expect(registrySymbolPattern("FOO%BAR")).toBe("FOO\\%BAR");
    expect(registrySymbolPattern("FOO\\BAR")).toBe("FOO\\\\BAR");
  });

  it("returns a relative logo path that cannot be influenced by the request Host header", () => {
    expect(registryLogoPath("0xabc")).toBe("/api/tokens/0xabc/logo");
    expect(registryLogoPath("0xabc")).not.toMatch(/^https?:/i);
  });
});
