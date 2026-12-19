import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "./components/WalletProvider";
import AppShell from "./components/AppShell";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://kubo.fun"),
  applicationName: "Kubo.fun",
  title: {
    default: "Kubo.fun",
    template: "%s | Kubo.fun",
  },
  description: "Launch tokens and trade directly through Ekubo on Starknet Mainnet with Kubo.fun.",
  openGraph: {
    type: "website",
    url: "https://kubo.fun",
    siteName: "Kubo.fun",
    title: "Kubo.fun",
    description: "Launch tokens and trade directly through Ekubo on Starknet Mainnet.",
  },
  twitter: {
    card: "summary",
    title: "Kubo.fun",
    description: "Launch tokens and trade directly through Ekubo on Starknet Mainnet.",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <WalletProvider>
          <AppShell>{children}</AppShell>
        </WalletProvider>
      </body>
    </html>
  );
}
