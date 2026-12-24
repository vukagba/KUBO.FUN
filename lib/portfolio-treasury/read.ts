import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { getPortfolioManagerAddress } from "./client";

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const ADDRESS_PATTERN = /^0x[0-9a-f]{1,64}$/i;
const MAX_READABLE_WALLETS = 1000;

function requireAddress(value: string, label: string): string {
  if (!ADDRESS_PATTERN.test(value) || /^0x0+$/i.test(value)) {
    throw new Error(`Invalid ${label} address.`);
  }
  return value;
}

function createProvider() {
  return new RpcProvider({ nodeUrl: RPC_URL });
}

export type ChildWallet = {
  id: number;
  address: string;
};

export type PortfolioOverview = {
  walletCount: number;
  eligible: boolean;
  wallets: ChildWallet[];
};

export async function readPortfolioOverview(
  owner: string,
): Promise<PortfolioOverview> {
  const manager = getPortfolioManagerAddress();

  if (!manager) {
    throw new Error("Portfolio Manager deployment is not configured.");
  }

  requireAddress(owner, "connected wallet");

  const provider = createProvider();

  const [countResult, eligibilityResult] = await Promise.all([
    provider.callContract({
      contractAddress: manager,
      entrypoint: "get_wallet_count",
      calldata: [owner],
    }),
    provider.callContract({
      contractAddress: manager,
      entrypoint: "is_eligible",
      calldata: [owner],
    }),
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

  const wallets = await Promise.all(
    Array.from({ length: walletCount }, async (_, index) => {
      const id = index + 1;
      const result = await provider.callContract({
        contractAddress: manager,
        entrypoint: "get_wallet",
        calldata: [owner, String(id)],
      });

      const address = result[0];

      if (!address || BigInt(address) === 0n) {
        throw new Error(`Child wallet ${id} returned an invalid address.`);
      }

      return { id, address };
    }),
  );

  return { walletCount, eligible, wallets };
}

export async function readChildTokenBalance(
  childAddress: string,
  tokenAddress: string,
): Promise<bigint> {
  requireAddress(childAddress, "child wallet");
  requireAddress(tokenAddress, "token");

  const provider = createProvider();

  const result = await provider.callContract({
    contractAddress: tokenAddress,
    entrypoint: "balance_of",
    calldata: [childAddress],
  });

  const low = BigInt(result[0] ?? "0");
  const high = BigInt(result[1] ?? "0");

  return low + (high << 128n);
}
