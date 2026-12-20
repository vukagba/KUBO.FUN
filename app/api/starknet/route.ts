
import { RpcProvider } from "starknet";
import { NextResponse } from "next/server";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

export async function GET(request: Request) {
  void request.url;
  try {
    const provider = await RpcProvider.create({
      nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
    });

    const block = await provider.getBlock("latest");
    const chainId = await provider.getChainId();

    return NextResponse.json({
      connected: true,
      network: "Starknet Mainnet",
      chainId,
      latestBlock: block.block_number,
      timestamp: block.timestamp,
    });
  } catch (error) {
    console.error("Starknet connection error:", error);

    return NextResponse.json(
      {
        connected: false,
        error: "Could not connect to Starknet Mainnet",
      },
      { status: 500 }
    );
  }
}
