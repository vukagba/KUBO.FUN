import { cacheLife } from "next/cache";
import { RpcProvider } from "starknet";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

export async function getFactoryTwapExtension(factoryAddress: string): Promise<string> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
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

export async function getTokenDecimals(tokenAddress: string): Promise<string> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
  const provider = new RpcProvider({
    nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
    baseFetch: rpcFetch,
  });
  const result = await provider.callContract({
    contractAddress: tokenAddress,
    entrypoint: "decimals",
    calldata: [],
  }, "latest");
  return String(result[0] ?? "0");
}
