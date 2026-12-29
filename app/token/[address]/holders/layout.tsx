import type { Metadata } from "next";
import type { ReactNode } from "react";
import { normalizeRegistryAddress } from "@/lib/kubo/token-registry";

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address: rawAddress } = await params;
  const address = normalizeRegistryAddress(rawAddress);
  const canonical = address ? `/token/${address}/holders` : "/markets";
  const title = "Starknet Token Holders";
  const description = "Review the indexed holder distribution and wallet balances for this Starknet token.";
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title: `${title} | KuboFun`, description, url: `https://kubofun.app${canonical}`, type: "website" },
    twitter: { card: "summary", title: `${title} | KuboFun`, description },
  };
}

export default function TokenHoldersLayout({ children }: { children: ReactNode }) {
  return children;
}
