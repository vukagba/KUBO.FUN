import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Discover KuboFun Launches",
  description: "Browse verified tokens launched directly through the KuboFun factory on Starknet Mainnet, with their creators and Ekubo pool details.",
  alternates: { canonical: "/discover" },
  openGraph: {
    title: "Discover KuboFun Launches | KuboFun",
    description: "Browse verified tokens launched directly through the KuboFun factory on Starknet Mainnet, with their creators and Ekubo pool details.",
    url: "https://kubofun.app/discover",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "KuboFun — Starknet token launchpad, markets and Ekubo-powered trading" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Discover KuboFun Launches | KuboFun",
    description: "Browse verified tokens launched directly through the KuboFun factory on Starknet Mainnet, with their creators and Ekubo pool details.",
    images: ["/opengraph-image"],
  },
};
export default function DiscoverLayout({ children }: { children: React.ReactNode }) {
  return children;
}
