"use client";

import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import WalletConnect from "./WalletConnect";
import ThemeToggle from "./ThemeToggle";
import TokenLogo from "./TokenLogo";

type SearchToken = {
  address: string;
  name?: string;
  symbol?: string;
  logo_url?: string | null;
  logoUrl?: string | null;
};

function shortAddress(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value;
}

function SidebarLink({
  href,
  label,
  active,
  children,
}: {
  href: string;
  label: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`kubofun-sidebar-link group flex h-11 w-full items-center gap-3 rounded-xl border px-3 text-sm font-semibold transition ${
        active ? "kubofun-sidebar-link-active" : ""
      }`}
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
        {children}
      </span>
      <span>{label}</span>
      {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#D6B66C]" />}
    </Link>
  );
}

function GlobalSidebar() {
  const pathname = usePathname();

  const activeLink = (href: string) =>
    href === "/"
      ? pathname === "/"
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside
      id="global-sidebar"
      className="fixed left-0 top-0 z-[80] hidden h-screen w-[220px] flex-col border-r border-white/[0.08] bg-[#0D192A]/95 px-4 py-5 backdrop-blur-xl md:flex"
    >
      <Link href="/" title="KuboFun home" className="mb-8 flex h-12 shrink-0 items-center gap-3 px-1">
        <Image src="/kubofun-logo-transparent.png" alt="KuboFun" width={44} height={44} priority className="h-11 w-11 shrink-0 rounded-xl object-contain" />
        <span className="whitespace-nowrap rounded-md bg-[#F5F0E5] px-2 py-1 text-lg font-extrabold tracking-tight text-[#111827]">KUBO<span className="text-[#B58A3B]">FUN</span></span>
      </Link>

      <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-600">
        Main menu
      </p>

      <nav className="flex w-full flex-col gap-1.5">
        <SidebarLink href="/" label="Home" active={activeLink("/")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
            <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" />
          </svg>
        </SidebarLink>

        <SidebarLink href="/markets" label="Explore" active={activeLink("/markets") || activeLink("/discover")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
            <circle cx="11" cy="11" r="7" />
            <path d="m16 16 4 4M8 11h6M11 8v6" />
          </svg>
        </SidebarLink>

        <SidebarLink href="/swap" label="Swap" active={activeLink("/swap")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            <path d="M7 7h13l-3-3M20 7l-3 3M17 17H4l3 3M4 17l3-3" />
          </svg>
        </SidebarLink>

        <SidebarLink href="/my-trades" label="My Trades" active={activeLink("/my-trades")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            <path d="M4 5h16M4 12h16M4 19h16" />
            <circle cx="7" cy="5" r="1" fill="currentColor" />
            <circle cx="7" cy="12" r="1" fill="currentColor" />
            <circle cx="7" cy="19" r="1" fill="currentColor" />
          </svg>
        </SidebarLink>

        <SidebarLink href="/creator" label="Creator Dashboard" active={activeLink("/creator")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0M18 4l1.5 1.5L22 3" />
          </svg>
        </SidebarLink>

        <SidebarLink href="/metrics" label="Metrics" active={activeLink("/metrics")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            <path d="M4 19V5m0 14h16" />
            <path d="m7 14 4-4 3 3 5-7" />
          </svg>
        </SidebarLink>

      </nav>

    </aside>
  );
}

function GlobalSearch() {
  const [search, setSearch] = useState("");
  const [tokens, setTokens] = useState<SearchToken[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    let active = true;

    Promise.allSettled([
      fetch("/api/ekubo/tokens", { cache: "no-store" }).then((response) => response.json()),
      fetch("/api/trending", { cache: "no-store" }).then((response) => response.json()),
      fetch("/api/launches", { cache: "no-store" }).then((response) => response.json()),
    ]).then((results) => {
      if (!active) return;

      const collections = results.map((result) => {
        if (result.status !== "fulfilled") return [];
        const data = result.value;
        if (Array.isArray(data)) return data;
        if (Array.isArray(data?.tokens)) return data.tokens;
        if (Array.isArray(data?.launches)) return data.launches;
        return [];
      });

      const byAddress = new Map<string, SearchToken>();

      for (const item of collections.flat()) {
        const address = String(item?.address || item?.token || "");
        if (!address) continue;

        const key = address.toLowerCase();
        const previous = byAddress.get(key);
        byAddress.set(key, {
          address,
          name: item.name || previous?.name || "Unknown token",
          symbol: item.symbol || previous?.symbol || "UNKNOWN",
          logo_url: item.logo_url || item.logoUrl || previous?.logo_url || null,
        });
      }

      setTokens(Array.from(byAddress.values()));
    });

    return () => {
      active = false;
    };
  }, []);

  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];

    return tokens
      .filter((token) =>
        [token.name, token.symbol, token.address].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
      .slice(0, 6);
  }, [tokens, search]);

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Search tokens"
        aria-expanded={searchOpen}
        onClick={() => setSearchOpen((open) => !open)}
        className={`flex h-10 items-center gap-2 rounded-xl border px-3 text-sm transition ${
          searchOpen
            ? "border-[#C7A45A]/50 bg-[#C7A45A]/10 text-white"
            : "border-white/10 bg-[#17263A]/[0.04] text-slate-400 hover:border-white/20 hover:text-white"
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-4 w-4">
          <circle cx="11" cy="11" r="7" />
          <path d="m16 16 4 4" />
        </svg>
        <span className="hidden sm:inline">Search tokens</span>
        <span className="hidden rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-600 sm:inline">Search</span>
      </button>

      {searchOpen && (
        <>
          <button
            type="button"
            aria-label="Close search"
            onClick={() => setSearchOpen(false)}
            className="fixed inset-0 z-[85] cursor-default"
          />
          <div className="absolute right-0 top-12 z-[90] w-[min( min( calc(100vw - 2rem), 360px), 360px)] rounded-2xl border border-white/10 bg-[#142238] p-3 shadow-2xl shadow-black/50">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold text-white">Search tokens</p>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-[#17263A]/10 hover:text-white"
              >
                Close
              </button>
            </div>

            <input
              autoFocus
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, ticker or contract address..."
              className="w-full rounded-xl border border-white/10 bg-[#101A2A] px-3 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-[#C7A45A]/60"
            />

            {search.trim() && (
              <div className="mt-2 max-h-64 overflow-y-auto">
                {matches.length ? (
                  matches.map((token) => (
                    <Link
                      key={token.address}
                      href={`/token/${encodeURIComponent(token.address)}`}
                      onClick={() => setSearchOpen(false)}
                      className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-[#17263A]/[0.06]"
                    >
                      <TokenLogo
                        src={token.logo_url || token.logoUrl}
                        symbol={token.symbol}
                        className="h-8 w-8 bg-[#C7A45A]/15"
                      />

                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-white">
                          {token.name || "Unknown token"}
                        </span>
                        <span className="text-xs text-slate-500">
                          {token.symbol || "UNKNOWN"} Â· {shortAddress(token.address)}
                        </span>
                      </span>
                    </Link>
                  ))
                ) : (
                  <p className="px-2 py-3 text-xs text-slate-500">
                    No matching tokens found in indexed sources.
                  </p>
                )}
              </div>
            )}

            {!search.trim() && (
              <p className="px-1 pt-3 text-[11px] text-slate-600">
                Search indexed tokens by name, ticker or contract address.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AppShellContent({ children }: { children: ReactNode }) {
  return (
    <>
      <GlobalSidebar />

      <div className="min-h-screen md:pl-[220px]">
        <header className="sticky top-0 z-[90] flex h-[68px] items-center justify-end gap-3 border-b border-[#A98743]/20 bg-[#101A2A]/90 px-4 backdrop-blur-xl sm:px-6">
          <GlobalSearch />
          <ThemeToggle />
          <div className="relative z-[100] shrink-0">
            <WalletConnect />
          </div>
        </header>

        <main>{children}</main>
        <footer className="border-t border-[#D6B66C]/15 bg-[#0B1524] px-6 py-10 text-[#F4F0E6] sm:px-8">
          <div className="mx-auto grid max-w-7xl gap-9 sm:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_1fr_1fr]">
            <div className="max-w-xs">
              <Link href="/" className="inline-flex items-center gap-3">
                <Image src="/kubofun-logo-transparent.png" alt="Official KuboFun logo" width={42} height={42} className="h-10 w-10 object-contain" />
                <span className="rounded-md bg-[#F5F0E5] px-2 py-1 text-base font-extrabold tracking-tight text-[#111827]">KUBO<span className="text-[#B58A3B]">FUN</span></span>
              </Link>
              <p className="mt-4 text-xs leading-6 text-slate-400">Launch tokens, discover markets and trade on Starknet Mainnet.</p>
              <p className="mt-4 text-[10px] leading-5 text-slate-600">Powered by Starknet and Ekubo. Digital assets are volatile and transactions may be irreversible.</p>
            </div>
            <div><h2 className="text-xs font-bold uppercase tracking-[0.16em] text-[#D6B66C]">Platform</h2>
              <div className="mt-4 flex flex-col gap-3 text-xs text-slate-400">
                <Link href="/" className="hover:text-white">Launch token</Link><Link href="/markets" className="hover:text-white">Explore markets</Link><Link href="/swap" className="hover:text-white">Swap</Link><Link href="/my-trades" className="hover:text-white">My Trades</Link><Link href="/creator" className="hover:text-white">Creator dashboard</Link><Link href="/metrics" className="hover:text-white">Platform metrics</Link>
              </div>
            </div>
            <div><h2 className="text-xs font-bold uppercase tracking-[0.16em] text-[#D6B66C]">Learn</h2>
              <div className="mt-4 flex flex-col gap-3 text-xs text-slate-400">
                <a href="https://github.com/vukagba/KUBO.FUN#readme" target="_blank" rel="noreferrer" className="hover:text-white">Documentation</a><a href="https://github.com/vukagba/KUBO.FUN" target="_blank" rel="noreferrer" className="hover:text-white">GitHub repository</a><a href="https://www.starknet.io/" target="_blank" rel="noreferrer" className="hover:text-white">About Starknet</a>
              </div>
            </div>
            <div><h2 className="text-xs font-bold uppercase tracking-[0.16em] text-[#D6B66C]">Socials &amp; Community</h2>
              <div className="mt-4 flex flex-col gap-3 text-xs text-slate-400">
                <a href="https://github.com/vukagba/KUBO.FUN" target="_blank" rel="noreferrer" className="hover:text-white">Kubofun on GitHub</a><a href="https://x.com/Starknet" target="_blank" rel="noreferrer" className="hover:text-white">Starknet on X</a><a href="https://discord.gg/starknet" target="_blank" rel="noreferrer" className="hover:text-white">Starknet Discord</a><a href="https://t.me/starknetcommunity" target="_blank" rel="noreferrer" className="hover:text-white">Starknet Telegram</a>
                <span className="text-[10px] leading-4 text-slate-600">Kubofun’s own social links will be added when officially published.</span>
              </div>
            </div>
            <div><h2 className="text-xs font-bold uppercase tracking-[0.16em] text-[#D6B66C]">Legal</h2>
              <div className="mt-4 flex flex-col gap-3 text-xs text-slate-400"><Link href="/terms" className="hover:text-white">Terms of Use</Link><Link href="/privacy" className="hover:text-white">Privacy Policy</Link><Link href="/disclaimer" className="hover:text-white">Risk Disclaimer</Link></div>
            </div>
          </div>
          <div className="mx-auto mt-10 flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-5 text-[10px] text-slate-600"><span>© {new Date().getFullYear()} KuboFun. All rights reserved.</span><span>Starknet Mainnet · Non-custodial interface</span></div>
        </footer>

      </div>
    </>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#101A2A]" aria-label="Loading KuboFun" />}>
      <AppShellContent>{children}</AppShellContent>
    </Suspense>
  );
}


