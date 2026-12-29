import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Portfolio",
  description: "Review your connected wallet's Starknet portfolio on KuboFun.",
  alternates: { canonical: "/portfolio" },
  openGraph: { title: "Portfolio | KuboFun", description: "Review your connected wallet's Starknet portfolio on KuboFun.", url: "https://kubofun.app/portfolio", type: "website" },
  twitter: { card: "summary", title: "Portfolio | KuboFun", description: "Review your connected wallet's Starknet portfolio on KuboFun." },
  robots: { index: false, follow: false },
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }