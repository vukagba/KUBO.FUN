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
    revert_reason?: unknown;
  };

  if (receipt.execution_status === "REVERTED") {
    const reason = typeof receipt.revert_reason === "string" ? `: ${receipt.revert_reason}` : "";
    throw new Error(`Transaction was included but reverted on Starknet${reason}`);
  }

  if (receipt.execution_status !== "SUCCEEDED") {
    throw new Error(
      `Transaction confirmation returned an unexpected execution status: ${receipt.execution_status ?? "missing"}.`,
    );
  }

  return receipt;
}
