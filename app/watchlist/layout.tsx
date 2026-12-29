import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Watchlist",
  description: "Save and follow Starknet tokens on KuboFun.",
  alternates: { canonical: "/watchlist" },
  robots: { index: false, follow: false },
  openGraph: { title: "Watchlist | KuboFun", description: "Save and follow Starknet tokens on KuboFun.", url: "https://kubofun.app/watchlist", type: "website" },
  twitter: { card: "summary", title: "Watchlist | KuboFun", description: "Save and follow Starknet tokens on KuboFun." },
};
export default function WatchlistLayout({ children }: { children: React.ReactNode }) { return children; }