import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Watchlist",
  description: "Save and follow Starknet tokens on KuboFun.",
  alternates: { canonical: "/watchlist" },
  robots: { index: false, follow: false },
};
export default function WatchlistLayout({ children }: { children: React.ReactNode }) { return children; }