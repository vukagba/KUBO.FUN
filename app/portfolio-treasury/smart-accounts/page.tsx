"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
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
        <aside className="hidden w-72 shrink-0 flex-col border-r border-white/[0.08] bg-[#101A2A]/70 p-5 lg:sticky lg:top-[68px] lg:flex lg:h-[calc(100vh-68px)] lg:overflow-y-auto">
          <Link href="/portfolio-treasury" className="mb-8 flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/40 p-0.5"><img src="/kubofun-logo-clear.png" alt="KuboFun logo" className="h-full w-full object-contain" /></span>
            <span>
              <span className="block text-base font-black tracking-wide">KUBOFUN</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#D6B66C]">Portfolio & Treasury</span>
            </span>
          </Link>
          <p className="mb-4 px-3 text-xs font-bold uppercase tracking-[0.2em] text-slate-500">Workspace</p>
          <nav className="flex flex-col gap-3">
            <Link href="/portfolio-treasury" className="flex min-h-14 items-center rounded-xl border border-transparent px-4 py-3 text-base font-semibold text-slate-400 transition hover:border-[#C7A45A]/25 hover:bg-[#C7A45A]/[0.06] hover:text-[#E5C77E]">Portfolio Overview</Link>
            <Link href="/portfolio-treasury/smart-accounts" aria-current="page" className="flex min-h-14 items-center rounded-xl border border-[#C7A45A]/30 bg-[#C7A45A]/[0.08] px-4 py-3 text-base font-bold text-[#E5C77E]">Smart Accounts</Link>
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
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#C7A45A]">KuboFun Portfolio & Treasury</p>
              <h1 className="mt-1 text-2xl font-bold sm:text-3xl">Smart Accounts</h1>
              <p className="mt-1 text-sm text-slate-500">Your automated account workspace</p>
            </div>
            <span className="text-sm text-slate-500">Starknet Mainnet</span>
          </header>

          <main className="mx-auto max-w-[1400px] px-4 py-7 sm:px-7 lg:px-10 lg:py-10">
            <nav className="mb-6 flex gap-2 overflow-x-auto pb-1 lg:hidden">
              <Link href="/portfolio-treasury" className="shrink-0 rounded-xl border border-white/[0.08] px-3 py-2.5 text-xs font-semibold text-slate-400">Portfolio Overview</Link>
              <Link href="/portfolio-treasury/smart-accounts" aria-current="page" className="shrink-0 rounded-xl border border-[#C7A45A]/30 bg-[#C7A45A]/[0.08] px-3 py-2.5 text-xs font-semibold text-[#E5C77E]">Smart Accounts</Link>
            </nav>

            <div className="mb-6">
              <h2 className="text-3xl font-black sm:text-4xl">Your smart accounts</h2>
              <p className="mt-3 max-w-4xl text-base leading-7 text-slate-400">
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

            <p className="mt-8 text-sm leading-6 text-slate-500">
              No existing child-wallet balances are migrated. Account creation, session authorization, token-policy changes, session revocation and withdrawals require explicit owner-wallet transactions. The KuboFun platform admin cannot withdraw from user child accounts.
            </p>
          </main>
        </div>
      </div>
    </div>
  );
}
