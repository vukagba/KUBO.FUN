import { describe, expect, it } from "vitest";
import {
  airdropOperationStorageKey,
  restoreAirdropOperation,
  serializeAirdropOperation,
  type PersistedAirdropOperation,
} from "./airdrop-operation";

const operation: PersistedAirdropOperation = {
  version: 1,
  sender: "0x123",
  tokenAddress: "0x456",
  token: { address: "0x456", name: "Token", symbol: "TKN", decimals: 18 },
  recipients: [{ line: 2, address: "0x789", amount: "1.25", rawAmount: "1250000000000000000" }],
  statuses: { "0x789": "submitted" },
  recipientInput: "address,amount\n0x789,1.25",
  fileName: "recipients.csv",
  gasReserve: "0.01",
  transactionHash: "0xabc",
  pendingHash: "0xabc",
  pendingAddresses: ["0x789"],
  pendingFeeIncluded: true,
  serviceFeePaid: false,
};

describe("airdrop operation recovery", () => {
  it("round-trips recipient amounts and pending fee state without losing bigint precision", () => {
    const restored = restoreAirdropOperation(serializeAirdropOperation(operation), "0x123");
    expect(restored?.recipients[0].rawAmount).toBe(1_250_000_000_000_000_000n);
    expect(restored?.pendingHash).toBe("0xabc");
    expect(restored?.pendingFeeIncluded).toBe(true);
    expect(restored?.serviceFeePaid).toBe(false);
  });

  it("uses a wallet-scoped storage key", () => {
    expect(airdropOperationStorageKey("0xABC")).toBe("kubofun:airdrop-operation:v1:0xabc");
  });

  it("does not restore an operation under another wallet", () => {
    expect(restoreAirdropOperation(serializeAirdropOperation(operation), "0x999")).toBeNull();
  });

  it("rejects a saved pending transaction without recipient addresses", () => {
    const invalid = { ...operation, pendingAddresses: [] };
    expect(restoreAirdropOperation(serializeAirdropOperation(invalid), "0x123")).toBeNull();
  });
});
