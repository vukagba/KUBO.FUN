import { describe, expect, it } from "vitest";
import {
  buildErc20TransferCall,
  calculateAirdropServiceFee,
  formatTokenAmount,
  normalizeRecipientAddress,
  parseAirdropRecipients,
  parseTokenAmount,
} from "./airdrop";

const TOKEN = "0x123";
const RECIPIENT = "0x456";

describe("Starknet airdrop helpers", () => {
  it("calculates the fixed plus per-recipient STRK service fee exactly", () => {
    expect(calculateAirdropServiceFee(1)).toBe(10_200_000_000_000_000_000n);
    expect(calculateAirdropServiceFee(50)).toBe(20_000_000_000_000_000_000n);
    expect(calculateAirdropServiceFee(100)).toBe(30_000_000_000_000_000_000n);
    expect(() => calculateAirdropServiceFee(0)).toThrow(/between 1 and 1,000/i);
  });
  it("normalizes valid Starknet addresses", () => {
    expect(normalizeRecipientAddress("0x000456")).toBe("0x456");
  });

  it("rejects zero, malformed, and out-of-range addresses", () => {
    expect(() => normalizeRecipientAddress("0x0")).toThrow(/valid Starknet address range/i);
    expect(() => normalizeRecipientAddress("not-an-address")).toThrow(/valid Starknet address/i);
    expect(() => normalizeRecipientAddress(`0x${(1n << 251n).toString(16)}`)).toThrow(/valid Starknet address range/i);
  });

  it("parses decimal token amounts without floating-point conversion", () => {
    expect(parseTokenAmount("12.345", 3)).toBe(12345n);
    expect(() => parseTokenAmount("1.0001", 3)).toThrow(/decimal places/i);
    expect(() => parseTokenAmount("0", 18)).toThrow(/greater than zero/i);
  });

  it("parses CSV recipients and an optional header", () => {
    const rows = parseAirdropRecipients("address,amount\n0x456,2.5\n0x789,1", 1);
    expect(rows.map((row) => row.rawAmount)).toEqual([25n, 10n]);
    expect(rows).toHaveLength(2);
  });

  it("accepts quoted CSV values and an Excel byte-order mark", () => {
    const rows = parseAirdropRecipients("\uFEFFaddress,amount\n\"0x456\",\"2.5\"", 1);
    expect(rows[0].rawAmount).toBe(25n);
  });

  it("rejects duplicate recipients and the sender address", () => {
    expect(() => parseAirdropRecipients("0x456,1\n0x0456,2", 18)).toThrow(/more than once/i);
    expect(() => parseAirdropRecipients("0x456,1", 18, "0x456")).toThrow(/connected wallet itself/i);
  });

  it("encodes an ERC-20 transfer with u256 low and high limbs", () => {
    const amount = (1n << 128n) + 7n;
    expect(buildErc20TransferCall(TOKEN, RECIPIENT, amount)).toEqual({
      contract_address: TOKEN,
      entry_point: "transfer",
      calldata: [RECIPIENT, "7", "1"],
    });
  });

  it("formats token amounts using the token decimal count", () => {
    expect(formatTokenAmount(1234500n, 4)).toBe("123.45");
  });
});
