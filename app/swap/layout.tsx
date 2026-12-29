import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Swap Tokens on Starknet",
  description: "Swap STRK, USDC and Starknet tokens through Ekubo with clear quotes, price impact and minimum received protection.",
  alternates: { canonical: "/swap" },
  openGraph: { title: "Swap Tokens on Starknet | KuboFun", description: "Swap STRK, USDC and Starknet tokens through Ekubo with clear quotes, price impact and minimum received protection.", url: "https://kubofun.app/swap", type: "website", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "KuboFun — Starknet token launchpad, markets and Ekubo-powered trading" }] },
  twitter: { card: "summary", title: "Swap Tokens on Starknet | KuboFun", description: "Swap STRK, USDC and Starknet tokens through Ekubo with clear quotes, price impact and minimum received protection.", images: ["/opengraph-image"] },
  
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }