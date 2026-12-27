import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { getPortfolioManagerAddress, getPortfolioSmartAccountManagerAddress } from "./client";

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const ADDRESS_PATTERN = /^0x[0-9a-f]{1,64}$/i;
const MAX_READABLE_WALLETS = 1000;
const RPC_MIN_INTERVAL_MS = 250;
const RPC_MAX_RETRIES = 5;

let provider: RpcProvider | null = null;
let rpcQueue: Promise<void> = Promise.resolve();
let lastRpcStartedAt = 0;

function requireAddress(value: string, label: string): string {
  if (!ADDRESS_PATTERN.test(value) || /^0x0+$/i.test(value)) {
    throw new Error(`Invalid ${label} address.`);
  }
  return value;
}

function getProvider(): RpcProvider {
  if (!provider) provider = new RpcProvider({ nodeUrl: RPC_URL });
  return provider;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTemporaryRpcError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /-32007|too many requests|rate.?limit|request.*busy|method requested busy|\b429\b|\b502\b|\b503\b|\b504\b/i.test(message);
}

// All Portfolio Manager reads share one queue so parallel UI requests cannot
// overwhelm the public Starknet RPC endpoint.
function callRpc<T>(operation: () => Promise<T>): Promise<T> {
  const request = rpcQueue.then(async () => {
    for (let attempt = 0; attempt <= RPC_MAX_RETRIES; attempt += 1) {
      const waitForSlot = Math.max(0, lastRpcStartedAt + RPC_MIN_INTERVAL_MS - Date.now());
      if (waitForSlot > 0) await wait(waitForSlot);
      lastRpcStartedAt = Date.now();

      try {
        return await operation();
      } catch (error) {
        if (!isTemporaryRpcError(error) || attempt === RPC_MAX_RETRIES) {
          throw error;
        }
        await wait(400 * 2 ** attempt);
      }
    }
    throw new Error("Starknet RPC request failed after retries.");
  });

  rpcQueue = request.then(() => undefined, () => undefined);
  return request;
}

export type ChildWallet = {
  id: number;
  address: string;
};

export type PortfolioOverview = {
  walletCount: number;
  eligible: boolean;
  wallets: ChildWallet[];
  walletErrors: string[];
};

export async function readPortfolioOverview(
  owner: string,
  onProgress?: (overview: PortfolioOverview) => void,
): Promise<PortfolioOverview> {
  const manager = getPortfolioManagerAddress();

  if (!manager) {
    throw new Error("Portfolio Manager deployment is not configured.");
  }

  requireAddress(owner, "connected wallet");
  const rpc = getProvider();

  const [countResult, eligibilityResult] = await Promise.all([
    callRpc(() => rpc.callContract({
      contractAddress: manager,
      entrypoint: "get_wallet_count",
      calldata: [owner],
    })),
    callRpc(() => rpc.callContract({
      contractAddress: manager,
      entrypoint: "is_eligible",
      calldata: [owner],
    })),
  ]);

  const walletCount = Number(BigInt(countResult[0] ?? "0"));

  if (
    !Number.isSafeInteger(walletCount) ||
    walletCount < 0 ||
    walletCount > MAX_READABLE_WALLETS
  ) {
    throw new Error("The wallet count returned an unexpected value.");
  }

  const eligible = BigInt(eligibilityResult[0] ?? "0") !== 0n;
  const overview: PortfolioOverview = {
    walletCount,
    eligible,
    wallets: [],
    walletErrors: [],
  };

  // Publish the confirmed count immediately, then add each wallet as its
  // address is read. One failed child read must not hide the other wallets.
  onProgress?.({ ...overview });

  for (let id = 1; id <= walletCount; id += 1) {
    try {
      const result = await callRpc(() => rpc.callContract({
        contractAddress: manager,
        entrypoint: "get_wallet",
        calldata: [owner, String(id)],
      }));
      const address = result[0];

      if (!address || BigInt(address) === 0n) {
        throw new Error("The contract returned an empty address.");
      }

      overview.wallets.push({ id, address });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      overview.walletErrors.push(`Wallet ${id}: ${message}`);
    }

    onProgress?.({
      ...overview,
      wallets: [...overview.wallets],
      walletErrors: [...overview.walletErrors],
    });
  }

  return overview;
}

export async function readChildTokenBalance(
  childAddress: string,
  tokenAddress: string,
): Promise<bigint> {
  requireAddress(childAddress, "child wallet");
  requireAddress(tokenAddress, "token");

  const rpc = getProvider();
  const result = await callRpc(() => rpc.callContract({
    contractAddress: tokenAddress,
    entrypoint: "balance_of",
    calldata: [childAddress],
  }));

  const low = BigInt(result[0] ?? "0");
  const high = BigInt(result[1] ?? "0");

  return low + (high << 128n);
}

export type SmartAccountPoolKey = {
  token0: string;
  token1: string;
  fee: string;
  tick_spacing: number | string;
  extension: string;
};

