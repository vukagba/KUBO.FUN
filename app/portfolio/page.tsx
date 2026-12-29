"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { rpcFetch, friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import VerifiedBadge from "@/app/components/VerifiedBadge";
import { RpcProvider } from "starknet";
import Link from "next/link";
import { useWallet } from "../components/WalletProvider";
import WalletConnect from "../components/WalletConnect";

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const STRK = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const ETH = "0x49d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";

type PortfolioToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url?: string | null;
  usd_price?: number | null;
  positionId?: string;
  quoteSymbol?: "STRK" | "USDC";
  balance?: bigint;
};

function shortAddress(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value;
}

function formatUnits(value: bigint, decimals: number, places = 6) {
  const unit = 10n ** BigInt(decimals);
  const whole = value / unit;
  const fraction = (value % unit).toString().padStart(decimals, "0").slice(0, places).replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString("en-US")}.${fraction}` : whole.toLocaleString("en-US");
}

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "Price unavailable";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 1 ? 6 : 2 });
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try { results[index] = await task(items[index]); }
      catch { results[index] = null as R; }
    }
  });
  await Promise.all(workers);
  return results;
}

export default function PortfolioPage() {
  const { account } = useWallet();
  const [holdings, setHoldings] = useState<PortfolioToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [query, setQuery] = useState("");

  const loadPortfolio = useCallback(async () => {
    if (!account?.address) {
      setHoldings([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      // Build the balance-check list from Ekubo, the broader Starknet market
      // index, and our own Factory launches. This includes launchpad tokens
      // such as new KuboFun tokens even when Ekubo has not indexed them yet.
      const [ekuboResult, marketsResult, launchesResult] = await Promise.allSettled([
        fetch("/api/ekubo/tokens", { cache: "no-store" }).then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Ekubo token index unavailable");
          return Array.isArray(data) ? data : data.tokens || [];
        }),
        fetch("/api/markets", { cache: "no-store" }).then(async (response) => {
          const data = await response.json();
          if (!response.ok || data.success === false) throw new Error(data.error || "Market token index unavailable");
          return Array.isArray(data.tokens) ? data.tokens : [];
        }),
        fetch("/api/launches", { cache: "no-store" }).then(async (response) => {
          const data = await response.json();
          if (!response.ok || data.success === false) throw new Error(data.error || "KuboFun launch index unavailable");
          return Array.isArray(data.launches) ? data.launches : [];
        }),
      ]);

      const byAddress = new Map<string, PortfolioToken>();
      const factoryLaunchAddresses = new Set<string>();
      const addToken = (raw: any) => {
        const rawAddress = String(raw?.address || raw?.token || "");
        if (!/^0x[0-9a-f]{1,64}$/i.test(rawAddress)) return;
        let address: string;
        try { address = `0x${BigInt(rawAddress).toString(16)}`; } catch { return; }
        const decimals = Number(raw?.decimals ?? 18);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return;
        const key = address.toLowerCase();
        const previous = byAddress.get(key);
        byAddress.set(key, {
          address,
          name: raw?.name || previous?.name || "Unknown token",
          symbol: raw?.symbol || previous?.symbol || "UNKNOWN",
          decimals,
          logo_url: raw?.logo_url || raw?.logoUrl || previous?.logo_url || null,
          usd_price: Number(raw?.usd_price ?? raw?.priceUsd ?? previous?.usd_price) > 0
            ? Number(raw?.usd_price ?? raw?.priceUsd ?? previous?.usd_price)
            : previous?.usd_price ?? null,
          positionId: raw?.positionId || previous?.positionId,
          quoteSymbol: raw?.quoteSymbol === "STRK" || raw?.quoteSymbol === "USDC"
            ? raw.quoteSymbol
            : previous?.quoteSymbol,
        });
      };

      if (ekuboResult.status === "fulfilled") ekuboResult.value.forEach((token: any) => addToken(token));
      if (marketsResult.status === "fulfilled") marketsResult.value.forEach((token: any) => addToken(token));
      if (launchesResult.status === "fulfilled") launchesResult.value.forEach((token: any) => {
        const address = String(token.token || token.address || "").toLowerCase();
        let factoryAddress = address;
        if (address) {
          try {
            factoryAddress = `0x${BigInt(address).toString(16)}`.toLowerCase();
            factoryLaunchAddresses.add(factoryAddress);
          } catch {}
        }
        addToken({
          ...token,
          address: token.token,
          logo_url: token.logoUrl,
          usd_price: token.usd_price ?? null,
          positionId: token.positionId,
          quoteSymbol: token.quoteSymbol,
        });
        const indexed = byAddress.get(factoryAddress);
        if (indexed) {
          const factoryUsd = Number(token.usd_price);
          indexed.usd_price = Number.isFinite(factoryUsd) && factoryUsd > 0 ? factoryUsd : null;
        }
      });

      if (byAddress.size === 0) {
        const failures = [ekuboResult, marketsResult, launchesResult]
          .filter((result) => result.status === "rejected")
          .map((result) => result.reason instanceof Error ? result.reason.message : "Token index unavailable");
        throw new Error(failures.join("; ") || "No Starknet tokens were returned by the available indexes.");
      }

      const universe = Array.from(byAddress.values());
      const known = new Set(universe.map((token) => token.address.toLowerCase()));
      if (!known.has(STRK)) universe.unshift({ address: STRK, name: "Starknet Token", symbol: "STRK", decimals: 18 });
      if (!known.has(ETH)) universe.unshift({ address: ETH, name: "Ether", symbol: "ETH", decimals: 18 });

      // Fill missing USD prices for held assets using their live Starknet DEX pairs.
      // This is separate from balance discovery because many launchpad tokens are
      // not yet included in Ekubo's priced token registry.
      try {
        const priceResponse = await fetch("/api/portfolio/prices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ addresses: universe.filter((token) => !factoryLaunchAddresses.has(token.address.toLowerCase())).map((token) => token.address) }),
          cache: "no-store",
        });
        if (priceResponse.ok) {
          const priceData = await priceResponse.json();
          const prices = priceData?.prices && typeof priceData.prices === "object" ? priceData.prices : {};
          for (const token of universe) {
            const price = Number(prices[token.address.toLowerCase()]);
            if (Number.isFinite(price) && price > 0) token.usd_price = price;
          }
        }
      } catch (priceError) {
        console.warn("Could not enrich portfolio USD prices:", priceError);
      }

      const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch });
      const balances = await mapLimit<PortfolioToken, (PortfolioToken & { balance: bigint }) | null>(universe, 10, async (token) => {
        const result = await provider.callContract({
          contractAddress: token.address,
          entrypoint: "balance_of",
          calldata: [account.address],
        });
        const raw = BigInt(result[0] ?? "0") + (BigInt(result[1] ?? "0") << 128n);
        return raw > 0n ? { ...token, balance: raw } : null;
      });

      // Price only held KuboFun launches from their verified Ekubo position.
      // The API checks the factory position and derives USD from its quote asset;
      // if market data is unavailable, the portfolio keeps the price unavailable.
      const heldLaunches = balances.filter(
        (item): item is PortfolioToken & { balance: bigint } =>
          item !== null &&
          factoryLaunchAddresses.has(item.address.toLowerCase()) &&
          Boolean(item.positionId) &&
          Boolean(item.quoteSymbol),
      );
      await mapLimit(heldLaunches, 3, async (token) => {
        const params = new URLSearchParams({
          token: token.address,
          positionId: token.positionId!,
          quoteAsset: token.quoteSymbol!,
        });
        const response = await fetch(`/api/kubo/pool?${params.toString()}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) return null;
        const data = await response.json();
        const price = Number(data?.currentPrice);
        if (data?.success === true && Number.isFinite(price) && price > 0) {
          token.usd_price = price;
        }
        return null;
      });

      setHoldings(balances.filter((item): item is PortfolioToken & { balance: bigint } => item !== null).sort((a, b) => {
        const av = a.usd_price == null || a.balance == null ? -1 : Number(formatUnits(a.balance, a.decimals, 12)) * a.usd_price;
        const bv = b.usd_price == null || b.balance == null ? -1 : Number(formatUnits(b.balance, b.decimals, 12)) * b.usd_price;
        return bv - av;
      }));
      setLastUpdated(new Date());
    } catch (err) {
      setError(friendlyMessage(err, "Could not load wallet balances."));
    } finally {
      setLoading(false);
    }
  }, [account?.address]);

  useEffect(() => {
    if (account?.address) void loadPortfolio();
    else setHoldings([]);
  }, [account?.address, loadPortfolio]);

  const visibleHoldings = useMemo(() => holdings.filter((token) =>
    [token.name, token.symbol, token.address].some((value) => value.toLowerCase().includes(query.toLowerCase().trim()))
  ), [holdings, query]);

  const totalUsd = holdings.reduce((sum, token) => {
    if (token.balance == null || token.usd_price == null) return sum;
    return sum + Number(formatUnits(token.balance, token.decimals, 12)) * token.usd_price;
  }, 0);
  const pricedCount = holdings.filter((token) => token.usd_price != null).length;
  const allocationItems = useMemo(() => holdings
    .map((token) => ({
      token,
      value: token.balance == null || token.usd_price == null
        ? 0
        : Number(formatUnits(token.balance, token.decimals, 12)) * token.usd_price,
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 5), [holdings]);

  return (
    <main className="kubofun-theme-page min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Your wallet</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Portfolio</h1>
            <p className="mt-2 text-sm text-slate-400">Your Starknet wallet balances across Ekubo, market-discovered tokens and KuboFun launches.</p>
          </div>
          {account?.address ? (
            <button onClick={() => void loadPortfolio()} disabled={loading} className="rounded-xl border border-white/15 bg-[#17263A] px-4 py-2.5 text-sm font-semibold hover:bg-[#1B2B40] disabled:opacity-50">
              {loading ? "Refreshing..." : "Refresh balances"}
            </button>
          ) : <div className="rounded-xl bg-[#17263A] p-2 shadow-sm"><WalletConnect /></div>}
        </div>

        {!account?.address ? (
          <section className="rounded-2xl border border-white/10 bg-[#17263A] px-6 py-16 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#22344A] text-2xl">◈</div>
            <h2 className="text-xl font-semibold">Connect your wallet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">Connect a Starknet wallet to view token balances and estimated portfolio value.</p>
          </section>
        ) : (
          <>
            <section className="mb-6 grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <p className="text-sm text-slate-400">Estimated portfolio value</p>
                <p className="mt-3 text-3xl font-semibold tracking-tight">{money(totalUsd)}</p>
                <p className="mt-2 text-xs text-slate-400">Based on available token USD prices</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <p className="text-sm text-slate-400">Assets held</p>
                <p className="mt-3 text-3xl font-semibold tracking-tight">{holdings.length}</p>
                <p className="mt-2 text-xs text-slate-400">Non-zero token balances</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <p className="text-sm text-slate-400">Wallet address</p>
                <p className="mt-3 break-all text-base font-semibold">{shortAddress(account.address)}</p>
                <p className="mt-2 text-xs text-slate-400">{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : "Waiting for balances"}</p>
              </div>
            </section>

            <section className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
              <div className="rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Asset allocation</h2>
                    <p className="mt-1 text-xs text-slate-400">Largest holdings by their latest available USD value</p>
                  </div>
                  <span className="text-xs text-slate-400">{pricedCount} priced assets</span>
                </div>
                {allocationItems.length === 0 ? (
                  <p className="mt-6 text-sm text-slate-400">Allocation will appear when token prices are available.</p>
                ) : (
                  <div className="mt-5 space-y-4">
                    {allocationItems.map(({ token, value }) => {
                      const share = totalUsd > 0 ? Math.min(100, value / totalUsd * 100) : 0;
                      return (
                        <div key={token.address}>
                          <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                            <span className="min-w-0 truncate font-medium">{token.symbol}</span>
                            <span className="shrink-0 tabular-nums text-slate-400">{share.toFixed(1)}% · {money(value)}</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-white/10">
                            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${share}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="mt-4 text-[11px] leading-5 text-slate-500">Allocation excludes assets without a current USD price and is based on estimated balances.</p>
              </div>
              <div className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#17263A] p-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#D6B66C]">Trading performance</p>
                  <h2 className="mt-2 text-lg font-semibold">Understand your results</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-400">Review average buy prices, realized and unrealized profit or loss, your trade history and downloadable records.</p>
                </div>
                <Link href="/my-trades" className="mt-6 inline-flex w-fit items-center rounded-xl border border-[#D6B66C]/50 px-4 py-2.5 text-sm font-semibold text-[#D6B66C] transition-colors hover:bg-[#D6B66C]/10">
                  View trading performance
                </Link>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#17263A]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-5">
                <div>
                  <h2 className="text-lg font-semibold">Your assets</h2>
                  <p className="mt-1 text-xs text-slate-400">{pricedCount} of {holdings.length} assets have a USD price</p>
                </div>
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your assets..." className="w-full rounded-xl border border-white/10 px-3 py-2 text-sm outline-none focus:border-gray-500 sm:w-64" />
              </div>
              {loading ? <div className="p-10 text-center text-sm text-slate-400">Reading token balances from Starknet...</div>
                : error ? <div className="p-8 text-center text-sm text-red-600">{error}</div>
                : visibleHoldings.length === 0 ? <div className="p-10 text-center text-sm text-slate-400">{holdings.length ? "No assets match your search." : "No balances found among the available Starknet token indexes."}</div>
                : <div className="divide-y divide-gray-100">
                  {visibleHoldings.map((token) => {
                    const amount = token.balance == null ? 0 : Number(formatUnits(token.balance, token.decimals, 12));
                    const value = token.usd_price == null ? null : amount * token.usd_price;
                    return <div key={token.address} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1.5fr)_1fr_1fr_auto]">
                      <div className="flex min-w-0 items-center gap-3">
                        {token.logo_url ? <img src={token.logo_url} alt="" className="h-10 w-10 rounded-full bg-[#22344A] object-cover" /> : <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#22344A] text-sm font-semibold">{token.symbol.slice(0, 1)}</div>}
                        <div className="min-w-0">
                          <a href={`/token/${encodeURIComponent(token.address)}`} className="block truncate text-sm font-semibold hover:underline">{token.name}</a>
                          <p className="truncate text-xs text-slate-400">{token.symbol}<VerifiedBadge address={token.address} /> · {shortAddress(token.address)}</p>
                        </div>
                      </div>
                      <div className="text-right sm:text-left">
                        <p className="text-sm font-medium tabular-nums">{formatUnits(token.balance ?? 0n, token.decimals)} {token.symbol}</p>
                        <p className="text-xs text-slate-400">Balance</p>
                      </div>
                      <div className="hidden sm:block">
                        <p className="text-sm font-medium">{money(value)}</p>
                        <p className="text-xs text-slate-400">Estimated value</p>
                      </div>
                      <a href={`/swap?tokenIn=${encodeURIComponent(token.address)}&tokenName=${encodeURIComponent(token.name)}&tokenSymbol=${encodeURIComponent(token.symbol)}&tokenDecimals=${token.decimals}`} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold hover:bg-[#1B2B40]">Swap</a>
                      <div className="col-span-2 -mt-1 text-xs text-slate-400 sm:hidden">{money(value)} estimated value</div>
                    </div>;
                  })}
                </div>}
            </section>
            <p className="mt-4 text-xs leading-5 text-slate-400">Balances are read directly from token contracts for assets found across Ekubo, Starknet market discovery and KuboFun Factory launches. Tokens not present in any of these indexes may still be absent. USD values are estimates using the latest available prices; unpriced assets are excluded from the total.</p>
          </>
        )}
      </div>
    </main>
  );
}
