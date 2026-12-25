import { RpcProvider, hash } from "starknet";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const ADDRESS_LIMIT = 1n << 251n;

export function normalizeStarknetAddress(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n || parsed >= ADDRESS_LIMIT) return null;
    return `0x${parsed.toString(16)}`;
  } catch {
    return null;
  }
}

export function normalizeStarknetFelt(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed < 0n) return null;
    return `0x${parsed.toString(16)}`;
  } catch {
    return null;
  }
}

export async function verifyKuboLaunchEvent(input: {
  transactionHash: string;
  tokenAddress: string;
  creatorAddress: string;
}) {
  const factoryAddress = normalizeStarknetAddress(
    process.env.KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ??
    process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS
  );

  const tokenAddress = normalizeStarknetAddress(input.tokenAddress);
  const creatorAddress = normalizeStarknetAddress(input.creatorAddress);
  const transactionHash = normalizeStarknetFelt(input.transactionHash);
  const startBlock = Number(process.env.KUBO_FACTORY_START_BLOCK);

  if (!factoryAddress || !tokenAddress || !creatorAddress || !transactionHash) {
    throw new Error("Invalid factory, token, creator or transaction configuration.");
  }
  if (!Number.isSafeInteger(startBlock) || startBlock < 0) {
    throw new Error("KUBO_FACTORY_START_BLOCK is not configured correctly.");
  }

  const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch });
  const receipt = await provider.getTransactionReceipt(transactionHash);
  const receiptData = receipt as unknown as {
    block_number?: number;
    events?: Array<{
      from_address?: string;
      keys?: string[];
      data?: string[];
    }>;
  };

  if (
    !Number.isSafeInteger(receiptData.block_number) ||
    (receiptData.block_number as number) < startBlock
  ) {
    throw new Error("The transaction is not in the configured factory launch range.");
  }

  const selector = hash.getSelectorFromName("TokenLaunched");
  const matchingEvent = (receiptData.events ?? []).find((event) => {
    const eventFactory = normalizeStarknetAddress(event.from_address);
    const eventSelector = normalizeStarknetFelt(event.keys?.[0]);
    const eventToken = normalizeStarknetAddress(event.keys?.[1]);

    return (
      eventFactory === factoryAddress &&
      eventSelector === normalizeStarknetFelt(selector) &&
      eventToken === tokenAddress
    );
  });

  if (!matchingEvent) {
    throw new Error("No matching TokenLaunched event exists in this factory transaction.");
  }

  const eventCreator = normalizeStarknetAddress(matchingEvent.data?.[0]);
  if (!eventCreator || eventCreator !== creatorAddress) {
    throw new Error("The connected wallet is not the creator recorded in the factory event.");
  }

  return {
    tokenAddress,
    creatorAddress,
    transactionHash,
    blockNumber: receiptData.block_number as number,
  };
}
