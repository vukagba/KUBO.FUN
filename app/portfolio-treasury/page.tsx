"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useWallet } from "../components/WalletProvider";
import WalletConnect from "../components/WalletConnect";
import ThemeToggle from "../components/ThemeToggle";
import { getPortfolioManagerAddress } from "@/lib/portfolio-treasury/client";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

const KUBO_TOKEN_ADDRESS = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const STRK_TOKEN_ADDRESS = KUBO_CHAIN_CONFIG.mainnet.strk;
import TokenSelect from "./TokenSelect";
import PortfolioActions from "./PortfolioActions";
import SmartAccountActions from "./SmartAccountActions";
import PortfolioBulkActions from "./PortfolioBulkActions";
import PortfolioActivity from "./PortfolioActivity";
import {
  readPortfolioOverview,
  readChildTokenBalance,
  type PortfolioOverview,
} from "@/lib/portfolio-treasury/read";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
  logo_url?: string | null;
  logoUrl?: string | null;
};

type Section = "Overview" | "Deposit" | "Withdraw" | "Trade" | "Sweep" | "Distribute" | "Activity";

const sections: Section[] = ["Overview", "Deposit", "Withdraw", "Trade", "Sweep", "Distribute", "Activity"];

const mainNavigation = [
  ["Home", "/"], ["Explore", "/markets"], ["Swap", "/swap"],
  ["My Trades", "/my-trades"], ["Creator Dashboard", "/creator"], ["Metrics", "/metrics"],
] as const;

function shortAddress(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value;
}

function NavIcon({ section }: { section: Section }) {
  const paths: Record<Section, string> = {
    Overview: "M3 3h8v8H3z M13 3h8v5h-8z M13 10h8v11h-8z M3 13h8v8H3z",
    Deposit: "M12 3v13m-5-5 5 5 5-5M4 20h16",
    Withdraw: "M12 21V8m-5 5 5-5 5 5M4 4h16",
    Trade: "M4 7h15l-4-4m5 14H5l4 4",
    Sweep: "M4 12h16m-6-6 6 6-6 6M4 5v14",
    Distribute: "M12 3v18m-7-7 7 7 7-7M5 7h14",
    Activity: "M4 19V5m0 14h16M7 14l4-4 3 3 5-7",
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d={paths[section]} />
    </svg>
  );
}

