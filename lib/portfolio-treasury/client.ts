import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from
  "@starknet-io/get-starknet-wallet-standard/features";

import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";

const ADDRESS_PATTERN = /^0x[0-9a-f]{1,64}$/i;
const MAX_U128 = (1n << 128n) - 1n;

export function getPortfolioManagerAddress(): string | null {
  const address = process.env.NEXT_PUBLIC_PORTFOLIO_MANAGER_ADDRESS?.trim();

  if (!address || !ADDRESS_PATTERN.test(address) || /^0x0+$/i.test(address)) {
    return null;
  }

  return address;
}

function requireManagerAddress(): string {
  const address = getPortfolioManagerAddress();

  if (!address) {
    throw new Error(
      "Portfolio Manager is not deployed or its address is not configured.",
    );
  }

  return address;
}

function validateWalletId(walletId: number): string {
  if (!Number.isSafeInteger(walletId) || walletId < 1 || walletId > 0xffffffff) {
    throw new Error("Invalid child wallet number.");
  }

  return String(walletId);
}

function validateTokenAddress(token: string): string {
  if (!ADDRESS_PATTERN.test(token) || /^0x0+$/i.test(token)) {
    throw new Error("Invalid token address.");
  }

  return token;
}

function validateAmount(amount: bigint): string {
  if (amount <= 0n || amount > MAX_U128) {
    throw new Error("Amount must be greater than zero and fit within u128.");
  }

  return amount.toString();
}

export function createWalletCall(): Call {
  return {
    contract_address: requireManagerAddress(),
    entry_point: "create_wallet",
    calldata: [],
  };
}

export function depositCall(
  walletId: number,
  token: string,
  amount: bigint,
): Call {
  return {
    contract_address: requireManagerAddress(),
    entry_point: "deposit",
    calldata: [
      validateWalletId(walletId),
      validateTokenAddress(token),
      validateAmount(amount),
    ],
  };
}

export function recoverCall(
  walletId: number,
  token: string,
  amount: bigint,
): Call {
  return {
    contract_address: requireManagerAddress(),
    entry_point: "recover",
    calldata: [
      validateWalletId(walletId),
      validateTokenAddress(token),
      validateAmount(amount),
    ],
  };
}

/**
 * Use this for manager entrypoints whose full calldata has already
 * been encoded against the verified deployed contract ABI.
 */
export function managerCall(
  entryPoint: string,
  calldata: string[],
): Call {
  if (!/^[a-zA-Z0-9_]+$/.test(entryPoint)) {
    throw new Error("Invalid Portfolio Manager entrypoint.");
  }

  return {
    contract_address: requireManagerAddress(),
    entry_point: entryPoint,
    calldata,
  };
}

/**
 * Sends several manager calls in one wallet signature.
 * Starknet executes the transaction atomically.
 */
export async function submitPortfolioBatch(
  wallet: WalletWithStarknetFeatures,
  calls: Call[],
): Promise<string> {
  const manager = requireManagerAddress();

  if (!calls.length) {
    throw new Error("Select at least one operation.");
  }

  if (
    calls.some(
      (call) => call.contract_address.toLowerCase() !== manager.toLowerCase(),
    )
  ) {
    throw new Error("Every batch operation must target the Portfolio Manager.");
  }

  return submitWalletTransaction(wallet, calls);
}
