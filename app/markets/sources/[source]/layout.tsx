import type { Metadata } from "next";
import type { ReactNode } from "react";

const SOURCES: Record<string, { title: string; description: string }> = {
  ekubo: { title: "Ekubo Starknet Token Markets", description: "Explore tokens discovered through Ekubo's Starknet token registry and market activity." },
  "dex-screener": { title: "DEX Screener Starknet Markets", description: "Explore Starknet tokens and liquidity pairs indexed through DEX Screener." },
  launchy: { title: "Launchy Starknet Tokens", description: "Explore Starknet tokens listed in Launchy's token catalogue." },
};
type RouteContext = { params: Promise<{ source: string }> };

export async function generateMetadata({ params }: RouteContext): Promise<Metadata> {
  const { source } = await params;
  const entry = SOURCES[source] ?? {
    title: "Starknet Market Feed",
    description: "Explore token markets and activity on Starknet with KuboFun.",
  };
  return {
    title: entry.title,
    description: entry.description,
    alternates: { canonical: `/markets/sources/${encodeURIComponent(source)}` },
    robots: { index: false, follow: true },
  };
}

export default function SourceLayout({ children }: { children: ReactNode }) { return children; }