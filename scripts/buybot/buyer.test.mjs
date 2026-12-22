import { describe, expect, it } from "vitest";
import { identifyBuyerFromReceipt } from "./buyer.mjs";

const TOKEN = "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const LOCKER = "0x5dd3d2f4429af886cd1a3b08289dbcea99a294197e9eb43b0e0325b4b";
const ROUTER = "0x199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e";
const BUYER = "0x44d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066";
const SELECTOR = "0x99cd8bde557814842a3121e8ddfd433a539b8c9f14bf31ebf108d12e6196e9";
const AMOUNT = BigInt("0x50b0e25bf8b8573d60dd");

function transfer(from, to, amount = AMOUNT, token = TOKEN) {
  return {
    from_address: token,
    keys: [SELECTOR, from, to],
    data: [`0x${(amount & ((1n << 128n) - 1n)).toString(16)}`, `0x${(amount >> 128n).toString(16)}`],
  };
}

function receipt(events) {
  return { events };
}

describe("BuyBot buyer attribution", () => {
  it("identifies the final wallet after locker-to-router-to-wallet transfers", () => {
    const result = identifyBuyerFromReceipt({
      receipt: receipt([
        transfer(LOCKER, ROUTER),
        transfer(ROUTER, BUYER),
      ]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    });

    expect(result).toBe(BUYER);
  });

  it("identifies a unique recipient even when it is not the transaction sender", () => {
    const recipient = "0x777";
    expect(identifyBuyerFromReceipt({
      receipt: receipt([transfer(LOCKER, recipient)]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBe(recipient);
  });

  it("returns null when the purchased amount is split between recipients", () => {
    const half = AMOUNT / 2n;
    expect(identifyBuyerFromReceipt({
      receipt: receipt([
        transfer(LOCKER, "0x111", half),
        transfer(LOCKER, "0x222", AMOUNT - half),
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

  it("returns null when there is no matching transfer evidence", () => {
    expect(identifyBuyerFromReceipt({
      receipt: receipt([]),
      tokenAddress: TOKEN,
      tokenRaw: AMOUNT,
    })).toBeNull();
  });
});
