import { RpcProvider } from "starknet";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

function normalizeAddress(value: string) {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
    throw new Error("Enter a valid Starknet contract address.");
  }
  const address = `0x${BigInt(value).toString(16)}`;
  if (BigInt(address) === 0n) throw new Error("The zero address is not a token contract.");
  return address;
}

function decodeText(data: string[]) {
  if (!data?.length) throw new Error("Token metadata is empty.");

  const count = Number(BigInt(data[0]));
  if (Number.isInteger(count) && count >= 0 && count <= 16 && data.length >= count + 3) {
    const full = data.slice(1, count + 1).map(word =>
      Buffer.from(BigInt(word).toString(16).padStart(62, "0"), "hex").toString("utf8")
    );
    const pendingLength = Number(BigInt(data[count + 2]));
    if (pendingLength >= 0 && pendingLength <= 31) {
      const pendingHex = pendingLength
        ? BigInt(data[count + 1]).toString(16).padStart(pendingLength * 2, "0").slice(-pendingLength * 2)
        : "";
      const value = [...full, pendingHex ? Buffer.from(pendingHex, "hex").toString("utf8") : ""]
        .join("").replace(/\0/g, "").trim();
      if (value) return value;
    }
  }

  const hex = BigInt(data[0]).toString(16);
  const short = Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex")
    .toString("utf8").replace(/\0/g, "").trim();
  if (!short) throw new Error("Token metadata is empty.");
  return short;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const address = normalizeAddress(url.searchParams.get("address") ?? "");
    const provider = new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch });

    const [nameData, symbolData, decimalsData] = await Promise.all([
      provider.callContract({ contractAddress: address, entrypoint: "name", calldata: [] }, "latest"),
      provider.callContract({ contractAddress: address, entrypoint: "symbol", calldata: [] }, "latest"),
      provider.callContract({ contractAddress: address, entrypoint: "decimals", calldata: [] }, "latest"),
    ]);

    const name = decodeText(nameData);
    const symbol = decodeText(symbolData);
    const decimals = Number(BigInt(decimalsData[0] ?? "0"));

    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
      throw new Error("Token contract returned invalid decimals.");
    }

    return Response.json({ success: true, token: { address, name, symbol, decimals } });
  } catch (error) {
    return Response.json({
      success: false,
      error: error instanceof Error ? error.message : "Could not resolve this Starknet token contract.",
    }, { status: 400 });
  }
}
