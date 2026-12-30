import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Manrope } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "./components/WalletProvider";
import AppShell from "./components/AppShell";
import { ThemeProvider } from "./components/ThemeProvider";

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://kubofun.app"),
  applicationName: "KuboFun",
  title: {
    default: "KuboFun — Starknet Token Launchpad & Markets",
    template: "%s | KuboFun",
  },
  description: "Launch tokens, discover Starknet markets and trade through Ekubo liquidity on Starknet Mainnet. KuboFun also features a live TWAP integration with AVNU.",
  openGraph: {
    type: "website",
    siteName: "KuboFun",
    title: "KuboFun — Starknet Token Launchpad & Markets",
    description: "Launch tokens, discover Starknet markets and trade through Ekubo liquidity on Starknet Mainnet. KuboFun also features a live TWAP integration with AVNU.",
  },
  twitter: {
    card: "summary_large_image",
    title: "KuboFun — Starknet Token Launchpad & Markets",
    description: "Launch tokens, discover Starknet markets and trade through Ekubo liquidity on Starknet Mainnet. KuboFun also features a live TWAP integration with AVNU.",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${manrope.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          <WalletProvider>
            <AppShell>{children}</AppShell>
          </WalletProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
