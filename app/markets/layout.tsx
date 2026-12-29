import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Explore Starknet Tokens",
  description: "Discover Starknet tokens, compare markets, liquidity and trading activity across KuboFun and ecosystem sources.",
  alternates: { canonical: "/markets" },
  openGraph: { title: "Explore Starknet Tokens | KuboFun", description: "Discover Starknet tokens, compare markets, liquidity and trading activity.", url: "https://kubofun.app/markets", type: "website" },
  twitter: { card: "summary", title: "Explore Starknet Tokens | KuboFun", description: "Discover Starknet tokens, compare markets, liquidity and trading activity." },
};
export default function MarketsLayout({ children }: { children: React.ReactNode }) { return children; }