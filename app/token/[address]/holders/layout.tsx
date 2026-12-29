import type { Metadata } from "next";
import type { ReactNode } from "react";
import { normalizeRegistryAddress } from "@/lib/kubo/token-registry-utils";

const SITE_URL = "https://kubofun.app";
type RouteContext = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: RouteContext): Promise<Metadata> {
  const { address: rawAddress } = await params;
  const address = normalizeRegistryAddress(rawAddress);
  const canonical = address ? `/token/${address}/holders` : "/markets";
  const fallbackTitle = "Starknet Token Holders";
  const fallbackDescription = "Review the indexed holder distribution and wallet balances for this Starknet token.";

  if (!address) {
    return {
      title: fallbackTitle,
      description: fallbackDescription,
      alternates: { canonical },
      robots: { index: false, follow: true },
    };
  }

  try {
    const response = await fetch(
      new URL(`/api/tokens/${encodeURIComponent(address)}`, SITE_URL),
      { next: { revalidate: 60 } },
    );
    if (!response.ok) throw new Error("Token metadata unavailable");
    const payload = await response.json();
    const token = payload?.token;
    if (!payload?.success || !token) throw new Error("Token metadata unavailable");

    const name = typeof token.name === "string" ? token.name : "Starknet Token";
    const symbol = typeof token.symbol === "string" ? token.symbol : "";
    const tokenLabel = symbol ? `${name} (${symbol})` : name;
    const title = `${tokenLabel} Holders`;
    const description = `Explore the holder distribution and wallet balances for ${tokenLabel} on Starknet.`;

    return {
      title,
      description,
      alternates: { canonical },
      openGraph: {
        title: `${title} | KuboFun`,
        description,
        url: `${SITE_URL}${canonical}`,
        type: "website",
      },
      twitter: {
        card: "summary",
        title: `${title} | KuboFun`,
        description,
      },
    };
  } catch {
    return {
      title: fallbackTitle,
      description: fallbackDescription,
      alternates: { canonical },
      openGraph: {
        title: `${fallbackTitle} | KuboFun`,
        description: fallbackDescription,
        url: `${SITE_URL}${canonical}`,
        type: "website",
      },
      twitter: {
        card: "summary",
        title: `${fallbackTitle} | KuboFun`,
        description: fallbackDescription,
      },
    };
  }
}

export default function TokenHoldersLayout({ children }: { children: ReactNode }) {
  return children;
}
