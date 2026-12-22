import { describe, expect, it } from "vitest";
import { identifyBuyerFromReceipt } from "./buyer.mjs";

const TOKEN = "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const LOCKER = "0x5dd3d2f4429af886cd1a3b08289dbcea99a294197e9eb43b0e0325b4b";
const ROUTER = "0x6ea205";
const BUYER = "0x199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const OTHER = "0x777";
const SELECTOR = "0x99cd8bde557814842a3121e8ddfd433a539b8c9f14bf31ebf108d12e6196e9";
const AMOUNT = 1000n;

function transfer(from, to, amount = AMOUNT, token = TOKEN) {
  return {
    from_address: token,
    keys: [SELECTOR, from, to],
    data: [`0x${(amount & ((1n << 128n) - 1n)).toString(16)}`, `0x${(amount >> 128n).toString(16)}`],
  };
}
const receipt = (events) => ({ events });

describe("BuyBot buyer attribution", () => {
  it("identifies the final wallet after a router forwards the full amount", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([transfer(LOCKER, ROUTER), transfer(ROUTER, BUYER)]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBe(BUYER);
  });

  it("does not identify an intermediate router that retains a fee", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([
        transfer(LOCKER, ROUTER, AMOUNT),
        transfer(ROUTER, BUYER, 990n),
      ]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBe(BUYER);
  });

  it("identifies the wallet that receives tokens and forwards them to the router sender", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([
        transfer(LOCKER, BUYER, AMOUNT),
        transfer(BUYER, ROUTER, AMOUNT),
      ]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
      transactionSender: ROUTER,
    })).toBe(BUYER);
  });

  it("prefers the transaction sender when it is one of multiple final recipients", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([
        transfer(LOCKER, BUYER, 990n),
        transfer(LOCKER, OTHER, 10n),
      ]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
      transactionSender: BUYER,
    })).toBe(BUYER);
  });

  it("returns null when multiple final recipients cannot be distinguished", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([
        transfer(LOCKER, BUYER, 500n),
        transfer(LOCKER, OTHER, 500n),
      ]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBeNull();
  });

  it("ignores transfers emitted by another token contract", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([transfer(LOCKER, BUYER, AMOUNT, "0x999")]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBeNull();
  });

  it("returns null when no transfer evidence exists", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBeNull();
  });
});
