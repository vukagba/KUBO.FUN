import TokenDetailsClient, { type OwnLaunch, type Token } from "./TokenDetailsClient";
import { loadTokenRegistry, normalizeRegistryAddress } from "@/lib/kubo/token-registry";

type RouteContext = { params: Promise<{ address: string }> };

export default async function TokenDetailsPage({ params }: RouteContext) {
  const { address: rawAddress } = await params;
  const normalizedAddress = normalizeRegistryAddress(rawAddress);
  const address = normalizedAddress ?? rawAddress;

  let initialToken: Token | null = null;
  let initialLaunch: OwnLaunch | null = null;

  if (normalizedAddress) {
    try {
      const [registryToken] = await loadTokenRegistry({
        kind: "address",
        address: normalizedAddress,
      });

      if (registryToken) {
        const decimals =
          registryToken.decimals == null ? null : Number(registryToken.decimals);
        const rawSupply = registryToken.provenance.token_supply_raw;
        let totalSupply: number | null = null;

        if (rawSupply != null && decimals != null && Number.isFinite(decimals) && decimals >= 0) {
          try {
            totalSupply = Number(BigInt(String(rawSupply))) / Math.pow(10, decimals);
          } catch {
            totalSupply = null;
          }
        }

        initialToken = {
          name: registryToken.name,
          symbol: registryToken.symbol,
          address: registryToken.contract_address,
          decimals,
          logo_url: registryToken.logo_url,
          description: typeof registryToken.description === "string" ? registryToken.description : null,
          website_url: typeof registryToken.website === "string" ? registryToken.website : null,
          x_url: typeof registryToken.socials?.x === "string" ? registryToken.socials.x : null,
          telegram_url: typeof registryToken.socials?.telegram === "string" ? registryToken.socials.telegram : null,
          total_supply: totalSupply,
          usd_price: null,
          liquidityToken: null,
          liquidityUsd: null,
        };

        initialLaunch = {
          creator: String(registryToken.provenance.creator_address),
          totalSupply: String(rawSupply),
          blockNumber: Number(registryToken.provenance.block_number),
          positionId: String(registryToken.provenance.position_id),
          quoteSymbol: registryToken.provenance.quote_symbol === "STRK" ? "STRK" : "USDC",
          transactionHash: String(registryToken.provenance.transaction_hash),
        };
      }
    } catch {
      // External tokens and temporarily unavailable registry records still load in the client.
    }
  }

  return (
    <TokenDetailsClient
      address={address}
      initialToken={initialToken}
      initialLaunch={initialLaunch}
    />
  );
}
