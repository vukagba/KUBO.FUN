import type { Metadata } from "next";
import HomepageRedesign from "./components/HomepageRedesign";

export const metadata: Metadata = {
  title: "KuboFun — Starknet Token Launchpad & Markets",
  description: "Launch tokens, discover Starknet markets and trade through Ekubo liquidity on Starknet Mainnet with KuboFun.",
  alternates: { canonical: "/" },
  openGraph: { url: "https://kubofun.app/", title: "KuboFun — Starknet Token Launchpad & Markets", description: "Launch tokens, discover Starknet markets and trade through Ekubo liquidity on Starknet Mainnet with KuboFun." },
  twitter: { title: "KuboFun — Starknet Token Launchpad & Markets", description: "Launch tokens, discover Starknet markets and trade through Ekubo liquidity on Starknet Mainnet with KuboFun." },
};

export default function Home() {
  return <HomepageRedesign />;
}
