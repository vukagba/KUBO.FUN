"use client";

import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import { usePathname } from "next/navigation";
import Link from "next/link";
import WalletConnect from "./WalletConnect";
import ThemeToggle from "./ThemeToggle";
import BrandLogo from "./BrandLogo";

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
  const [toolsOpen, setToolsOpen] = useState(
    pathname === "/airdrop" ||
      pathname.startsWith("/airdrop/") ||
      pathname === "/portfolio-treasury" ||
      pathname.startsWith("/portfolio-treasury/"),
  );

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
        <span className="kubofun-brand-mark flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/35 p-0.5"><BrandLogo width={96} height={96} className="h-full w-full object-contain" /></span>
        <span className="kubofun-brand-wordmark whitespace-nowrap px-2 py-1 text-lg font-extrabold tracking-tight text-[var(--foreground)]">KUBO<span className="text-[#B58A3B]">FUN</span></span>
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

      <nav aria-label="Tools" className="mt-7 flex w-full flex-col gap-1.5">
        <button
          type="button"
          aria-expanded={toolsOpen}
          aria-controls="global-tools-submenu"
          onClick={() => setToolsOpen((open) => !open)}
          className={`kubofun-sidebar-link group flex h-11 w-full items-center gap-3 rounded-xl border px-3 text-sm font-semibold transition ${
            activeLink("/portfolio-treasury") || activeLink("/airdrop")
              ? "kubofun-sidebar-link-active"
              : ""
          }`}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <rect x="3" y="7" width="18" height="13" rx="2" />
              <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2" />
            </svg>
          </span>
          <span>Tools</span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`ml-auto h-4 w-4 transition-transform ${toolsOpen ? "rotate-180" : ""}`}
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        {toolsOpen && (
          <div id="global-tools-submenu" className="ml-3 flex flex-col gap-1 border-l border-[var(--border)] pl-3">
            <SidebarLink href="/portfolio-treasury" label="Portfolio & Treasury" active={activeLink("/portfolio-treasury")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M3 10h18M8 15h3" />
              </svg>
            </SidebarLink>

            <SidebarLink href="/airdrop" label="Airdrop / Multi-send" active={activeLink("/airdrop")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
                <path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" />
              </svg>
            </SidebarLink>
          </div>
        )}
      </nav>

    </aside>
  );
}

function GlobalSearch() {
  const [search, setSearch] = useState("");
  const [tokens, setTokens] = useState<SearchToken[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoaded, setSearchLoaded] = useState(false);

  useEffect(() => {
    if (!searchOpen || searchLoaded) return;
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

        byAddress.set(address.toLowerCase(), {
          address,
          name: item.name || "Unknown token",
          symbol: item.symbol || "UNKNOWN",
          logo_url: item.logo_url || item.logoUrl || null,
        });
      }

      setTokens(Array.from(byAddress.values()));
      setSearchLoaded(true);
    });

    return () => {
      active = false;
    };
  }, [searchOpen, searchLoaded]);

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
        className={`kubofun-global-search-trigger flex h-10 items-center gap-2 rounded-xl border px-3 text-sm transition ${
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
          <div className="kubofun-global-search-panel absolute right-0 top-12 z-[90] w-[min( min( calc(100vw - 2rem), 360px), 360px)] rounded-2xl border border-white/10 bg-[#142238] p-3 shadow-2xl shadow-black/50">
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
                      {(token.logo_url || token.logoUrl) ? (
                        <img
                          src={(token.logo_url || token.logoUrl) as string}
                          alt=""
                          className="h-8 w-8 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#C7A45A]/15 text-xs font-bold text-[#E2C47D]">
                          {(token.symbol || "?").slice(0, 1)}
                        </span>
                      )}

                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-white">
                          {token.name || "Unknown token"}<VerifiedBadge address={token.address} />
                        </span>
                        <span className="text-xs text-slate-500">
                          {token.symbol || "UNKNOWN"} · {shortAddress(token.address)}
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
        <header className="sticky top-0 z-[90] flex h-[68px] items-center justify-end gap-2 border-b border-[#A98743]/20 bg-[#101A2A]/90 px-4 backdrop-blur-xl sm:px-6">
          <Link href="/" className="mr-auto flex items-center gap-1.5 md:hidden"><BrandLogo width={36} height={36} className="kubofun-mobile-brand-mark h-9 w-9 shrink-0 object-contain" /><span className="kubofun-mobile-brand-wordmark text-sm font-black text-[var(--foreground)] max-[359px]:hidden">KUBO<span className="text-[#B58A3B]">FUN</span></span></Link>
          <GlobalSearch />
          <ThemeToggle />
          <div className="relative z-[100] shrink-0">
            <WalletConnect />
          </div>
        </header>

        <main>{children}</main>
        <footer className="border-t border-white/[0.08] px-6 py-6">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
            <span>© {new Date().getFullYear()} kubofun.app</span>

          </div>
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


