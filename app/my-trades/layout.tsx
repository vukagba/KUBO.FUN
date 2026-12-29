import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "My Trades",
  description: "Review your connected wallet's Starknet trading activity on KuboFun.",
  alternates: { canonical: "/my-trades" },
  openGraph: { title: "My Trades | KuboFun", description: "Review your connected wallet's Starknet trading activity on KuboFun.", url: "https://kubofun.app/my-trades", type: "website" },
  twitter: { card: "summary", title: "My Trades | KuboFun", description: "Review your connected wallet's Starknet trading activity on KuboFun." },
  robots: { index: false, follow: false },
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }