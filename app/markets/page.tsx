import type { Metadata } from "next";
import ExploreMarkets from "@/app/components/ExploreMarkets";

export const metadata: Metadata = {
  title: "Explore Starknet Tokens & Markets",
  description: "Explore Starknet tokens, live Ekubo markets, liquidity, volume and KuboFun launches.",
  alternates: { canonical: "/markets" },
  openGraph: { url: "https://kubofun.app/markets", title: "Explore Starknet Tokens & Markets", description: "Explore Starknet tokens, live Ekubo markets, liquidity, volume and KuboFun launches." },
  twitter: { title: "Explore Starknet Tokens & Markets", description: "Explore Starknet tokens, live Ekubo markets, liquidity, volume and KuboFun launches." },
};

export default function ExplorePage() {
  return (
    <div className="kubofun-explore-shell min-h-screen bg-[#101A2A] text-white">
      <ExploreMarkets />
    </div>
  );
}
