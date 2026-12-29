import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "KuboFun Platform Analytics",
  description: "Explore transparent KuboFun factory activity, trading volume, launch fees and collected pool fees.",
  alternates: { canonical: "/metrics" },
  openGraph: { title: "KuboFun Platform Analytics | KuboFun", description: "Explore transparent KuboFun factory activity, trading volume, launch fees and collected pool fees.", url: "https://kubofun.app/metrics", type: "website" },
  twitter: { card: "summary", title: "KuboFun Platform Analytics | KuboFun", description: "Explore transparent KuboFun factory activity, trading volume, launch fees and collected pool fees." },
  
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }