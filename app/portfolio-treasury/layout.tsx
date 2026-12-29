import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Portfolio & Smart Accounts",
  description: "Manage connected wallets and smart-account trading tools on KuboFun.",
  alternates: { canonical: "/portfolio-treasury" },
  openGraph: { title: "Portfolio & Smart Accounts | KuboFun", description: "Manage connected wallets and smart-account trading tools on KuboFun.", url: "https://kubofun.app/portfolio-treasury", type: "website" },
  twitter: { card: "summary", title: "Portfolio & Smart Accounts | KuboFun", description: "Manage connected wallets and smart-account trading tools on KuboFun." },
  robots: { index: false, follow: false },
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }