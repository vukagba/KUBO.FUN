"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import EkuboSwap from "@/app/components/EkuboSwap";
import { useWallet } from "@/app/components/WalletProvider";
import PortfolioActions from "@/app/portfolio-treasury/PortfolioActions";
import { getPortfolioManagerAddress } from "@/lib/portfolio-treasury/client";
import { readPortfolioOverview, type ChildWallet } from "@/lib/portfolio-treasury/read";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

type TradeToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url?: string | null;
  logoUrl?: string | null;
};

type Mode = "single" | "batch";

const KUBO_TOKEN_ADDRESS = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const STRK_TOKEN_ADDRESS = KUBO_CHAIN_CONFIG.mainnet.strk;

function coreTokens(): TradeToken[] {
  return [
    { address: KUBO_TOKEN_ADDRESS, name: "KuboFun", symbol: "KUBO", decimals: 18, logo_url: "/kubofun-logo-transparent.png" },
    { address: STRK_TOKEN_ADDRESS, name: "Starknet", symbol: "STRK", decimals: 18, logo_url: "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo" },
  ];
}

async function loadTradeTokens(): Promise<TradeToken[]> {
  const response = await fetch("/api/ekubo/tokens", { cache: "no-store" });
  if (!response.ok) throw new Error("The Ekubo token list is temporarily unavailable.");
  const data = await response.json();
  const rows = Array.isArray(data) ? data : Array.isArray(data?.tokens) ? data.tokens : [];
  const byAddress = new Map<string, TradeToken>();
  for (const item of rows) {
    if (
      typeof item?.address !== "string" ||
      !/^0x[0-9a-f]{1,64}$/i.test(item.address) ||
      !Number.isInteger(Number(item?.decimals)) ||
      Number(item.decimals) < 0 ||
      Number(item.decimals) > 36
    ) continue;
    byAddress.set(item.address.toLowerCase(), {
      address: item.address,
      name: item.name || "Unknown token",
      symbol: item.symbol || "UNKNOWN",
      decimals: Number(item.decimals),
      logo_url: item.logo_url || item.logoUrl || null,
    });
  }
  for (const token of coreTokens()) {
    if (!byAddress.has(token.address.toLowerCase())) byAddress.set(token.address.toLowerCase(), token);
  }
  return [...byAddress.values()].sort((a, b) =>
    a.symbol.toUpperCase() === "KUBO" ? -1 : b.symbol.toUpperCase() === "KUBO" ? 1 : a.symbol.localeCompare(b.symbol),
  );
}

export default function SwapPage() {
  const { account } = useWallet();
  const [mode, setMode] = useState<Mode>("single");
  const [tokens, setTokens] = useState<TradeToken[]>([]);
  const [wallets, setWallets] = useState<ChildWallet[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const managerAddress = getPortfolioManagerAddress();

  useEffect(() => {
    if (mode !== "batch") return;
    let active = true;

    if (!account?.address) {
      setWallets([]);
      setError("Connect your Starknet wallet to use Batch Transactions.");
      setLoading(false);
      return () => { active = false; };
    }
    if (!managerAddress) {
      setWallets([]);
      setError("Portfolio Manager is not configured. Existing child wallets cannot be loaded.");
      setLoading(false);
      return () => { active = false; };
    }

    setLoading(true);
    setError("");
    Promise.allSettled([
      loadTradeTokens(),
      readPortfolioOverview(account.address),
    ]).then(([tokenResult, walletResult]) => {
      if (!active) return;
      setTokens(tokenResult.status === "fulfilled" ? tokenResult.value : coreTokens());
      if (tokenResult.status === "rejected") {
        setError("The live token list could not be loaded. KUBO and STRK are available as fallback tokens.");
      }
      if (walletResult.status === "fulfilled") {
        setWallets(walletResult.value.wallets);
        if (walletResult.value.walletErrors.length > 0) {
          setError((current) => current
            ? `${current} Some child-wallet addresses could not be loaded.`
            : "Some child-wallet addresses could not be loaded. Only wallets returned by Starknet are shown.");
        }
      } else {
        setWallets([]);
        setError(walletResult.reason instanceof Error
          ? walletResult.reason.message
          : "Could not load your Portfolio child wallets.");
      }
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [mode, account?.address, managerAddress, refresh]);

  return (
    <>
      <div className="border-b border-white/[0.08] bg-[#101A2A] px-4 py-4 sm:px-8">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C7A45A]">Trade workspace</p>
            <p className="mt-1 text-xs text-slate-400">Choose how you want to execute on Starknet.</p>
          </div>
          <div role="tablist" aria-label="Swap mode" className="flex rounded-xl border border-white/10 bg-[#0B1525] p-1">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "single"}
              onClick={() => setMode("single")}
              className={`rounded-lg px-4 py-2.5 text-xs font-bold transition ${mode === "single" ? "bg-[#C7A45A] text-[#101A2A]" : "text-slate-400 hover:text-white"}`}
            >
              Single swap
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "batch"}
              onClick={() => setMode("batch")}
              className={`rounded-lg px-4 py-2.5 text-xs font-bold transition ${mode === "batch" ? "bg-[#C7A45A] text-[#101A2A]" : "text-slate-400 hover:text-white"}`}
            >
              Batch Transactions
            </button>
          </div>
        </div>
      </div>

      {mode === "single" ? (
        <EkuboSwap />
      ) : (
        <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F3F0E8] sm:px-8">
          <div className="mx-auto max-w-[1120px]">
            <div className="mb-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#D6B66C]">Multi-wallet execution</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">Batch Transactions</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
                Prepare swaps for several Portfolio child wallets, assign a different input amount to each, review every quote and minimum output, then submit the batch in one wallet approval.
              </p>
            </div>

            {loading ? (
              <div className="rounded-2xl border border-white/10 bg-[#202E40] p-6 text-sm text-slate-300">Loading your child wallets and supported tokens…</div>
            ) : !account?.address ? (
              <div className="rounded-2xl border border-white/10 bg-[#202E40] p-6">
                <p className="font-semibold text-white">Connect your wallet</p>
                <p className="mt-2 text-sm text-slate-400">Connect the wallet that owns your Portfolio child wallets to prepare a batch swap.</p>
              </div>
            ) : error && wallets.length === 0 ? (
              <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.06] p-5">
                <p className="text-sm leading-6 text-amber-100">{error}</p>
                <Link href="/portfolio-treasury" className="mt-4 inline-flex rounded-lg border border-[#C7A45A]/30 px-4 py-2.5 text-xs font-bold text-[#E5C77E] hover:bg-[#C7A45A]/10">Open Portfolio & Treasury</Link>
              </div>
            ) : wallets.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#202E40] p-6">
                <p className="font-semibold text-white">No child wallets found</p>
                <p className="mt-2 text-sm text-slate-400">Create or fund child wallets in Portfolio & Treasury, then return here to prepare a batch transaction.</p>
                <Link href="/portfolio-treasury" className="mt-4 inline-flex rounded-lg bg-[#C7A45A] px-4 py-2.5 text-xs font-bold text-[#101A2A]">Open Portfolio & Treasury</Link>
              </div>
            ) : (
              <>
                {error && <p role="status" className="mb-4 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs leading-5 text-amber-100">{error}</p>}
                <PortfolioActions
                  section="Trade"
                  tokens={tokens}
                  wallets={wallets}
                  onConfirmed={() => setRefresh((value) => value + 1)}
                />
              </>
            )}
          </div>
        </main>
      )}
    </>
  );
}
