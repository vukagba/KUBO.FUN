"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import BrandLogo from "@/app/components/BrandLogo";
import { useWallet } from "@/app/components/WalletProvider";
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

const mainNavigation = [
  ["Home", "/"], ["Explore", "/markets"], ["Swap", "/swap"],
  ["My Trades", "/my-trades"], ["Creator Dashboard", "/creator"], ["Metrics", "/metrics"],
] as const;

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
        const uniqueList = Array.from(new Map(list.map((item) => [item.address.toLowerCase(), item])).values());
        uniqueList.sort((a, b) => a.symbol === "KUBO" ? -1 : b.symbol === "KUBO" ? 1 : a.symbol.localeCompare(b.symbol));
        setTokens(uniqueList);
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
    <div className="portfolio-treasury min-h-screen bg-[#0B1220] text-[#F4F0E6]">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-white/[0.08] bg-[#101A2A]/70 p-5 lg:sticky lg:top-[68px] lg:flex lg:h-[calc(100vh-68px)] lg:overflow-y-auto">
          <Link href="/portfolio-treasury" className="mb-10 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/40 bg-[#C7A45A]/10 p-1">
              <BrandLogo width={96} height={96} className="h-full w-full object-contain" />
            </span>
            <span>
              <span className="block text-sm font-black tracking-wide">KUBOFUN</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#D6B66C]">Portfolio & Treasury</span>
            </span>
          </Link>
          <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">KuboFun</p>
          <nav className="mb-7 flex flex-col gap-1 border-b border-white/[0.08] pb-5">
            {mainNavigation.map(([label, href]) => (
              <Link key={href} href={href} className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-400 transition hover:bg-white/[0.05] hover:text-[#E5C77E]">{label}</Link>
            ))}
          </nav>
          <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Workspace</p>
          <nav className="flex flex-col gap-2">
            <Link href="/portfolio-treasury" className="flex h-12 items-center rounded-xl border border-transparent px-3 text-sm font-semibold text-slate-400 transition hover:border-[#C7A45A]/25 hover:bg-[#C7A45A]/[0.06] hover:text-[#E5C77E]">Portfolio Overview</Link>
            <Link href="/portfolio-treasury/smart-accounts" aria-current="page" className="flex h-12 items-center rounded-xl border border-[#C7A45A]/30 bg-[#C7A45A]/[0.08] px-3 text-sm font-semibold text-[#E5C77E]">Smart Accounts</Link>
          </nav>
          <div className="mt-auto rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <p className="text-xs font-semibold text-white">Powered by Ekubo</p>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">Starknet Mainnet · Independent vault workspace</p>
            <Link href="/" className="mt-4 inline-block text-xs font-semibold text-[#D6B66C] hover:text-white">← Back to KuboFun</Link>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-7 lg:px-10">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#C7A45A]">KuboFun Portfolio & Treasury</p>
              <h1 className="mt-1 text-xl font-bold sm:text-2xl">Multi-Wallet Trading Manager</h1>
              <p className="mt-1 text-xs text-slate-500">Your automated account workspace</p>
            </div>
            <span className="text-xs text-slate-500">Starknet Mainnet</span>
          </header>

          <main className="mx-auto max-w-[1400px] px-4 py-7 sm:px-7 lg:px-10 lg:py-10">
            <nav className="mb-6 flex gap-2 overflow-x-auto pb-1 lg:hidden">
              <Link href="/portfolio-treasury" className="shrink-0 rounded-xl border border-white/[0.08] px-3 py-2.5 text-xs font-semibold text-slate-400">Portfolio Overview</Link>
              <Link href="/portfolio-treasury/smart-accounts" aria-current="page" className="shrink-0 rounded-xl border border-[#C7A45A]/30 bg-[#C7A45A]/[0.08] px-3 py-2.5 text-xs font-semibold text-[#E5C77E]">Smart Accounts</Link>
            </nav>

            <div className="mb-6">
              <h2 className="text-2xl font-black sm:text-3xl">One master wallet. Independent trading wallets.</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
                Create and manage independent child wallets from your connected master wallet. Select multiple wallets to buy or sell separately from their own addresses, review individual balances and transaction history, or sweep a selected token back to your master wallet. Each wallet keeps its own encrypted trade-only session key and owner-controlled on-chain limits.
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
          </main>
        </div>
      </div>
    </div>
  );
}