export async function readSmartAccountPoolAllowed(
  accountAddress: string,
  poolKey: SmartAccountPoolKey,
): Promise<boolean> {
  requireAddress(accountAddress, "smart account");
  const result = await callRpc(() => getProvider().callContract({
    contractAddress: accountAddress,
    entrypoint: "get_pool_allowed",
    calldata: [
      poolKey.token0,
      poolKey.token1,
      poolKey.fee,
      String(poolKey.tick_spacing),
      poolKey.extension,
    ],
  }));
  return BigInt(result[0] ?? "0") !== 0n;
}

export async function readSmartAccountTokenPolicy(
  accountAddress: string,
  tokenAddress: string,
): Promise<{ allowed: boolean; maxPerTrade: bigint; dailyLimit: bigint }> {
  requireAddress(accountAddress, "smart account");
  requireAddress(tokenAddress, "token");
  const result = await callRpc(() => getProvider().callContract({
    contractAddress: accountAddress,
    entrypoint: "get_token_policy",
    calldata: [tokenAddress],
  }));
  return {
    allowed: BigInt(result[0] ?? "0") !== 0n,
    maxPerTrade: BigInt(result[1] ?? "0"),
    dailyLimit: BigInt(result[2] ?? "0"),
  };
}

export type SmartAccountWallet = {
  id: number;
  address: string;
};

export type SmartAccountOverview = {
  walletCount: number;
  legacyWalletCount: number;
  eligible: boolean;
  wallets: SmartAccountWallet[];
  walletErrors: string[];
};

export async function readSmartAccountOverview(
  owner: string,
  onProgress?: (overview: SmartAccountOverview) => void,
): Promise<SmartAccountOverview> {
  const manager = getPortfolioSmartAccountManagerAddress();
  if (!manager) {
    throw new Error("Portfolio smart-account manager deployment is not configured.");
  }

  requireAddress(owner, "connected wallet");
  const rpc = getProvider();
  const [countResult, legacyCountResult, eligibilityResult] = await Promise.all([
    callRpc(() => rpc.callContract({
      contractAddress: manager,
      entrypoint: "get_wallet_count",
      calldata: [owner],
    })),
    callRpc(() => rpc.callContract({
      contractAddress: manager,
      entrypoint: "get_legacy_wallet_count",
      calldata: [owner],
    })),
    callRpc(() => rpc.callContract({
      contractAddress: manager,
      entrypoint: "is_eligible",
      calldata: [owner],
    })),
  ]);

  const walletCount = Number(BigInt(countResult[0] ?? "0"));
  const legacyWalletCount = Number(BigInt(legacyCountResult[0] ?? "0"));
  if (!Number.isSafeInteger(legacyWalletCount) || legacyWalletCount < 0 || legacyWalletCount > MAX_READABLE_WALLETS) {
    throw new Error("The legacy wallet count returned an unexpected value.");
  }
  if (!Number.isSafeInteger(walletCount) || walletCount < 0 || walletCount > MAX_READABLE_WALLETS) {
    throw new Error("The smart-account wallet count returned an unexpected value.");
  }

  const overview: SmartAccountOverview = {
    walletCount,
    legacyWalletCount,
    eligible: BigInt(eligibilityResult[0] ?? "0") !== 0n,
    wallets: [],
    walletErrors: [],
  };
  onProgress?.({ ...overview });

  for (let id = 1; id <= walletCount; id += 1) {
    try {
      const result = await callRpc(() => rpc.callContract({
        contractAddress: manager,
        entrypoint: "get_wallet",
        calldata: [owner, String(id)],
      }));
      const address = result[0];
      if (!address || BigInt(address) === 0n) {
        throw new Error("The contract returned an empty address.");
      }
      overview.wallets.push({ id, address });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      overview.walletErrors.push(`Smart wallet ${id}: ${message}`);
    }
    onProgress?.({
      ...overview,
      wallets: [...overview.wallets],
      walletErrors: [...overview.walletErrors],
    });
  }

  return overview;
}

/**
 * Reads one exact smart-account wallet ID directly from the manager.
 * Use this after creation instead of trusting the last successfully-read
 * item in an overview, because an earlier RPC failure can hide a newer ID.
 */
export async function readSmartAccountWallet(
  owner: string,
  walletId: number,
): Promise<SmartAccountWallet> {
  const manager = getPortfolioSmartAccountManagerAddress();
  if (!manager) {
    throw new Error("Portfolio smart-account manager deployment is not configured.");
  }

  requireAddress(owner, "connected wallet");
  if (!Number.isSafeInteger(walletId) || walletId < 1 || walletId > MAX_READABLE_WALLETS) {
    throw new Error("The requested smart-account wallet ID is invalid.");
  }

  const result = await callRpc(() => getProvider().callContract({
    contractAddress: manager,
    entrypoint: "get_wallet",
    calldata: [owner, String(walletId)],
  }));
  const address = result[0];
  if (!address || BigInt(address) === 0n) {
    throw new Error("The requested smart-account wallet returned an empty address.");
  }

  return { id: walletId, address };
}
