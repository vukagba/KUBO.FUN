import type { Metadata } from "next";
import ExploreMarkets from "@/app/components/ExploreMarkets";

export const metadata: Metadata = {
  title: "KuboFun Launches | Factory Tokens on Starknet",
  description: "Browse tokens launched directly through the KuboFun factory on Starknet Mainnet.",
  alternates: { canonical: "/launches" },
  openGraph: {
    url: "https://kubofun.app/launches",
    title: "KuboFun Launches",
    description: "Browse tokens launched directly through the KuboFun factory on Starknet Mainnet.",
  },
  twitter: {
    title: "KuboFun Launches",
    description: "Browse tokens launched directly through the KuboFun factory on Starknet Mainnet.",
  },
};

export default function LaunchesPage() {
  return (
    <div className="kubofun-explore-shell min-h-screen bg-[#101A2A] text-white">
      <ExploreMarkets initialView="kubofun" factoryOnly />
    </div>
  );
}
