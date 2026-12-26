import { expect, test } from "vitest";
import { hash, CallData, byteArray } from "starknet";
import { estimateTokens, firstBuyCalls, parseAmount, predictToken } from "./first-buy";

test("matches the standard Starknet deploy address rule", () => {
  const args = { factory: "0x123", classHash: "0x456", custody: "0x789", name: "A", symbol: "A", quoteAddress: "0x800000000000000000000000000000000000000000000000000000000000000" };
  const calldata = CallData.compile([byteArray.byteArrayFromString("A"), byteArray.byteArrayFromString("A"), "0x123", "0x789"]);
  expect(BigInt(predictToken({ ...args, salt: "0x5" }))).toBe(BigInt(hash.calculateContractAddressFromHash("0x5", "0x456", calldata, "0x123")));
});
test("estimate, amounts and calls", () => {
  expect(parseAmount("1.5", 6)).toBe(1_500_000n);
  expect(() => parseAmount("-1", 18)).toThrow();
  const got = estimateTokens(parseAmount("100", 18), "STRK");
  expect(got / 10n ** 18n).toBeGreaterThan(1_970_000n);
  expect(got / 10n ** 18n).toBeLessThan(1_980_000n);
  expect(firstBuyCalls({ token: "0x1", quoteAddress: "0x2", extension: "0x3", spend: 5n, minimum: 4n, recipient: "0x9" })).toHaveLength(4);
});