export default function PortfolioTreasuryPage() {
  const { account } = useWallet();
  const [section, setSection] = useState<Section>("Overview");
  const [tokens, setTokens] = useState<Token[]>([]);
  const [selectedToken, setSelectedToken] = useState("");
  const [tokenLoading, setTokenLoading] = useState(true);
  const [portfolio, setPortfolio] = useState<PortfolioOverview | null>(null);
  const [childBalances, setChildBalances] = useState<Record<number, bigint>>({});
  const [coreBalances, setCoreBalances] = useState<Record<number, { kubo: bigint | null; strk: bigint | null }>>({});
  const [mainWalletBalances, setMainWalletBalances] = useState<Record<string, bigint | null>>({});
  const [portfolioLoading, setPortfolioLoading] = useState(false);
  const [portfolioError, setPortfolioError] = useState("");
  const [portfolioRefresh, setPortfolioRefresh] = useState(0);
  const [detailWallet, setDetailWallet] = useState<PortfolioOverview["wallets"][number] | null>(null);
  const [copiedWalletAddress, setCopiedWalletAddress] = useState("");
  const [actionWalletId, setActionWalletId] = useState("");
  const managerAddress = getPortfolioManagerAddress();

  async function copyWalletAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopiedWalletAddress(address);
    } catch {
      setCopiedWalletAddress("");
      setPortfolioError("Could not copy the address. Please copy it directly from the wallet details.");
    }
  }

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
        const valid = rows
          .filter((item: any) => typeof item?.address === "string" && /^0x[0-9a-f]+$/i.test(item.address))
          .map((item: any) => ({
            address: item.address,
            name: item.name || "Unknown token",
            symbol: item.symbol || "UNKNOWN",
            decimals: Number(item.decimals ?? 18),
            logo_url: item.logo_url || item.logoUrl || (String(item.symbol || "").toUpperCase() === "KUBO" ? "/kubofun-logo-transparent.png" : String(item.symbol || "").toUpperCase() === "STRK" ? "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo" : null),
          })) as Token[];
        const withCoreTokens = [...valid];
        if (!withCoreTokens.some((token) => token.address.toLowerCase() === KUBO_TOKEN_ADDRESS.toLowerCase())) {
          withCoreTokens.push({ address: KUBO_TOKEN_ADDRESS, name: "KuboFun", symbol: "KUBO", decimals: 18, logo_url: "/kubofun-logo-transparent.png" });
        }
        if (!withCoreTokens.some((token) => token.address.toLowerCase() === STRK_TOKEN_ADDRESS.toLowerCase())) {
          withCoreTokens.push({ address: STRK_TOKEN_ADDRESS, name: "Starknet", symbol: "STRK", decimals: 18, logo_url: "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo" });
        }
        withCoreTokens.sort((a, b) => a.symbol.toUpperCase() === "KUBO" ? -1 : b.symbol.toUpperCase() === "KUBO" ? 1 : a.symbol.localeCompare(b.symbol));
        setTokens(withCoreTokens);
        const featured = withCoreTokens.find((token) => token.symbol.toUpperCase() === "KUBO");
        setSelectedToken(featured?.address ?? KUBO_TOKEN_ADDRESS);
      })
      .catch(() => {
        if (active) {
          setTokens([
            { address: KUBO_TOKEN_ADDRESS, name: "KuboFun", symbol: "KUBO", decimals: 18, logo_url: "/kubofun-logo-transparent.png" },
            { address: STRK_TOKEN_ADDRESS, name: "Starknet", symbol: "STRK", decimals: 18, logo_url: "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo" },
          ]);
          setSelectedToken(KUBO_TOKEN_ADDRESS);
        }
      })
      .finally(() => {
        if (active) setTokenLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setMainWalletBalances({});
    if (!account?.address || tokens.length === 0) return () => { active = false; };

    const loadMainWalletBalances = async () => {
      const results: Record<string, bigint | null> = {};
      // Keep RPC calls in small batches and isolate unsupported token read failures.
      for (let offset = 0; offset < tokens.length; offset += 8) {
        const batch = await Promise.all(
          tokens.slice(offset, offset + 8).map(async (token) => {
            try {
              const balance = await readChildTokenBalance(account.address, token.address);
              return [token.address.toLowerCase(), balance] as const;
            } catch {
              return [token.address.toLowerCase(), null] as const;
            }
          }),
        );
        for (const [address, balance] of batch) results[address] = balance;
        if (!active) return;
      }
      if (active) setMainWalletBalances(results);
    };

    void loadMainWalletBalances();
    return () => { active = false; };
  }, [account?.address, tokens, portfolioRefresh]);

    const selected = useMemo(
    () => tokens.find((token) => token.address === selectedToken) || null,
    [tokens, selectedToken],
  );


  useEffect(() => {
    let active = true;

    setPortfolio(null);
    setChildBalances({});
    setCoreBalances({});
    setPortfolioError("");

    if (!account?.address || !managerAddress) {
      setPortfolioLoading(false);
      return () => { active = false; };
    }

    setPortfolioLoading(true);

    readPortfolioOverview(account.address, (overview) => {
      if (active) setPortfolio(overview);
    })
      .then(async (overview) => {
        if (!active) return;
        setPortfolio(overview);

        const balances: Record<number, bigint> = {};
        const core: Record<number, { kubo: bigint | null; strk: bigint | null }> = {};

        // Read the two core balances once; reuse one when it is also selected.
        const kuboKey = BigInt(KUBO_TOKEN_ADDRESS).toString(16);
        const strkKey = BigInt(STRK_TOKEN_ADDRESS).toString(16);
        const selectedKey = selected ? BigInt(selected.address).toString(16) : null;

        for (let offset = 0; offset < overview.wallets.length; offset += 4) {
          const batch = await Promise.all(
            overview.wallets.slice(offset, offset + 4).map(async (wallet) => {
              const [kuboResult, strkResult, selectedResult] = await Promise.allSettled([
                readChildTokenBalance(wallet.address, KUBO_TOKEN_ADDRESS),
                readChildTokenBalance(wallet.address, STRK_TOKEN_ADDRESS),
                selected && selectedKey !== kuboKey && selectedKey !== strkKey
                  ? readChildTokenBalance(wallet.address, selected.address)
                  : Promise.resolve(null),
              ]);
              const kubo = kuboResult.status === "fulfilled" ? kuboResult.value : null;
              const strk = strkResult.status === "fulfilled" ? strkResult.value : null;
              const balance = selectedKey === kuboKey
                ? kubo
                : selectedKey === strkKey
                  ? strk
                  : selectedResult.status === "fulfilled"
                    ? selectedResult.value
                    : null;

              return { id: wallet.id, balance, kubo, strk };
            }),
          );

          for (const result of batch) {
            if (result.balance !== null) balances[result.id] = result.balance;
            core[result.id] = { kubo: result.kubo, strk: result.strk };
          }

          if (!active) return;
        }

        if (active) {
          setChildBalances(balances);
          setCoreBalances(core);
        }
      })
      .catch((error) => {
        if (active) {
          setPortfolioError(
            error instanceof Error
              ? error.message
              : "Could not load Portfolio Manager data.",
          );
        }
      })
      .finally(() => {
        if (active) setPortfolioLoading(false);
      });

    return () => { active = false; };
  }, [account?.address, managerAddress, selected?.address, portfolioRefresh]);

  function formatTokenAmount(raw: bigint, decimals = 18) {
    const scale = 10n ** BigInt(Math.max(0, Math.min(decimals, 36)));
    const whole = raw / scale;
    const fraction = raw % scale;
    const fractionText = fraction
      .toString()
      .padStart(Number(BigInt(Math.max(0, Math.min(decimals, 36)))), "0")
      .slice(0, 6)
      .replace(/0+$/, "");
    return fractionText ? `${whole.toLocaleString()}.${fractionText}` : whole.toLocaleString();
  }

  function formatFullTokenAmount(raw: bigint, decimals = 18) {
    const safeDecimals = Math.max(0, Math.min(decimals, 36));
    const scale = 10n ** BigInt(safeDecimals);
    const whole = raw / scale;
    const fraction = safeDecimals > 0
      ? (raw % scale).toString().padStart(safeDecimals, "0").replace(/0+$/, "")
      : "";
    return fraction ? `${whole.toLocaleString()}.${fraction}` : whole.toLocaleString();
  }

  const mainWalletTokenRows = tokens
    .filter((token) => {
      const address = token.address.toLowerCase();
      const balance = mainWalletBalances[address];
      return address === KUBO_TOKEN_ADDRESS.toLowerCase() ||
        address === STRK_TOKEN_ADDRESS.toLowerCase() ||
        (balance !== null && balance !== undefined && balance > 0n);
    })
    .sort((a, b) => {
      const rank = (token: Token) => token.address.toLowerCase() === KUBO_TOKEN_ADDRESS.toLowerCase()
        ? 0 : token.address.toLowerCase() === STRK_TOKEN_ADDRESS.toLowerCase() ? 1 : 2;
      return rank(a) - rank(b) || a.symbol.localeCompare(b.symbol);
    });

    const totalSelectedBalance = Object.values(childBalances).reduce(
    (total, balance) => total + balance,
    0n,
  );
  const totalKuboBalance = Object.values(coreBalances).reduce((total, balance) => total + (balance.kubo ?? 0n), 0n);
  const totalStrkBalance = Object.values(coreBalances).reduce((total, balance) => total + (balance.strk ?? 0n), 0n);

  return (
    <div className="portfolio-treasury min-h-screen bg-[#0B1220] text-[#F4F0E6]">
      <div className="flex min-h-screen">
        <aside className="hidden w-[250px] shrink-0 flex-col border-r border-white/[0.08] bg-[#0D192A] px-5 py-7 lg:flex">
          <Link href="/portfolio-treasury" className="mb-10 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/40 bg-[#C7A45A]/10 p-1"><Image src="/kubofun-logo-transparent.png" alt="KuboFun" width={88} height={88} unoptimized className="h-full w-full object-contain" /></span>
            <span>
              <span className="block text-sm font-black tracking-wide">KUBOFUN</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#D6B66C]">Portfolio & Treasury</span>
            </span>
          </Link>

          <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">KuboFun</p>
          <nav className="mb-7 flex flex-col gap-1 border-b border-white/[0.08] pb-5">
            {mainNavigation.map(([label, href]) => <Link key={href} href={href} className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-400 transition hover:bg-white/[0.05] hover:text-[#E5C77E]">{label}</Link>)}
          </nav>
          <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Workspace</p>
          <Link href="/portfolio-treasury/smart-accounts" className="mb-3 flex h-12 items-center rounded-xl border border-[#C7A45A]/25 bg-[#C7A45A]/[0.06] px-3 text-sm font-semibold text-[#E5C77E] hover:bg-[#C7A45A]/10">Smart Accounts</Link>
          <nav className="flex flex-col gap-2">
            {sections.map((item) => (
              <button key={item} onClick={() => setSection(item)} aria-current={section === item ? "page" : undefined} data-pt-nav-active={section === item ? "true" : "false"}
                className={`flex h-12 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold transition ${
                  section === item
                    ? "border border-[#C7A45A]/25 bg-[#C7A45A]/10 text-[#E5C77E]"
                    : "border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-white"
                }`}>
                <NavIcon section={item} />
                {item}
              </button>
            ))}
          </nav>

          <div className="mt-auto rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <p className="text-xs font-semibold text-white">Powered by Ekubo</p>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">Starknet Mainnet · Independent vault workspace</p>
            <Link href="/" className="mt-4 inline-block text-xs font-semibold text-[#D6B66C] hover:text-white">← Back to KuboFun</Link>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-7 lg:px-10">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/40 bg-[#C7A45A]/10 p-1">
                <Image src="/kubofun-logo-transparent.png" alt="KuboFun" width={80} height={80} unoptimized className="h-full w-full object-contain" />
              </span>
              <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#C7A45A] lg:hidden">KuboFun Portfolio & Treasury</p>
              <h1 className="text-lg font-bold sm:text-xl">{section}</h1>
              <p className="mt-0.5 text-xs text-slate-500">Your independent Starknet vault workspace</p>
              </div>
            </div>
            <div className="flex items-center gap-2"><ThemeToggle /><WalletConnect /></div>
          </header>

          <main className="mx-auto max-w-[1400px] px-4 py-7 sm:px-7 lg:px-10 lg:py-10">
            <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#C7A45A]">Portfolio and Treasury Manager</p>
                <h2 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Your assets. Your control.</h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                  A dedicated space to deposit, manage and trade tokens through Ekubo.
                  Your vault balance will be isolated to your connected wallet.
                </p>
              </div>
              <div className="rounded-xl border border-[#C7A45A]/25 bg-[#C7A45A]/[0.07] px-4 py-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#C7A45A]">Service fee</p>
                <p className="mt-1 text-xl font-bold">0.5%</p>
                <p className="text-[10px] text-slate-500">Per buy and sell</p>
              </div>
            </div>

            <nav className="mb-6 flex gap-2 overflow-x-auto pb-1 lg:hidden">{mainNavigation.map(([label, href]) => <Link key={href} href={href} className="shrink-0 rounded-xl border border-white/[0.08] px-3 py-2.5 text-xs font-semibold text-slate-400 hover:border-[#C7A45A]/40 hover:text-[#E5C77E]">{label}</Link>)}<Link href="/portfolio-treasury/smart-accounts" className="shrink-0 rounded-xl border border-[#C7A45A]/30 px-3 py-2.5 text-xs font-semibold text-[#E5C77E]">Smart Accounts</Link></nav>
            <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
              {sections.map((item) => (
                <button key={item} onClick={() => setSection(item)} aria-current={section === item ? "page" : undefined} data-pt-nav-active={section === item ? "true" : "false"}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-xs font-semibold transition sm:text-sm ${
                    section === item
                      ? "border-[#C7A45A]/40 bg-[#C7A45A]/10 text-[#E5C77E]"
                      : "border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/20 hover:text-white"
                  }`}>
                  <NavIcon section={item} />
                  {item}
                </button>
              ))}
            </div>

            {!account?.address ? (
              <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-8 text-center sm:p-12">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#C7A45A]/30 bg-[#C7A45A]/10 text-2xl text-[#D6B66C]">◇</div>
                <h3 className="mt-5 text-xl font-bold">Connect your Starknet wallet</h3>
                <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-400">
                  Connect your wallet to open your private vault workspace. No funds move just by connecting.
                </p>
                <p className="mt-4 text-xs text-slate-500">Use the wallet button in the top-right corner.</p>
              </section>
            ) : (
              <>
                <section className="mb-6 rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Connected account</p>
                      <p className="mt-2 font-mono text-sm text-white">{shortAddress(account.address)}</p>
                    </div>
                    <span className="rounded-full border border-emerald-500/20 bg-emerald-500/[0.08] px-3 py-1.5 text-[10px] font-semibold text-emerald-300">Wallet connected</span>
                  </div>
                </section>

                <section className="mb-6 rounded-2xl border border-[#C7A45A]/25 bg-[#111D30] p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#D6B66C]">Main wallet balances</p>
                      <p className="mt-1 text-xs text-slate-400">Tokens held directly by your connected wallet, separate from child-wallet funds.</p>
                    </div>
                    <span className="text-[10px] font-semibold text-slate-500">{tokenLoading ? "Loading supported tokens…" : `${mainWalletTokenRows.length} assets shown`}</span>
                  </div>
                  {tokenLoading || (Object.keys(mainWalletBalances).length === 0 && tokens.length > 0) ? (
                    <p className="mt-4 text-sm text-slate-400">Loading main wallet balances…</p>
                  ) : (
                    <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {mainWalletTokenRows.map((token) => {
                        const balance = mainWalletBalances[token.address.toLowerCase()];
                        return (
                          <div key={token.address} className="rounded-xl border border-white/[0.08] bg-[#0B1525] p-4">
                            <div className="flex items-center gap-3">
                              <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-[#17263A] text-xs font-bold text-[#E5C77E]">
                                <span>{token.symbol.slice(0, 3)}</span>
                                {(token.logo_url || token.logoUrl) && <img src={token.logo_url || token.logoUrl || ""} alt={`${token.symbol} logo`} loading="lazy" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-white">{token.symbol}</p>
                                <p className="text-[10px] text-slate-500">{token.name}</p>
                              </div>
                            </div>
                            <p className="mt-3 break-all text-lg font-bold tracking-tight text-[#E5C77E]">
                              {balance === null || balance === undefined ? "Balance unavailable" : formatFullTokenAmount(balance, token.decimals)}
                            </p>
                            <p className="mt-1 text-[10px] text-slate-500">Main wallet · {shortAddress(token.address)}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {!tokenLoading && mainWalletTokenRows.length === 0 && (
                    <p className="mt-4 text-sm text-slate-400">No non-zero supported token balances found. KUBO and STRK will still appear when their balance reads finish.</p>
                  )}
                </section>

                <div className="mb-5 grid gap-3 sm:grid-cols-2">
                  <section className="rounded-2xl border border-[#C7A45A]/25 bg-gradient-to-br from-[#1B2A3F] to-[#101A2A] p-5 shadow-lg shadow-black/10">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#D6B66C]">Total KUBO across child wallets</p>
                    <p className="mt-3 text-2xl font-extrabold tracking-tight text-white">{portfolioLoading ? "Loading…" : `${formatTokenAmount(totalKuboBalance, 18)} KUBO`}</p>
                    <p className="mt-1 text-xs text-slate-400">Your featured KuboFun token</p>
                  </section>
                  <section className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#17263A] to-[#101A2A] p-5 shadow-lg shadow-black/10">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Total STRK across child wallets</p>
                    <p className="mt-3 text-2xl font-extrabold tracking-tight text-white">{portfolioLoading ? "Loading…" : `${formatTokenAmount(totalStrkBalance, 18)} STRK`}</p>
                    <p className="mt-1 text-xs text-slate-400">Starknet network token</p>
                  </section>
                </div>

                <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
                  <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-400">Vault balance</p>
                        <p className="mt-2 text-3xl font-bold tracking-tight">
                          {portfolioLoading
                            ? "Loading..."
                            : portfolio && selected
                              ? `${formatTokenAmount(totalSelectedBalance, selected.decimals)} ${selected.symbol}`
                              : "—"}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {selected
                            ? `Combined ${selected.symbol} balance across your child wallets.`
                            : "Choose a token to view child-wallet balances."}
                        </p>
                      </div>
                      <span className="rounded-xl border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-[10px] font-semibold text-amber-200">
                        {managerAddress ? "Manager configured" : "Awaiting deployment"}
                      </span>
                    </div>
                    <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <button onClick={() => setSection("Deposit")} className="rounded-xl bg-[#C7A45A] px-4 py-3 text-sm font-bold text-[#101A2A]">Deposit</button>
                      <button onClick={() => setSection("Withdraw")} className="rounded-xl border border-white/10 px-4 py-3 text-sm font-bold text-white">Withdraw</button>
                      <button onClick={() => setSection("Sweep")} className="rounded-xl border border-[#C7A45A]/30 px-4 py-3 text-sm font-bold text-[#E5C77E]">Sweep</button>
                      <button onClick={() => setSection("Distribute")} className="rounded-xl border border-[#C7A45A]/30 px-4 py-3 text-sm font-bold text-[#E5C77E]">Distribute</button>
                    </div>
                  </section>

                  <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
                    <p className="text-xs font-semibold text-slate-400">Featured token</p>
                    <div className="mt-4 flex items-center gap-3">
                      <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border border-[#C7A45A]/30 bg-[#C7A45A]/15 p-1"><Image src="/kubofun-logo-transparent.png" alt="KUBO" width={88} height={88} unoptimized className="h-full w-full object-contain" /></span>
                      <div>
                        <p className="font-bold">KUBO</p>
                        <p className="text-xs text-slate-500">Default token</p>
                      </div>
                    </div>
                    <div className="mt-5">
                      <TokenSelect tokens={tokens} value={selectedToken} onChange={setSelectedToken} label="Choose a supported token" disabled={tokenLoading} placeholder={tokenLoading ? "Loading tokens..." : "Choose a token"} />
                    </div>
                    {selected && <p className="mt-2 break-all text-[10px] text-slate-500">{selected.address}</p>}
                    <p className="mt-3 text-[11px] leading-5 text-slate-500">Only tokens with a supported Ekubo route and compatible token contract can be traded.</p>
                  </section>
                </div>

                {section === "Deposit" || section === "Withdraw" || section === "Sweep" || section === "Distribute" ? (
                  <PortfolioBulkActions
                    section={section}
                    tokens={tokens}
                    wallets={portfolio?.wallets ?? []}
                    onConfirmed={() => setPortfolioRefresh((value) => value + 1)}
                  />
                ) : (
                  <PortfolioActions
                    section={section}
                    tokens={tokens}
                    wallets={portfolio?.wallets ?? []}
                    preferredWalletId={actionWalletId}
                    onConfirmed={() => setPortfolioRefresh((value) => value + 1)}
                  />
                )}

                {section === "Overview" ? (
                  <SmartAccountActions
                    tokens={tokens}
                    onConfirmed={() => setPortfolioRefresh((value) => value + 1)}
                  />
                ) : null}

                <section className="mt-5 rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-bold">{section === "Overview" ? "Your vault workspace" : section}</h3>
                      <p className="mt-1 text-xs text-slate-500">
                        {portfolio
                          ? `${portfolio.walletCount} child wallet${portfolio.walletCount === 1 ? "" : "s"} registered.`
                          : managerAddress
                            ? "Waiting for Portfolio Manager data."
                            : "The Portfolio Manager contract has not been deployed or configured."}
                      </p>
                    </div>
                    <span className={`rounded-full border px-3 py-1.5 text-[10px] font-semibold ${
                      portfolioError
                        ? "border-red-400/20 bg-red-400/[0.07] text-red-200"
                        : portfolioLoading
                          ? "border-amber-400/20 bg-amber-400/[0.07] text-amber-200"
                          : "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200"
                    }`}>
                      {portfolioError ? "Data unavailable" : portfolioLoading ? "Refreshing on-chain data" : portfolio ? "On-chain data loaded" : "Waiting for data"}
                    </span>
                  </div>

                  {portfolioError && (
                    <p className="mt-4 rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-xs leading-5 text-red-200">
                      Could not load on-chain data: {portfolioError}
                    </p>
                  )}

                  {portfolio && (
                    <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold">Your child wallets</p>
                          <p className="mt-1 text-xs text-slate-500">
                            {account?.address.toLowerCase() === "0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066"
                              ? "Admin account: exempt from the KUBO holding requirement and wallet creation limit."
                              : portfolio.eligible
                                ? "Your 1M KUBO holding requirement is met. All your wallet tiers can trade."
                                : "Wallets 1–3 can always trade. Wallets 4–100 require at least 1M KUBO in your main wallet."}
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-[#D6B66C]">
                          {account?.address.toLowerCase() === "0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066"
                            ? `${portfolio.walletCount} wallets · Admin`
                            : `${portfolio.walletCount} / 100`}
                        </span>
                      </div>

                      {portfolio.wallets.length === 0 ? (
                        <p className="mt-4 text-xs text-slate-500">
                          {portfolio.walletCount > 0
                            ? "Wallets are registered, but their addresses have not loaded yet."
                            : "No child wallets have been created yet."}
                        </p>
                      ) : (
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          {portfolio.wallets.map((wallet) => (
                            <article key={wallet.id} className="rounded-xl border border-white/[0.08] bg-[#0B1525] p-4 transition hover:border-[#C7A45A]/40">
                              <button
                                type="button"
                                onClick={() => setDetailWallet(wallet)}
                                className="flex w-full items-center justify-between gap-3 text-left"
                                aria-label={`View Wallet ${wallet.id} details`}
                              >
                                <span className="text-sm font-semibold text-white">Wallet {wallet.id}</span>
                                <span className="text-right text-[11px] font-semibold leading-5 text-[#D6B66C]">
                                  {coreBalances[wallet.id]?.kubo !== null && coreBalances[wallet.id]?.kubo !== undefined
                                    ? `${formatTokenAmount(coreBalances[wallet.id].kubo!, 18)} KUBO`
                                    : "KUBO —"}
                                  <span className="block text-slate-400">
                                    {coreBalances[wallet.id]?.strk !== null && coreBalances[wallet.id]?.strk !== undefined
                                      ? `${formatTokenAmount(coreBalances[wallet.id].strk!, 18)} STRK`
                                      : "STRK —"}
                                  </span>
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setDetailWallet(wallet)}
                                className="mt-3 block w-full break-all text-left font-mono text-[11px] leading-5 text-slate-400 hover:text-[#E5C77E]"
                                title="Open wallet details"
                              >
                                {wallet.address}
                              </button>
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => void copyWalletAddress(wallet.address)}
                                  className="rounded-lg border border-[#C7A45A]/25 px-3 py-2 text-xs font-semibold text-[#E5C77E] hover:bg-[#C7A45A]/10"
                                >
                                  {copiedWalletAddress === wallet.address ? "Copied" : "Copy address"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDetailWallet(wallet)}
                                  className="text-xs font-semibold text-slate-400 hover:text-white"
                                >
                                  View details →
                                </button>
                              </div>
                            </article>
                          ))}
                        </div>
                      )}
                      {portfolio.walletErrors.length > 0 && (
                        <p className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs leading-5 text-amber-200">
                          Some wallet addresses could not be loaded. The wallets that loaded are still shown.
                          {portfolio.walletErrors.map((message) => (
                            <span key={message} className="mt-1 block">{message}</span>
                          ))}
                        </p>
                      )}
                    </div>
                  )}

                  {detailWallet && (
                    <div className="mt-5 rounded-2xl border border-[#C7A45A]/30 bg-[#0B1525] p-5 sm:p-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#C7A45A]">Wallet details</p>
                          <h4 className="mt-1 text-lg font-bold text-white">Wallet {detailWallet.id}</h4>
                          <p className="mt-1 text-xs text-slate-400">Your child wallet on Starknet Mainnet</p>
                        </div>
                        <button type="button" onClick={() => setDetailWallet(null)} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-slate-300 hover:border-[#C7A45A]/40">Close</button>
                      </div>
                      <p className="mt-4 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Full wallet address</p>
                      <p className="mt-2 break-all rounded-xl border border-white/[0.08] bg-[#101A2A] p-3 font-mono text-xs leading-6 text-white">{detailWallet.address}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void copyWalletAddress(detailWallet.address)} className="rounded-lg bg-[#C7A45A] px-4 py-2.5 text-xs font-bold text-[#101A2A]">
                          {copiedWalletAddress === detailWallet.address ? "Address copied" : "Copy full address"}
                        </button>
                        <a href={`https://voyager.online/contract/${detailWallet.address}`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/10 px-4 py-2.5 text-xs font-semibold text-[#E5C77E] hover:border-[#C7A45A]/40">
                          View on Voyager ↗
                        </a>
                      </div>
                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        <div className="rounded-xl border border-white/[0.07] p-3">
                          <p className="text-[10px] uppercase tracking-wider text-slate-500">Wallet token balances</p>
                          <p className="mt-2 text-lg font-bold text-white">
                            {coreBalances[detailWallet.id]?.kubo !== null && coreBalances[detailWallet.id]?.kubo !== undefined
                              ? `${formatTokenAmount(coreBalances[detailWallet.id].kubo!, 18)} KUBO`
                              : "KUBO balance unavailable"}
                          </p>
                          <p className="mt-1 text-sm font-semibold text-slate-300">
                            {coreBalances[detailWallet.id]?.strk !== null && coreBalances[detailWallet.id]?.strk !== undefined
                              ? `${formatTokenAmount(coreBalances[detailWallet.id].strk!, 18)} STRK`
                              : "STRK balance unavailable"}
                          </p>
                          {selected && selected.address !== KUBO_TOKEN_ADDRESS && selected.address !== STRK_TOKEN_ADDRESS && (
                            <p className="mt-2 text-xs text-slate-400">
                              {childBalances[detailWallet.id] !== undefined
                                ? `${formatTokenAmount(childBalances[detailWallet.id], selected.decimals)} ${selected.symbol}`
                                : `${selected.symbol} balance unavailable`}
                            </p>
                          )}
                        </div>
                        <div className="rounded-xl border border-white/[0.07] p-3">
                          <p className="text-[10px] uppercase tracking-wider text-slate-500">Wallet access</p>
                          <p className="mt-2 text-sm font-semibold text-emerald-300">Controlled by your connected account</p>
                          <p className="mt-1 text-xs leading-5 text-slate-500">Transactions require approval from your connected Starknet wallet.</p>
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {(["Deposit", "Withdraw", "Trade"] as const).map((nextSection) => (
                          <button
                            key={nextSection}
                            type="button"
                            onClick={() => {
                              setActionWalletId(String(detailWallet.id));
                              setSection(nextSection);
                              setDetailWallet(null);
                            }}
                            className="rounded-lg border border-[#C7A45A]/25 px-3 py-2 text-xs font-semibold text-[#E5C77E] hover:bg-[#C7A45A]/10"
                          >
                            {nextSection} from this wallet
                          </button>
                        ))}
                      </div>
                      <div className="mt-5 border-t border-white/[0.08] pt-4">
                        <PortfolioActivity owner={account.address} walletId={detailWallet.id} />
                      </div>
                    </div>
                  )}

                  <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    {[
                      ["Private balances", "Each wallet will have its own token balances."],
                      ["Ekubo trading", "Trades will use only your own deposited balance."],
                      ["Transaction history", "Deposits, withdrawals, buys and sells will be recorded."],
                    ].map(([title, description]) => (
                      <div key={title} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                        <p className="text-sm font-semibold">{title}</p>
                        <p className="mt-2 text-xs leading-5 text-slate-500">{description}</p>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
