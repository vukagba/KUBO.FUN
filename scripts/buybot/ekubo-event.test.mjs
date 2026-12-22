import { describe, expect, it } from "vitest";
import {
  classifyEkuboSwap,
  parseI129,
  normalizeAddress,
} from "./ekubo-event.mjs";

const TOKEN = "0x123";
const STRK = "0x456";

function makeEvent({
  token0 = TOKEN,
  token1 = STRK,
  delta0 = 100n,
  delta1 = -50n,
} = {}) {
  const data = Array(21).fill("0x0");
  data[1] = token0;
  data[2] = token1;

  const setDelta = (index, value) => {
    const negative = value < 0n;
    data[index] = `0x${(negative ? -value : value).toString(16)}`;
    data[index + 1] = negative ? "0x1" : "0x0";
  };

  setDelta(12, delta0);
  setDelta(14, delta1);
  return data;
}

describe("Ekubo event parsing", () => {
  it("parses positive and negative signed deltas", () => {
    const data = makeEvent({ delta0: -100n, delta1: 50n });
    expect(parseI129(data, 12)).toBe(-100n);
    expect(parseI129(data, 14)).toBe(50n);
  });

  it("recognizes a BUY when the monitored token is token0", () => {
    const result = classifyEkuboSwap(
      makeEvent({ delta0: -100n, delta1: 50n }),
      TOKEN,
    );

    expect(result.type).toBe("buy");
    expect(result.tokenRaw).toBe(100n);
    expect(result.spentRaw).toBe(50n);
    expect(result.spentAddress).toBe(normalizeAddress(STRK));
  });

  it("recognizes a BUY when the monitored token is token1", () => {
    const result = classifyEkuboSwap(
      makeEvent({
        token0: STRK,
        token1: TOKEN,
        delta0: 50n,
        delta1: -100n,
      }),
      TOKEN,
    );

    expect(result.type).toBe("buy");
    expect(result.tokenRaw).toBe(100n);
    expect(result.spentRaw).toBe(50n);
    expect(result.spentAddress).toBe(normalizeAddress(STRK));
  });

  it("recognizes a SELL but does not classify it as a BUY", () => {
    const result = classifyEkuboSwap(
      makeEvent({ delta0: 100n, delta1: -50n }),
      TOKEN,
    );

    expect(result.type).toBe("sell");
    expect(result.tokenRaw).toBe(100n);
  });

  it("ignores events for pools without the monitored token", () => {
    const result = classifyEkuboSwap(makeEvent(), "0x789");
    expect(result.type).toBe("ignore");
    expect(result.reason).toBe("token_not_in_pool");
  });

  it("ignores malformed events", () => {
    expect(classifyEkuboSwap(["0x1"], TOKEN)).toEqual({
      type: "ignore",
      reason: "invalid_event",
    });
  });

  it("ignores zero or same-direction deltas", () => {
    expect(
      classifyEkuboSwap(
        makeEvent({ delta0: 0n, delta1: 50n }),
        TOKEN,
      ).type,
    ).toBe("ignore");

    expect(
      classifyEkuboSwap(
        makeEvent({ delta0: -100n, delta1: -50n }),
        TOKEN,
      ).type,
    ).toBe("ignore");
  });
});
