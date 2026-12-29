import type { Metadata } from "next";
import ExploreLaunches from "@/app/components/ExploreLaunches";

export const metadata: Metadata = {
  title: "Discover Starknet Token Launches",
  description: "Discover new token launches on Starknet and explore their markets on KuboFun.",
  alternates: { canonical: "/discover" },
  openGraph: { url: "https://kubofun.app/discover", title: "Discover Starknet Token Launches", description: "Discover new token launches on Starknet and explore their markets on KuboFun." },
  twitter: { title: "Discover Starknet Token Launches", description: "Discover new token launches on Starknet and explore their markets on KuboFun." },
};

export default function DiscoverPage() {
  return <ExploreLaunches />;
}
