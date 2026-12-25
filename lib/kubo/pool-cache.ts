import { cacheLife } from "next/cache";
import { RpcProvider } from "starknet";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

let extensionCache: { factoryAddress: string; value: string; expiresAt: number } | null = null;
let extensionInFlight: { factoryAddress: string; promise: Promise<string> } | null = null;

async function readFactoryTwapExtension(factoryAddress: string): Promise<string> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 300, expire: 3600 });
  const provider = new RpcProvider({
    nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
    baseFetch: rpcFetch,
  });
  const result = await provider.callContract({
    contractAddress: factoryAddress,
    entrypoint: "get_twap_extension",
    calldata: [],
  }, "latest");
  return String(result[0] ?? "0x0");
}

export async function getFactoryTwapExtension(factoryAddress: string): Promise<string> {
  const now = Date.now();
  if (
    extensionCache &&
    extensionCache.factoryAddress === factoryAddress &&
    extensionCache.expiresAt > now
  ) {
    return extensionCache.value;
  }

  if (extensionInFlight?.factoryAddress === factoryAddress) {
    return extensionInFlight.promise;
  }

  const promise = readFactoryTwapExtension(factoryAddress);
  extensionInFlight = { factoryAddress, promise };

  try {
    const value = await promise;
    extensionCache = {
      factoryAddress,
      value,
      expiresAt: Date.now() + 300_000,
    };
    return value;
  } finally {
    if (extensionInFlight?.promise === promise) {
      extensionInFlight = null;
    }
  }
}
