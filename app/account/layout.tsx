import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Account & Wallet",
  description: "Manage your KuboFun wallet connection and account settings.",
  alternates: { canonical: "/account" },
  openGraph: { title: "Account & Wallet | KuboFun", description: "Manage your KuboFun wallet connection and account settings.", url: "https://kubofun.app/account", type: "website" },
  twitter: { card: "summary", title: "Account & Wallet | KuboFun", description: "Manage your KuboFun wallet connection and account settings." },
  robots: { index: false, follow: false },
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }