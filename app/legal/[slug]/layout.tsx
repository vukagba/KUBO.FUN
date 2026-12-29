import type { Metadata } from "next";
import type { ReactNode } from "react";

const LEGAL_PAGES: Record<string, { title: string; description: string }> = {
  terms: { title: "Terms of Service", description: "Read the terms governing use of KuboFun's Starknet token launch, market discovery and trading services." },
  privacy: { title: "Privacy Policy", description: "Learn what information KuboFun processes, how it is used and what choices are available to users." },
  risk: { title: "Risk Disclosure", description: "Understand the risks of token launches, decentralized trading, smart contracts and digital assets on KuboFun." },
  security: { title: "Security & Audits", description: "Review KuboFun's security practices, contract verification status, audit scope and vulnerability reporting process." },
  "report-bug": { title: "Report a Bug", description: "Report a KuboFun product issue or security concern through the appropriate support channel." },
};
type RouteContext = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: RouteContext): Promise<Metadata> {
  const { slug } = await params;
  const page = LEGAL_PAGES[slug] ?? { title: "Legal & Trust", description: "KuboFun legal information, risk disclosures and security resources." };
  const canonical = `/legal/${encodeURIComponent(slug)}`;
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical },
    openGraph: { title: `${page.title} | KuboFun`, description: page.description, url: `https://kubofun.app${canonical}`, type: "website" },
    twitter: { card: "summary", title: `${page.title} | KuboFun`, description: page.description },
  };
}

export default function LegalLayout({ children }: { children: ReactNode }) { return children; }
