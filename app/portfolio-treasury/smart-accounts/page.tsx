"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useWallet } from "@/app/components/WalletProvider";
import WalletConnect from "@/app/components/WalletConnect";
import ThemeToggle from "@/app/components/ThemeToggle";
import SmartAccountActions from "../SmartAccountActions";
import { getPortfolioSmartAccountManagerAddress } from "@/lib/portfolio-treasury/client";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
};

const KUBO_TOKEN = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const STRK_TOKEN = KUBO_CHAIN_CONFIG.mainnet.strk;

export default function SmartAccountsPage() {
  const { account } = useWallet();
  const managerAddress = getPortfolioSmartAccountManagerAddress();
  const [tokens, setTokens] = useState<Token[]>([]);

  useEffect(() => {
    let active = true;
    fetch("/api/ekubo/tokens", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Token list unavailable");
        return response.json();
      })
      .then((data) => {
        if (!active) return;
        const rows = Array.isArray(data) ? data : Array.isArray(data?.tokens) ? data.tokens : [];
        const list: Token[] = rows
          .filter((item: any) => typeof item?.address === "string" && /^0x[0-9a-f]+$/i.test(item.address))
          .map((item: any) => ({
            address: item.address,
            name: item.name || "Unknown token",
            symbol: item.symbol || "UNKNOWN",
            decimals: Math.max(0, Math.min(Number(item.decimals ?? 18), 36)),
          }));
        if (!list.some((item) => item.address.toLowerCase() === KUBO_TOKEN.toLowerCase())) {
          list.unshift({ address: KUBO_TOKEN, name: "KuboFun", symbol: "KUBO", decimals: 18 });
        }
        if (!list.some((item) => item.address.toLowerCase() === STRK_TOKEN.toLowerCase())) {
          list.push({ address: STRK_TOKEN, name: "Starknet", symbol: "STRK", decimals: 18 });
        }
        list.sort((a, b) => a.symbol === "KUBO" ? -1 : b.symbol === "KUBO" ? 1 : a.symbol.localeCompare(b.symbol));
        setTokens(list);
      })
      .catch(() => {
        if (active) setTokens([
          { address: KUBO_TOKEN, name: "KuboFun", symbol: "KUBO", decimals: 18 },
          { address: STRK_TOKEN, name: "Starknet", symbol: "STRK", decimals: 18 },
        ]);
      });
    return () => { active = false; };
  }, []);

  return (
    <main className="min-h-screen bg-[#0B1220] px-4 py-6 text-[#F4F0E6] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <Link href="/portfolio-treasury" className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/40 bg-[#C7A45A]/10 p-1">
              <Image src="/kubofun-logo-transparent.png" alt="KuboFun" width={88} height={88} unoptimized className="h-full w-full object-contain" />
            </span>
            <span>
              <span className="block text-sm font-black tracking-wide">KUBOFUN</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#D6B66C]">Portfolio and Treasury Manager</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <WalletConnect />
          </div>
        </header>

        <div className="mb-6">
          <Link href="/portfolio-treasury" className="text-xs text-[#D6B66C] hover:text-[#E5C77E]">← Back to Portfolio and Treasury Manager</Link>
          <h1 className="mt-3 text-2xl font-black sm:text-3xl">Smart Accounts · 24/7 Trading</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
            Every smart account belongs to its user. Its separate encrypted session key can execute only owner-approved Ekubo trades. Token permissions and spending limits are enforced on-chain; the owner can revoke the session and recover funds at any time.
          </p>
        </div>

        {!account?.address ? (
          <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-8 text-center">
            <h2 className="text-lg font-bold">Connect your Starknet owner wallet</h2>
            <p className="mt-2 text-sm text-slate-400">Connecting does not move funds or authorize a session.</p>
          </section>
        ) : !managerAddress ? (
          <section className="rounded-2xl border border-amber-400/20 bg-[#111D30] p-6">
            <h2 className="font-bold text-[#E5C77E]">Smart-account manager not deployed</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              The restricted account contracts and session signer are being prepared on the feature branch. This workspace becomes active only after the new manager is deployed and configured. Existing wallets and balances remain unchanged.
            </p>
          </section>
        ) : (
          <SmartAccountActions tokens={tokens} onConfirmed={() => undefined} />
        )}

        <p className="mt-8 text-[10px] leading-5 text-slate-500">
          No existing child-wallet balances are migrated. Account creation, session authorization, token-policy changes, session revocation and withdrawals require explicit owner-wallet transactions. The KuboFun platform admin cannot withdraw from user child accounts.
        </p>
      </div>
    </main>
  );
}
