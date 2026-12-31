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

        <SidebarLink href="/launches" label="Launches" active={activeLink("/launches")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            <path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1" />
            <circle cx="12" cy="12" r="4" />
          </svg>
        </SidebarLink>

        <SidebarLink href="/community" label="Social Trading" active={activeLink("/community") || activeLink("/trader")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20a6 6 0 0 1 12 0M15 15a5 5 0 0 1 6 4"/></svg>
        </SidebarLink>

        <SidebarLink href="/watchlist" label="Watchlist" active={activeLink("/watchlist")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
            <path d="M6 4.5h12v16l-6-3.8-6 3.8z" />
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

function MobileBottomNav() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  if (pathname === "/login" || pathname.startsWith("/login/")) return null;

  const items = [
    {
      href: "/",
      label: "Home",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" /></svg>,
    },
    {
      href: "/markets",
      label: "Explore",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></svg>,
    },
    {
      href: "/swap",
      label: "Swap",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M7 7h13l-3-3M20 7l-3 3M17 17H4l3 3M4 17l3-3" /></svg>,
    },
    {
      href: "/watchlist",
      label: "Watchlist",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M6 4.5h12v16l-6-3.8-6 3.8z" /></svg>,
    },
    {
      href: "/my-trades",
      label: "Trades",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M4 5h16M4 12h16M4 19h16" /><circle cx="7" cy="5" r="1" fill="currentColor" /><circle cx="7" cy="12" r="1" fill="currentColor" /><circle cx="7" cy="19" r="1" fill="currentColor" /></svg>,
    },
  ];

  const moreItems = [
    { href: "/launches", label: "Token Launchpad", description: "Create and explore token launches" },
    { href: "/community", label: "Social Trading", description: "Community and trader activity" },
    { href: "/portfolio", label: "Portfolio", description: "View your token portfolio" },
    { href: "/creator", label: "Creator Dashboard", description: "Manage your creator activity" },
    { href: "/metrics", label: "Metrics", description: "Explore platform metrics" },
    { href: "/portfolio-treasury", label: "Portfolio & Treasury", description: "Smart accounts and treasury tools" },
    { href: "/portfolio-treasury/smart-accounts", label: "Smart Accounts", description: "Manage your smart wallets" },
    { href: "/airdrop", label: "Airdrop / Multi-send", description: "Send tokens to multiple wallets" },
  ];
  const isMoreActive = moreItems.some((item) => pathname === item.href || pathname.startsWith(item.href + "/"));

  return (
    <>
      {moreOpen && (
        <>
          <button
            type="button"
            aria-label="Close more navigation"
            onClick={() => setMoreOpen(false)}
            className="fixed inset-0 z-[85] bg-black/40 md:hidden"
          />
          <section
            id="mobile-more-products"
            aria-label="More KuboFun products"
            className="fixed inset-x-3 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[90] mx-auto max-h-[min(70vh,560px)] max-w-xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-2xl md:hidden"
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <div>
                <h2 className="text-sm font-bold text-[var(--foreground)]">More from KuboFun</h2>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">Explore all platform products and tools</p>
              </div>
              <button type="button" onClick={() => setMoreOpen(false)} className="rounded-lg px-3 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--border)]">Close</button>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {moreItems.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={`rounded-xl border p-3 transition ${active ? "border-[var(--accent)]/50 bg-[var(--accent)]/10" : "border-[var(--border)] hover:border-[var(--accent)]/40 hover:bg-[var(--accent)]/5"}`}
                  >
                    <span className="block text-sm font-semibold text-[var(--foreground)]">{item.label}</span>
                    <span className="mt-1 block text-[11px] leading-4 text-[var(--muted)]">{item.description}</span>
                  </Link>
                );
              })}
            </div>
          </section>
        </>
      )}
      <nav aria-label="Mobile primary navigation" className="fixed inset-x-0 bottom-0 z-[80] border-t border-[var(--border)] bg-[var(--surface)] px-1 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+6px)] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur-xl md:hidden">
        <div className="mx-auto flex max-w-xl items-stretch gap-1">
          {items.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMoreOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-2 transition ${active ? "bg-[var(--accent)]/10 text-[var(--accent)]" : "text-[var(--muted)] hover:text-[var(--foreground)]"}`}
              >
                {item.icon}
                <span className="whitespace-nowrap text-[9px] font-semibold leading-none">{item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="mobile-more-products"
            onClick={() => setMoreOpen((open) => !open)}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-2 transition ${moreOpen || isMoreActive ? "bg-[var(--accent)]/10 text-[var(--accent)]" : "text-[var(--muted)] hover:text-[var(--foreground)]"}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="h-5 w-5"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>
            <span className="whitespace-nowrap text-[9px] font-semibold leading-none">More</span>
          </button>
        </div>
      </nav>
    </>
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

      <div className="min-h-screen pb-[calc(84px+env(safe-area-inset-bottom))] md:pb-0 md:pl-[220px]">
        <header className="sticky top-0 z-[90] flex h-[68px] items-center justify-end gap-2 border-b border-[#A98743]/20 bg-[#101A2A]/90 px-4 backdrop-blur-xl sm:px-6">
          <Link href="/" className="mr-auto flex items-center gap-1.5 md:hidden"><BrandLogo width={36} height={36} className="kubofun-mobile-brand-mark h-9 w-9 shrink-0 object-contain" /><span className="kubofun-mobile-brand-wordmark text-sm font-black text-[var(--foreground)] max-[359px]:hidden">KUBO<span className="text-[#B58A3B]">FUN</span></span></Link>
          <GlobalSearch />
          <ThemeToggle />
          <div className="relative z-[100] shrink-0">
            <WalletConnect />
          </div>
        </header>

        <main>{children}</main>
        <footer className="border-t border-[var(--border)] bg-[var(--surface)]/70 px-5 py-10 sm:px-8">
          <div className="mx-auto grid w-full max-w-7xl grid-cols-2 gap-x-8 gap-y-9 lg:grid-cols-4">
            <div className="col-span-2 lg:col-span-1">
              <Link href="/" className="inline-flex items-center gap-2 text-lg font-black tracking-tight text-[var(--foreground)]">
                <BrandLogo width={38} height={38} className="h-9 w-9 object-contain" />
                KUBO<span className="text-[#B58A3B]">FUN</span>
              </Link>
              <p className="mt-3 max-w-xs text-sm leading-6 text-[var(--muted)]">Launch, discover and trade tokens on Starknet, powered by Ekubo.</p>
              <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
                <a href="https://x.com/Kubofun_app" target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">X / Twitter ↗</a>
                <a href="https://t.me/KuboFun" target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">Telegram ↗</a>
                <a href="https://github.com/vukagba/KUBO.FUN" target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">GitHub ↗</a>
              </div>
            </div>
            <div>
              <h2 className="text-xs font-extrabold uppercase tracking-[0.16em] text-[var(--foreground)]">Platform</h2>
              <ul className="mt-4 space-y-3 text-sm text-[var(--muted)]">
                <li><Link href="/" className="hover:text-[var(--accent)]">Home</Link></li>
                <li><Link href="/markets" className="hover:text-[var(--accent)]">Explore</Link></li>
                <li><Link href="/swap" className="hover:text-[var(--accent)]">Swap</Link></li>
                <li><Link href="/my-trades" className="hover:text-[var(--accent)]">My Trades</Link></li>
                <li><Link href="/watchlist" className="hover:text-[var(--accent)]">Watchlist</Link></li>
                <li><Link href="/portfolio" className="hover:text-[var(--accent)]">Portfolio</Link></li>
                <li><Link href="/launches" className="hover:text-[var(--accent)]">Token Launchpad</Link></li>
                <li><Link href="/community" className="hover:text-[var(--accent)]">Social Trading</Link></li>
                <li><Link href="/metrics" className="hover:text-[var(--accent)]">Metrics</Link></li>
                <li><Link href="/portfolio-treasury" className="hover:text-[var(--accent)]">Portfolio &amp; Treasury</Link></li>
                <li><Link href="/airdrop" className="hover:text-[var(--accent)]">Airdrop / Multi-send</Link></li>
                <li><Link href="/creator" className="hover:text-[var(--accent)]">Creator Dashboard</Link></li>
              </ul>
            </div>
            <div>
              <h2 className="text-xs font-extrabold uppercase tracking-[0.16em] text-[var(--foreground)]">Ecosystem</h2>
              <ul className="mt-4 space-y-3 text-sm text-[var(--muted)]">
                <li><a href="https://github.com/vukagba/KUBO.FUN/tree/main/docs" target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]">Developer docs ↗</a></li>
                <li><a href="https://ekubo.org/swap?outputCurrency=0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4&amount=1&inputCurrency=0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d&chainId=0x534e5f4d41494e" target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]">Trade on Ekubo ↗</a></li>
                <li><a href="https://voyager.online/contract/0x02323Bf6Affe6B9B694A8A8bE7fd8994683101347F18c6C619E43197d7A49Ca4" target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]">Voyager ↗</a></li>
                <li><a href="https://starkscan.co/contract/0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4?tab=transfers" target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]">Starkscan ↗</a></li>
                <li><a href="https://dexscreener.com/starknet/0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4-0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d-3402823669209384634633746074317682114-1-0x02338c7029194894f231793e5d561110d794c4b8016e2554c3a6b50786014323" target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]">DEX Screener ↗</a></li>
                <li><a href="https://www.geckoterminal.com/starknet-alpha/pools/0x0538b13cac2a1075d41aaf66d9589ad0f1bcb99c143c6e6f20cca3b5a776931f" target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]">GeckoTerminal ↗</a></li>
              </ul>
            </div>
            <div>
              <h2 className="text-xs font-extrabold uppercase tracking-[0.16em] text-[var(--foreground)]">Legal &amp; Security</h2>
              <ul className="mt-4 space-y-3 text-sm text-[var(--muted)]">
                <li><Link href="/legal/terms" className="hover:text-[var(--accent)]">Terms of Service</Link></li>
                <li><Link href="/legal/privacy" className="hover:text-[var(--accent)]">Privacy Policy</Link></li>
                <li><Link href="/legal/risk" className="hover:text-[var(--accent)]">Risk Disclaimer</Link></li>
                <li><Link href="/legal/security" className="hover:text-[var(--accent)]">Security &amp; Audits</Link></li>
                <li><Link href="/legal/report-bug" className="hover:text-[var(--accent)]">Report a Bug</Link></li>
              </ul>
            </div>
          </div>
          <div className="mx-auto mt-9 flex w-full max-w-7xl flex-col gap-2 border-t border-[var(--border)] pt-5 text-xs text-[var(--muted)] sm:flex-row sm:items-center sm:justify-between">
            <span>© {new Date().getFullYear()} KuboFun. All rights reserved.</span>
            <span>Built for Starknet Mainnet.</span>
          </div>
        </footer>

      </div>
      <MobileBottomNav />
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


