import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import TokenDetailsClient, { type InitialPoolStats, type OwnLaunch, type Token } from "./TokenDetailsClient";
import { loadTokenRegistry, normalizeRegistryAddress } from "@/lib/kubo/token-registry";

type RouteContext = { params: Promise<{ address: string }> };

const getRegistryToken = cache(async (address: string): Promise<Awaited<ReturnType<typeof loadTokenRegistry>>[number] | null> => {
  const [token] = await loadTokenRegistry({ kind: "address", address });
  return token ?? null;
});

export async function generateMetadata({ params }: RouteContext): Promise<Metadata> {
  const { address: rawAddress } = await params;
  const normalizedAddress = normalizeRegistryAddress(rawAddress);
  const canonical = normalizedAddress ? `/token/${normalizedAddress}` : "/markets";
  let token: Awaited<ReturnType<typeof getRegistryToken>> = null;

  if (normalizedAddress) {
    try {
      token = await getRegistryToken(normalizedAddress);
    } catch {
      // Keep a safe generic title if the verified registry is temporarily unavailable.
    }
  }

  if (!token) {
    const title = normalizedAddress
      ? `Starknet token ${normalizedAddress.slice(0, 8)}…${normalizedAddress.slice(-6)} | KuboFun`
      : "Starknet token | KuboFun";
    return {
      title,
      description: "View Starknet token market information and trading on KuboFun.",
      alternates: { canonical },
      robots: { index: false, follow: true },
    };
  }

  const title = `${token.name} (${token.symbol}) | KuboFun`;
  const description = typeof token.description === "string" && token.description.trim()
    ? token.description.trim().slice(0, 180)
    : `View ${token.name} (${token.symbol}) on KuboFun: verified launch details, market activity and trading on Starknet.`;
  const imageAlt = `${token.name} (${token.symbol}) on KuboFun`;

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "website",
      siteName: "KuboFun",
      url: canonical,
      title,
      description,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: imageAlt }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ url: "/opengraph-image", alt: imageAlt }],
    },
    robots: { index: true, follow: true },
  };
};

export default async function TokenDetailsPage({ params }: RouteContext) {
  const { address: rawAddress } = await params;
  const normalizedAddress = normalizeRegistryAddress(rawAddress);
  const address = normalizedAddress ?? rawAddress;

  let initialToken: Token | null = null;
  let initialLaunch: OwnLaunch | null = null;
  let initialPoolStats: InitialPoolStats | null = null;

  if (normalizedAddress) {
    try {
      const registryToken = await getRegistryToken(normalizedAddress);

      if (registryToken) {
        const decimals =
          registryToken.decimals == null ? null : Number(registryToken.decimals);
        const rawSupply = registryToken.provenance.token_supply_raw;
        let totalSupply: number | null = null;

        const rawSupplyNumber = Number(rawSupply);
        if (rawSupply != null && Number.isFinite(rawSupplyNumber) && decimals != null && Number.isFinite(decimals) && decimals >= 0) {
          totalSupply = rawSupplyNumber / Math.pow(10, decimals);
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

  if (normalizedAddress && initialLaunch && initialToken) {
    try {
      const requestHeaders = await headers();
      const host = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "kubofun.app").split(",")[0].trim();
      const protocol = (requestHeaders.get("x-forwarded-proto") ?? "https").split(",")[0].trim();
      const query = new URLSearchParams({
        token: normalizedAddress,
        quoteAsset: initialLaunch.quoteSymbol,
        interval: "300",
        summary: "1",
        positionId: initialLaunch.positionId,
      });
      const response = await fetch(protocol + "://" + host + "/api/kubo/pool?" + query.toString(), {
        cache: "no-store",
      });
      if (response.ok) {
        const pool = await response.json();
        if (pool?.success) {
          const currentPrice = Number(pool.currentPrice);
          const priceChange24h = pool.priceChange24h == null ? null : Number(pool.priceChange24h);
          const volume24h = pool.volume24h == null ? null : Number(pool.volume24h);
          const liquidityUsd = pool.liquidityUsd == null ? null : Number(pool.liquidityUsd);
          initialPoolStats = {
            priceChange24h: priceChange24h != null && Number.isFinite(priceChange24h) ? priceChange24h : null,
            volume24h: volume24h != null && Number.isFinite(volume24h) && volume24h >= 0 ? volume24h : null,
            tradeCount: Number.isFinite(Number(pool.tradeCount)) ? Number(pool.tradeCount) : 0,
            liquidityUsd: liquidityUsd != null && Number.isFinite(liquidityUsd) && liquidityUsd >= 0 ? liquidityUsd : null,
          };
          if (Number.isFinite(currentPrice) && currentPrice > 0) {
            initialToken = { ...initialToken, usd_price: currentPrice, liquidityUsd: initialPoolStats.liquidityUsd };
          }
        }
      }
    } catch {
      // The client continues to load pool stats if server-side enrichment is unavailable.
    }
  }

  return (
    <TokenDetailsClient
      address={address}
      initialToken={initialToken}
      initialLaunch={initialLaunch}
      initialPoolStats={initialPoolStats}
    />
  );
}
