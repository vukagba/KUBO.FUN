import { expect, test } from "vitest";
import { toTrade } from "./wallet-trades";
const t = (token: string, from: string, to: string, amount: bigint) => ({ token, from, to, amount });
test("reads a buy and ignores the fee", () => {
  const trade = toTrade("0x1", 1, "me", [t("strk", "me", "pool", 100n), t("kubo", "pool", "me", 5n), t("strk", "me", "seq", 3n)], ["strk"], 3n);
  expect(trade).toMatchObject({ side: "BUY", quoteAmount: "100", tokenAmount: "5" });
});
test("a plain transfer is not a trade", () => {
  expect(toTrade("0x2", 1, "me", [t("kubo", "friend", "me", 5n)], ["strk"])).toBeNull();
});
