import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Creator Dashboard",
  description: "Manage your KuboFun token launches, creator fee settings and launch performance.",
  alternates: { canonical: "/creator" },
  openGraph: { title: "Creator Dashboard | KuboFun", description: "Manage your KuboFun token launches, creator fee settings and launch performance.", url: "https://kubofun.app/creator", type: "website" },
  twitter: { card: "summary", title: "Creator Dashboard | KuboFun", description: "Manage your KuboFun token launches, creator fee settings and launch performance." },
  robots: { index: false, follow: false },
};
export default function RouteLayout({ children }: { children: React.ReactNode }) { return children; }