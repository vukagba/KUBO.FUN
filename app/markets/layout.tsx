import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Explore Starknet Tokens",
  description: "Discover Starknet tokens, compare markets, liquidity and trading activity across KuboFun and ecosystem sources.",
  alternates: { canonical: "/markets" },
  openGraph: { title: "Explore Starknet Tokens | KuboFun", description: "Discover Starknet tokens, compare markets, liquidity and trading activity.", url: "https://kubofun.app/markets", type: "website", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "KuboFun — Starknet token launchpad, markets and Ekubo-powered trading" }] },
  twitter: { card: "summary", title: "Explore Starknet Tokens | KuboFun", description: "Discover Starknet tokens, compare markets, liquidity and trading activity.", images: ["/opengraph-image"] },
};
export default function MarketsLayout({ children }: { children: React.ReactNode }) { return children; }