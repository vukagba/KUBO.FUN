import type { Metadata } from "next";
import type { ReactNode } from "react";

const SITE_URL = "https://kubofun.app";
type RouteContext = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: RouteContext): Promise<Metadata> {
  const { address } = await params;
  const canonical = `/token/${encodeURIComponent(address)}`;
  const fallback: Metadata = {
    title: "Starknet Token Market",
    description: "Explore token information, liquidity and trading activity on Starknet with KuboFun.",
    alternates: { canonical },
    openGraph: {
      title: "Starknet Token Market | KuboFun",
      description: "Explore token information, liquidity and trading activity on Starknet with KuboFun.",
      url: `${SITE_URL}${canonical}`,
      type: "website",
    },
  };
  if (!/^0x[0-9a-f]{1,64}$/i.test(address)) return fallback;

  try {
    const response = await fetch(new URL(`/api/tokens/${encodeURIComponent(address)}`, SITE_URL), {
      next: { revalidate: 60 },
    });
    if (!response.ok) return fallback;
    const payload = await response.json();
    const token = payload?.token;
    if (!payload?.success || !token) return fallback;

    const name = typeof token.name === "string" ? token.name : "Starknet Token";
    const symbol = typeof token.symbol === "string" ? token.symbol : "";
    const title = symbol ? `${name} (${symbol})` : name;
    const description = `View ${title} on KuboFun: token information, market activity, liquidity and trading on Starknet.`;
    return {
      title,
      description,
      alternates: { canonical },
      openGraph: { title: `${title} | KuboFun`, description, url: `${SITE_URL}${canonical}`, type: "website" },
      twitter: { card: "summary", title: `${title} | KuboFun`, description },
    };
  } catch {
    return fallback;
  }
}

export default function TokenLayout({ children }: { children: ReactNode }) { return children; }