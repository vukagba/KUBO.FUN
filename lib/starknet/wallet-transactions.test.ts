import { describe, expect, it } from "vitest";
import { waitForSuccessfulTransaction } from "./wallet-transactions";

describe("waitForSuccessfulTransaction", () => {
  it("returns only after the RPC confirms success", async () => {
    const receipt = { execution_status: "SUCCEEDED" };
    const result = await waitForSuccessfulTransaction({
      waitForTransaction: async () => receipt,
    }, "0x123");
    expect(result).toBe(receipt);
  });

  it("rejects reverted transactions and includes the revert reason", async () => {
    await expect(waitForSuccessfulTransaction({
      waitForTransaction: async () => ({
        execution_status: "REVERTED",
        revert_reason: "INSUFFICIENT_BALANCE",
      }),
    }, "0x123")).rejects.toThrow("reverted on Starknet: INSUFFICIENT_BALANCE");
  });

  it("rejects unknown or incomplete receipt shapes instead of treating them as success", async () => {
    for (const receipt of [{}, { finality_status: "ACCEPTED_ON_L2" }, { execution_status: "PENDING" }]) {
      await expect(waitForSuccessfulTransaction({
        waitForTransaction: async () => receipt,
      }, "0x123")).rejects.toThrow("did not confirm successful transaction execution");
    }
  });

  it("supports the camel-case execution status returned by alternate providers", async () => {
    const receipt = { executionStatus: "SUCCEEDED" };
    await expect(waitForSuccessfulTransaction({
      waitForTransaction: async () => receipt,
    }, "0x123")).resolves.toBe(receipt);
  });
});
