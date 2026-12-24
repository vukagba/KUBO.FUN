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

export function getPortfolioSmartAccountManagerAddress(): string | null {
  const address = process.env.NEXT_PUBLIC_PORTFOLIO_SMART_ACCOUNT_MANAGER_ADDRESS?.trim();

  if (!address || !ADDRESS_PATTERN.test(address) || /^0x0+$/i.test(address)) {
    return null;
  }

  return address;
}

function requireSmartAccountManagerAddress(): string {
  const address = getPortfolioSmartAccountManagerAddress();
  if (!address) {
    throw new Error("Portfolio smart-account manager is not deployed or configured.");
  }
  return address;
}

function validateFelt(value: string, label: string): string {
  if (!/^(?:0x[0-9a-f]{1,64}|[0-9]+)$/i.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  const parsed = BigInt(value);
  if (parsed < 0n || parsed >= (1n << 251n)) {
    throw new Error(`Invalid ${label}.`);
  }
  return parsed.toString();
}

function validateU64(value: string, label: string): string {
  if (!/^\d+$/.test(value)) throw new Error(`Invalid ${label}.`);
  const parsed = BigInt(value);
  if (parsed <= 0n || parsed >= (1n << 64n)) throw new Error(`Invalid ${label}.`);
  return parsed.toString();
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

export function createSmartAccountWalletCall(
  sessionPublicKey: string,
  sessionExpiry: string,
): Call {
  return {
    contract_address: requireSmartAccountManagerAddress(),
    entry_point: "create_wallet",
    calldata: [
      validateFelt(sessionPublicKey, "session public key"),
      validateU64(sessionExpiry, "session expiry"),
    ],
  };
}

export function smartAccountDepositCall(
  walletId: number,
  token: string,
  amount: bigint,
): Call {
  return {
    contract_address: requireSmartAccountManagerAddress(),
    entry_point: "deposit",
    calldata: [
      validateWalletId(walletId),
      validateTokenAddress(token),
      validateAmount(amount),
    ],
  };
}

export function smartAccountWithdrawCall(
  accountAddress: string,
  token: string,
  amount: bigint,
): Call {
  return {
    contract_address: validateTokenAddress(accountAddress),
    entry_point: "withdraw",
    calldata: [validateTokenAddress(token), validateAmount(amount)],
  };
}

export function smartAccountTokenPolicyCall(
  accountAddress: string,
  token: string,
  allowed: boolean,
  maxPerTrade: bigint,
  dailyLimit: bigint,
): Call {
  const max = allowed ? validateAmount(maxPerTrade) : "0";
  const daily = allowed ? validateAmount(dailyLimit) : "0";
  if (allowed && dailyLimit < maxPerTrade) {
    throw new Error("Daily token limit must be at least the per-trade limit.");
  }
  return {
    contract_address: validateTokenAddress(accountAddress),
    entry_point: "set_token_allowed",
    calldata: [
      validateTokenAddress(token),
      allowed ? "1" : "0",
      max,
      daily,
    ],
  };
}

export type SmartAccountPoolKey = {
  token0: string;
  token1: string;
  fee: string;
  tick_spacing: number | string;
  extension: string;
};

function validatePoolAddress(value: string, label: string): string {
  if (!ADDRESS_PATTERN.test(value)) throw new Error(`Invalid ${label} address.`);
  const parsed = BigInt(value);
  if (parsed < 0n || parsed >= (1n << 251n)) throw new Error(`Invalid ${label} address.`);
  return parsed.toString();
}

export function smartAccountPoolPolicyCall(
  accountAddress: string,
  poolKey: SmartAccountPoolKey,
  allowed: boolean,
): Call {
  const token0 = validateTokenAddress(poolKey.token0);
  const token1 = validateTokenAddress(poolKey.token1);
  if (BigInt(token0) >= BigInt(token1)) throw new Error("Ekubo pool tokens must be sorted.");
  const fee = BigInt(poolKey.fee);
  const spacing = BigInt(poolKey.tick_spacing);
  if (fee < 0n || fee >= (1n << 128n) || spacing <= 0n || spacing >= (1n << 128n)) {
    throw new Error("Invalid Ekubo pool fee or tick spacing.");
  }
  return {
    contract_address: validateTokenAddress(accountAddress),
    entry_point: "set_pool_allowed",
    calldata: [
      token0,
      token1,
      fee.toString(),
      spacing.toString(),
      validatePoolAddress(poolKey.extension, "pool extension"),
      allowed ? "1" : "0",
    ],
  };
}
