import type { WalletWithStarknetFeatures } from
  "@starknet-io/get-starknet-wallet-standard/features";
import type { Call } from "@starknet-io/types-js";

export async function submitWalletTransaction(
  wallet: WalletWithStarknetFeatures,
  calls: Call[],
): Promise<string> {
  if (!wallet) {
    throw new Error("Connect your Starknet wallet first.");
  }

  if (!calls.length) {
    throw new Error("No transaction calls were provided.");
  }

  const api = wallet.features["starknet:walletApi"];

  if (!api) {
    throw new Error("This wallet does not support the Starknet Wallet API.");
  }

  const result = await api.request({
    type: "wallet_addInvokeTransaction",
    params: {
      calls: calls.map((call) => ({
        contract_address: call.contract_address,
        entry_point: call.entry_point,
        calldata: call.calldata,
      })),
    },
  });

  if (!result?.transaction_hash) {
    throw new Error("The wallet did not return a transaction hash.");
  }

  return result.transaction_hash;
}

export async function waitForSuccessfulTransaction(
  provider: { waitForTransaction: (transactionHash: string) => Promise<unknown> },
  transactionHash: string,
) {
  const receipt = await provider.waitForTransaction(transactionHash) as {
    execution_status?: string;
    executionStatus?: string;
    revert_reason?: unknown;
    revertReason?: unknown;
  };
  const executionStatus = (receipt.execution_status ?? receipt.executionStatus ?? "").toUpperCase();

  if (executionStatus === "REVERTED") {
    const rawReason = receipt.revert_reason ?? receipt.revertReason;
    const reason = typeof rawReason === "string" ? `: ${rawReason}` : "";
    throw new Error(`Transaction was included but reverted on Starknet${reason}`);
  }

  // Never report a transaction as successful unless the RPC explicitly
  // confirms successful execution. Unknown receipt shapes must fail closed.
  if (executionStatus !== "SUCCEEDED") {
    throw new Error("Starknet did not confirm successful transaction execution.");
  }

  return receipt;
}
