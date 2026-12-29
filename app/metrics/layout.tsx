import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "KuboFun Platform Analytics",
  description: "Explore transparent KuboFun factory activity, trading volume, launch fees and collected pool fees.",
  alternates: { canonical: "/metrics" },
  openGraph: { title: "KuboFun Platform Analytics | KuboFun", description: "Explore transparent KuboFun factory activity, trading volume, launch fees and collected pool fees.", url: "https://kubofun.app/metrics", type: "website", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "KuboFun — Starknet token launchpad, markets and Ekubo-powered trading" }] },
  twitter: { card: "summary", title: "KuboFun Platform Analytics | KuboFun", description: "Explore transparent KuboFun factory activity, trading volume, launch fees and collected pool fees.", images: ["/opengraph-image"] },
  
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }