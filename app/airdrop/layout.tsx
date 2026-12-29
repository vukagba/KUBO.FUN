import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Token Airdrop",
  description: "Prepare Starknet token distributions with KuboFun.",
  alternates: { canonical: "/airdrop" },
  robots: { index: false, follow: false },
};
export default function AirdropLayout({ children }: { children: React.ReactNode }) { return children; }