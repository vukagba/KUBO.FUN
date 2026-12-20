import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "./components/WalletProvider";
import AppShell from "./components/AppShell";
import { ThemeProvider } from "./components/ThemeProvider";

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
  applicationName: "KuboFun",
  title: {
    default: "KuboFun",
    template: "%s | KuboFun",
  },
  description: "Launch tokens and trade directly through Ekubo on Starknet Mainnet with KuboFun.",
  openGraph: {
    type: "website",
    url: "https://kubo.fun",
    siteName: "KuboFun",
    title: "KuboFun",
    description: "Launch tokens and trade directly through Ekubo on Starknet Mainnet.",
  },
  twitter: {
    card: "summary",
    title: "KuboFun",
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
        <ThemeProvider>
          <WalletProvider>
            <AppShell>{children}</AppShell>
          </WalletProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
