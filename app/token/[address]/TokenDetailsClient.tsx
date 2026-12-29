
"use client";

import dynamic from "next/dynamic";
import VerifiedBadge from "@/app/components/VerifiedBadge";
const LaunchTradeHistory = dynamic(() => import("@/app/components/LaunchTradeHistory"), {
  ssr: false,
  loading: () => <div className="min-h-32 animate-pulse rounded-xl bg-white/5" />,
});
const CreatorFeeSettings = dynamic(() => import("@/app/components/CreatorFeeSettings"), {
  ssr: false,
  loading: () => <div className="min-h-24 animate-pulse rounded-xl bg-white/5" />,
});
const HolderRewardsManager = dynamic(() => import("@/app/components/HolderRewardsManager"), {
  ssr: false,
  loading: () => <div className="min-h-24 animate-pulse rounded-xl bg-white/5" />,
});
const HolderRewardsClaim = dynamic(() => import("@/app/components/HolderRewardsClaim"), {
  ssr: false,
  loading: () => <div className="min-h-24 animate-pulse rounded-xl bg-white/5" />,
});

import { useEffect, useState } from "react";
import Link from "next/link";
import { isWatched as isTokenWatched, toggleWatchlist, WATCHLIST_UPDATED_EVENT } from "@/lib/kubo/watchlist";
import TokenMetadataInlineEditor from "@/app/components/TokenMetadataInlineEditor";
import TokenSocialFeed from "@/app/components/TokenSocialFeed";
const TokenChart = dynamic(() => import("@/app/components/TokenChart"), {
  ssr: false,
  loading: () => <div className="min-h-[320px] animate-pulse rounded-xl bg-white/5" />,
});
const ExternalTokenTrade = dynamic(() => import("@/app/components/ExternalTokenTrade"), {
  ssr: false,
  loading: () => <div className="min-h-[360px] animate-pulse rounded-xl bg-white/5" />,
});

export type Token = {
  name: string;
  symbol: string;
  address: string;
  decimals: number | null;
  logo_url?: string | null;
  description?: string | null;
  website_url?: string | null;
  x_url?: string | null;
  telegram_url?: string | null;
  total_supply?: number | string | null;
  usd_price?: number | null;
  volume24hRaw?: string;
  liquidityToken?: number | null;
  liquidityUsd?: number | null;
};

export type OwnLaunch = {
  creator: string;
  totalSupply: string;
  blockNumber: number;
  positionId: string;
  quoteSymbol: "STRK" | "USDC";
  transactionHash: string;
};

export type InitialPoolStats = {
  priceChange24h: number | null;
  volume24h: number | null;
  tradeCount: number;
  liquidityUsd: number | null;
};

type MarketQuote = {
  outputAmountSTRK: number;
  strkUsdPrice: number | null;
  estimatedUsdPrice: number | null;
  priceImpact: number | null;
  blockNumber: number | null;
  routeFound: boolean;
  warning: string | null;
};

type DexScreenerData = {
  success?: boolean;
  found?: boolean;
  source?: string;
  network?: string;
  token?: {
    address?: string;
    name?: string;
    symbol?: string;
  };
  priceUsd?: number | null;
  priceNative?: number | null;
  fdv?: number | null;
  marketCap?: number | null;
  priceChange24h?: number | null;
  volume24h?: number | null;
  liquidityUsd?: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
  mainPool?: {
    dex?: string;
    pairAddress?: string;
    url?: string;
    liquidityUsd?: number | null;
  } | null;
  poolCount?: number;
};

function compactUsd(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatUsd(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 10 : 2,
  }).format(value);
}



function shortAddress(address: string) {
  return `${address.slice(0, 12)}...${address.slice(-8)}`;
}

function normalizeAddress(address: string) {
  return "0x" + address.slice(2).replace(/^0+/, "").toLowerCase();
}

function getTokenArray(data: any): any[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.tokens)) return data.tokens;
  return [];
}

function getVolumeUsd(token: Token) {
  if (
    !token.volume24hRaw ||
    token.usd_price == null ||
    token.decimals == null ||
    !Number.isFinite(Number(token.usd_price))
  ) {
    return null;
  }

  try {
    const raw = BigInt(token.volume24hRaw);
    const volume = Number(raw) / Math.pow(10, token.decimals);
    return volume * Number(token.usd_price);
  } catch {
    return null;
  }
}


function TokenDetailsContent({
  address,
  initialToken,
  initialLaunch,
  initialPoolStats,
}: {
  address: string;
  initialToken: Token | null;
  initialLaunch: OwnLaunch | null;
  initialPoolStats: InitialPoolStats | null;
}) {
  const [token, setToken] = useState<Token | null>(initialToken);
  const [marketQuote, setMarketQuote] = useState<MarketQuote | null>(null);
  const [dexData, setDexData] = useState<DexScreenerData | null>(null);
  const [ownLaunch, setOwnLaunch] = useState<OwnLaunch | null>(initialLaunch);
  const [native24hChange, setNative24hChange] = useState<number | null>(initialPoolStats?.priceChange24h ?? null);
  const [kuboVolume24hUsd, setKuboVolume24hUsd] = useState<number | null>(initialPoolStats?.volume24h ?? null);
  const [loading, setLoading] = useState(!initialToken);
  const [error, setError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [watched, setWatched] = useState(false);
  const [activeTab, setActiveTab] = useState<"community" | "trades" | "holders" | "your-trades" | "top-traders">("community");

  useEffect(() => {
    if (!address) return;
    const sync = () => setWatched(isTokenWatched(address));
    sync();
    window.addEventListener(WATCHLIST_UPDATED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WATCHLIST_UPDATED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [address]);

  useEffect(() => {
    if (!address) return;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !publishableKey) return;

    try {
      const storageKey = "kubo_visitor_id";
      let visitorId = window.localStorage.getItem(storageKey);
      if (!visitorId) {
        visitorId =
          typeof window.crypto?.randomUUID === "function"
            ? window.crypto.randomUUID()
            : `visitor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        window.localStorage.setItem(storageKey, visitorId);
      }

      void fetch(`${supabaseUrl}/rest/v1/rpc/track_token_view`, {
        method: "POST",
        headers: {
          apikey: publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_token_address: address.toLowerCase(),
          p_visitor_id: visitorId,
        }),
      }).then(async (response) => {
        if (!response.ok) {
          const details = await response.text().catch(() => "No error details");
          console.warn("Token view tracking failed:", response.status, details);
        }
      }).catch((trackingError) => {
        console.warn("Token view tracking request failed:", trackingError);
      });
    } catch {
      // Ignore browser storage or tracking errors.
    }
  }, [address]);



  // Factory launches use first-party trade history for their 24-hour movement.
  // The chart API only reports a percentage when a real trade exists at or before
  // the 24-hour baseline; newly launched tokens are not assigned a fabricated change.
  useEffect(() => {
    if (!ownLaunch?.quoteSymbol) {
      setNative24hChange(null);
      setKuboVolume24hUsd(null);
      return;
    }

    let cancelled = false;
    const query = new URLSearchParams({
      token: address,
      quoteAsset: ownLaunch.quoteSymbol,
      interval: "300",
      positionId: String(ownLaunch.positionId ?? ""),
    });

    fetch(`/api/kubo/pool?${query.toString()}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((result) => {
        if (cancelled) return;
        const change = result?.priceChange24h;
        setNative24hChange(
          change != null && Number.isFinite(Number(change))
            ? Number(change)
            : null
        );
        setKuboVolume24hUsd(
          result?.volume24h != null && Number.isFinite(Number(result.volume24h))
            ? Number(result.volume24h)
            : 0
        );
      })
      .catch(() => {
        if (!cancelled) {
          setNative24hChange(null);
          setKuboVolume24hUsd(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [address, ownLaunch?.quoteSymbol, ownLaunch?.positionId]);

  useEffect(() => {
    if (!address) {
      setError("No token contract address was provided.");
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadDetails() {
      try {
        if (!initialToken) setLoading(true);
        setError("");
        setMarketQuote(null);
        setDexData(null);

        const [
          tokensResponse,
          trendingResponse,
          liquidityResponse,
          scanResponse,
          dexResponse,
          marketResponse,
          launchesResponse,
          metadataResponse,
        ] = await Promise.all([
          fetch("/api/ekubo/tokens", { cache: "no-store", signal: AbortSignal.timeout(15000) }),
          fetch("/api/ekubo/trending", { cache: "no-store", signal: AbortSignal.timeout(15000) }),
          fetch("/api/ekubo/liquidity", { cache: "no-store", signal: AbortSignal.timeout(15000) }),
          fetch(
            `/api/starkscan/token?address=${encodeURIComponent(address)}`,
            { cache: "no-store", signal: AbortSignal.timeout(15000) }
          ),
          fetch(
            `/api/dexscreener/token?address=${encodeURIComponent(address)}`,
            { cache: "no-store", signal: AbortSignal.timeout(15000) }
          ),
          fetch(
            `/api/ekubo/market?address=${encodeURIComponent(address)}`,
            { cache: "no-store", signal: AbortSignal.timeout(15000) }
          ),
          fetch("/api/launches", { cache: "no-store", signal: AbortSignal.timeout(15000) }),
          fetch(
            `/api/launchpad/metadata?tokenAddress=${encodeURIComponent(address)}`,
            { cache: "no-store", signal: AbortSignal.timeout(15000) }
          ).catch(() => null),
        ]);

        const [
          tokensData,
          trendingData,
          liquidityData,
          scanData,
          dexResult,
          marketData,
          launchesData,
          metadataData,
        ] = await Promise.all([
          tokensResponse.json().catch(() => null),
          trendingResponse.json().catch(() => null),
          liquidityResponse.json().catch(() => null),
          scanResponse.json().catch(() => null),
          dexResponse.json().catch(() => null),
          marketResponse.json().catch(() => null),
          launchesResponse.json().catch(() => null),
          metadataResponse
            ? metadataResponse.json().catch(() => null)
            : Promise.resolve(null),
        ]);

        const tokens = getTokenArray(tokensData);
        const trendingTokens = getTokenArray(trendingData);
        const liquidityTokens = getTokenArray(liquidityData);

        const matchesAddress = (item: any) =>
          item?.address &&
          normalizeAddress(item.address) === normalizeAddress(address);

        const ekuboToken =
          tokens.find(matchesAddress) ||
          trendingTokens.find(matchesAddress);

        const trendingToken = trendingTokens.find(matchesAddress);
        const liquidityToken = liquidityTokens.find(matchesAddress);

        const scanToken =
          scanData?.token ||
          scanData?.data ||
          scanData ||
          {};

        const scanAvailable =
          scanResponse.ok &&
          !scanData?.error &&
          (
            scanToken.name ||
            scanToken.symbol ||
            scanToken.decimals != null
          );


        const ownLaunchMatch = (launchesData?.launches || []).find(
          (item: any) => item?.token && normalizeAddress(item.token) === normalizeAddress(address)
        );

        const savedProfile =
          metadataData?.success && metadataData?.metadata
            ? metadataData.metadata
            : null;

        let kuboPoolData: any = null;
        if (ownLaunchMatch?.quoteSymbol) {
          const poolResponse = await fetch(
            `/api/kubo/pool?token=${encodeURIComponent(address)}&quoteAsset=${encodeURIComponent(ownLaunchMatch.quoteSymbol)}&interval=300&positionId=${encodeURIComponent(String(ownLaunchMatch.positionId ?? ""))}`,
            { cache: "no-store", signal: AbortSignal.timeout(15000) },
          );
          kuboPoolData = await poolResponse.json().catch(() => null);
        }

        const dex =
          dexResponse.ok &&
          dexResult?.success &&
          dexResult?.found
            ? (dexResult as DexScreenerData)
            : null;

        if (!initialToken && !ekuboToken && !scanAvailable && !dex && !ownLaunchMatch) {
          throw new Error(
            "We could not retrieve metadata for this contract. It may not be indexed by Ekubo, Starkscan, or DEX Screener."
          );
        }

        const decimalsValue =
          ekuboToken?.decimals ?? scanToken.decimals ?? (ownLaunchMatch ? (ownLaunchMatch.decimals ?? 18) : null);

        const decimals =
          decimalsValue != null &&
          Number.isFinite(Number(decimalsValue))
            ? Number(decimalsValue)
            : null;

        let starkscanSupply: number | null = null;

        if (
          scanToken.totalSupplyRaw != null &&
          decimals != null
        ) {
          try {
            starkscanSupply =
              Number(BigInt(String(scanToken.totalSupplyRaw))) /
              Math.pow(10, decimals);
          } catch {
            starkscanSupply = null;
          }
        }

        const dexPrice =
          dex?.priceUsd != null &&
          Number.isFinite(Number(dex.priceUsd)) &&
          Number(dex.priceUsd) > 0
            ? Number(dex.priceUsd)
            : null;

        const ekuboPrice =
          ekuboToken?.usd_price != null &&
          Number.isFinite(Number(ekuboToken.usd_price)) &&
          Number(ekuboToken.usd_price) > 0
            ? Number(ekuboToken.usd_price)
            : null;

        let fetchedMarketQuote: MarketQuote | null = null;

        if (marketResponse.ok && marketData?.success && marketData?.quote) {
          const quote = marketData.quote;

          fetchedMarketQuote = {
            outputAmountSTRK: Number(quote.outputAmountSTRK),
            strkUsdPrice:
              quote.strkUsdPrice != null
                ? Number(quote.strkUsdPrice)
                : null,
            estimatedUsdPrice:
              quote.estimatedUsdPrice != null
                ? Number(quote.estimatedUsdPrice)
                : null,
            priceImpact:
              quote.priceImpact != null
                ? Number(quote.priceImpact)
                : null,
            blockNumber:
              quote.blockNumber != null
                ? Number(quote.blockNumber)
                : null,
            routeFound: Boolean(quote.routeFound),
            warning: marketData.warning || null,
          };
        }

        // KuboFun launches are valued only from their direct Ekubo pool. External DEX
        // prices are reserved for tokens that were not launched through KuboFun.
        const indexedKuboPrice =
          kuboPoolData?.success &&
          Number.isFinite(Number(kuboPoolData.currentPrice)) &&
          Number(kuboPoolData.currentPrice) > 0
            ? Number(kuboPoolData.currentPrice)
            : null;
        const factoryPrice =
          indexedKuboPrice ??
          (ownLaunchMatch?.usd_price != null &&
          Number.isFinite(Number(ownLaunchMatch.usd_price)) &&
          Number(ownLaunchMatch.usd_price) > 0
            ? Number(ownLaunchMatch.usd_price)
            : null);

        // External tokens use DEX, indexed Ekubo, then quote estimates.
        const quotePrice =
          fetchedMarketQuote?.estimatedUsdPrice != null &&
          Number.isFinite(fetchedMarketQuote.estimatedUsdPrice) &&
          fetchedMarketQuote.estimatedUsdPrice > 0
            ? fetchedMarketQuote.estimatedUsdPrice
            : null;

        const usdPrice = ownLaunchMatch
          ? factoryPrice
          : dexPrice ?? ekuboPrice ?? quotePrice;

        const factorySupplyRaw = ownLaunchMatch
          ? Number(ownLaunchMatch.tokenSupply ?? ownLaunchMatch.totalSupply)
          : Number.NaN;
        const factorySupply =
          Number.isFinite(factorySupplyRaw)
            ? factorySupplyRaw / Math.pow(10, decimals ?? 18)
            : null;

        const liquidityTokenAmount =
          liquidityToken?.liquidityToken != null &&
          Number.isFinite(Number(liquidityToken.liquidityToken))
            ? Number(liquidityToken.liquidityToken)
            : null;

        let calculatedLiquidityUsd: number | null = null;

        if (liquidityTokenAmount != null && usdPrice != null) {
          calculatedLiquidityUsd =
            liquidityTokenAmount * usdPrice;
        }

        const reportedLiquidityUsd =
          liquidityToken?.liquidityUsd != null &&
          Number.isFinite(Number(liquidityToken.liquidityUsd))
            ? Number(liquidityToken.liquidityUsd)
            : null;

        const finalToken: Token = {
          name:
            ekuboToken?.name ||
            dex?.token?.name ||
            scanToken.name ||
            scanToken.symbol ||
            "Unknown token",

          symbol:
            ekuboToken?.symbol ||
            dex?.token?.symbol ||
            scanToken.symbol ||
            "UNKNOWN",

          address,

          decimals,

          logo_url:
            savedProfile?.logo_url ||
            ownLaunchMatch?.logo_url ||
            ekuboToken?.logo_url ||
            scanToken.logo_url ||
            scanToken.logoUrl ||
            null,

          description: savedProfile?.description ?? ownLaunchMatch?.description ?? null,
          website_url: savedProfile?.website_url ?? ownLaunchMatch?.website_url ?? null,
          x_url: savedProfile?.x_url ?? ownLaunchMatch?.x_url ?? null,
          telegram_url: savedProfile?.telegram_url ?? ownLaunchMatch?.telegram_url ?? null,

          total_supply:
            ekuboToken?.total_supply ??
            starkscanSupply ??
            factorySupply ??
            initialToken?.total_supply ??
            null,

          usd_price: usdPrice,

          volume24hRaw: trendingToken?.volume24hRaw,

          liquidityToken: liquidityTokenAmount,

          liquidityUsd: ownLaunchMatch
            ? (kuboPoolData?.success && kuboPoolData.liquidityUsd != null && Number.isFinite(Number(kuboPoolData.liquidityUsd))
              ? Number(kuboPoolData.liquidityUsd)
              : null)
            : reportedLiquidityUsd ?? calculatedLiquidityUsd,
        };

        if (cancelled) return;

        setToken({
          ...finalToken,
          name: finalToken.name === "Unknown token" ? (initialToken?.name || ownLaunchMatch?.name || "Unknown token") : finalToken.name,
          symbol: finalToken.symbol === "UNKNOWN" ? (initialToken?.symbol || ownLaunchMatch?.symbol || "UNKNOWN") : finalToken.symbol,
        });
        setOwnLaunch(ownLaunchMatch ? {
          creator: ownLaunchMatch.creator,
          totalSupply: ownLaunchMatch.tokenSupply ?? ownLaunchMatch.totalSupply,
          blockNumber: Number(ownLaunchMatch.blockNumber),
          positionId: String(ownLaunchMatch.positionId),
          quoteSymbol: ownLaunchMatch.quoteSymbol === "STRK" ? "STRK" : "USDC",
          transactionHash: ownLaunchMatch.transactionHash,
        } : initialLaunch);
        setMarketQuote(fetchedMarketQuote);
        setDexData(dex);
      } catch (err) {
        if (cancelled) return;

        if (!initialToken) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load token details."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadDetails();

    return () => {
      cancelled = true;
    };
  }, [address, initialToken]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopyMessage("Address copied!");
      setTimeout(() => setCopyMessage(""), 2000);
    } catch {
      setCopyMessage("Could not copy address.");
    }
  }

  const volume = token ? getVolumeUsd(token) : null;

  const dexPriceAvailable =
    dexData?.priceUsd != null &&
    Number.isFinite(Number(dexData.priceUsd)) &&
    Number(dexData.priceUsd) > 0;

  const dexVolume =
    dexData?.volume24h != null &&
    Number.isFinite(Number(dexData.volume24h))
      ? Number(dexData.volume24h)
      : null;

  const dexLiquidity =
    dexData?.liquidityUsd != null &&
    Number.isFinite(Number(dexData.liquidityUsd))
      ? Number(dexData.liquidityUsd)
      : null;

  const usingEstimatedPrice =
    !dexPriceAvailable &&
    marketQuote?.estimatedUsdPrice != null &&
    token?.usd_price === marketQuote.estimatedUsdPrice;

  const factoryVolumeUsd = ownLaunch ? kuboVolume24hUsd : null;
  const displayedVolume = ownLaunch
    ? factoryVolumeUsd
    : dexVolume ?? volume;
  const displayedVolumeText = ownLaunch
    ? factoryVolumeUsd == null
      ? "Unavailable"
      : compactUsd(factoryVolumeUsd)
    : compactUsd(displayedVolume);

  const priceChange = ownLaunch
    ? native24hChange
    : dexData?.priceChange24h != null && Number.isFinite(Number(dexData.priceChange24h))
      ? Number(dexData.priceChange24h)
      : null;

  const nativeFdvUsd =
    token?.usd_price != null && token.total_supply != null
      ? Number(token.usd_price) * Number(token.total_supply)
      : dexData?.fdv ?? dexData?.marketCap ?? null;

  const displayedTokenPrice =
    token != null && token.usd_price != null && Number.isFinite(Number(token.usd_price)) && Number(token.usd_price) > 0
      ? formatUsd(Number(token.usd_price))
      : "Unavailable";

  return (
    <main className="kubofun-theme-page min-h-screen bg-[#101A2A] text-[#F4F0E6]">
      <div className="mx-auto max-w-[1500px] px-4 py-6 md:px-6">
        {loading && (
          <div className="rounded-2xl border border-[#D8B65C] p-12 text-center text-[#F4F0E6]">
            Loading token details...
          </div>
        )}

        {error && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-8">
            <h2 className="text-xl font-bold text-red-700">Token details unavailable</h2>
            <p className="mt-3 text-sm text-[#F4F0E6]">{error}</p>
            <Link href="/" className="mt-6 inline-block text-sm text-[#F4F0E6]">Return to markets</Link>
          </div>
        )}

        {!loading && !error && token && (
          <>
            <section className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D8B65C] bg-[#142238] p-5">
              <div className="flex min-w-0 items-center gap-4">
                {token.logo_url ? (
                  <img src={token.logo_url || ""} alt={token.symbol} className="h-14 w-14 rounded-full bg-[#101A2A] object-cover" />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#101A2A] text-2xl font-bold text-[#F4F0E6]">
                    {token.symbol.slice(0, 1) || "?"}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-2xl font-black">{token.name}<VerifiedBadge address={address} /></h1>
                    <span className="rounded-md bg-[#101A2A] px-2 py-1 text-xs font-semibold text-[#F4F0E6]">{token.symbol}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#F4F0E6]">
                    <span>{token.symbol} / {ownLaunch?.quoteSymbol ?? "STRK"}</span>
                    <span className="font-mono">{shortAddress(address)}</span>
                    <button onClick={copyAddress} className="text-[#F4F0E6] hover:text-[#c58a08]">Copy</button>
                    {copyMessage && <span className="text-[#F4F0E6]">{copyMessage}</span>}
                  </div>
                  <TokenMetadataInlineEditor
                    tokenAddress={address}
                    profile={token}
                    creatorAddress={ownLaunch?.creator}
                    transactionHash={ownLaunch?.transactionHash}
                    onSaved={(next) => setToken((current) => current ? { ...current, ...next } : current)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={watched}
                  onClick={() => {
                    if (!token) return;
                    setWatched(toggleWatchlist({ address, name: token.name, symbol: token.symbol, logoUrl: token.logo_url }));
                  }}
                  className="rounded-lg border border-[#D6B66C]/40 px-4 py-2 text-sm font-semibold text-[#D6B66C] transition hover:bg-[#D6B66C]/10"
                >
                  {watched ? "★ Saved" : "☆ Add to watchlist"}
                </button>
                <button type="button" onClick={() => { setActiveTab("community"); document.getElementById("token-community")?.scrollIntoView({ behavior: "smooth" }); }} className="rounded-lg bg-[#D6B66C] px-4 py-2 text-sm font-bold text-[#101A2A] shadow-lg transition hover:-translate-y-0.5">💬 Join the talk</button>
                <a href={`https://x.com/intent/post?text=${encodeURIComponent(`Talking about $${token.symbol} on KuboFun`)}&url=${encodeURIComponent(`https://kubofun.app/token/${address}`)}`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/10 px-4 py-2 text-sm font-semibold transition hover:-translate-y-0.5">Share on X</a>
                <Link href="/markets" className="rounded-lg border border-white/10 px-4 py-2 text-sm text-[#F4F0E6] hover:bg-[#101A2A]">← Markets</Link>
              </div>
            </section>

            <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
              <div className="rounded-xl border border-[#D8B65C] bg-[#142238] p-4">
                <p className="text-xs text-[#F4F0E6]">Market cap</p>
                <p className="mt-2 text-xl font-bold">{ownLaunch && nativeFdvUsd != null ? compactUsd(nativeFdvUsd) : dexData?.marketCap != null || dexData?.fdv != null ? compactUsd(dexData.marketCap ?? dexData.fdv) : "Unavailable"}</p>
                <p className="mt-1 text-[11px] text-[#F4F0E6]">{ownLaunch && nativeFdvUsd != null ? "KuboFun direct-Ekubo FDV (USD)" : dexData?.marketCap != null ? "DEX Screener" : dexData?.fdv != null ? "Reported FDV" : "USD conversion unavailable"}</p>
              </div>
              <div className="rounded-xl border border-[#D8B65C] bg-[#142238] p-4">
                <p className="text-xs text-[#F4F0E6]">24h change</p>
                <p className={`mt-2 text-xl font-bold ${priceChange == null ? "text-[#F4F0E6]" : priceChange >= 0 ? "text-[#F4F0E6]" : "text-red-400"}`}>
                  {priceChange == null ? (ownLaunch ? "No earlier trades" : "Unavailable") : `${priceChange > 0 ? "+" : ""}${priceChange.toFixed(2)}%`}
                </p>
                <p className="mt-1 text-[11px] text-[#F4F0E6]">Price movement</p>
              </div>
              <div className="rounded-xl border border-[#D8B65C] bg-[#142238] p-4">
                <p className="text-xs text-[#F4F0E6]">Volume 24h</p>
                <p className="mt-2 text-xl font-bold">{displayedVolumeText}</p>
                <p className="mt-1 text-[11px] text-[#F4F0E6]">Reported trading volume</p>
              </div>
              <div className="rounded-xl border border-[#D8B65C] bg-[#142238] p-4">
                <p className="text-xs text-[#F4F0E6]">Price</p>
                <p className="mt-2 text-xl font-bold text-[#F4F0E6]">{displayedTokenPrice}</p>
                <p className="mt-1 text-[11px] text-[#F4F0E6]">{token?.usd_price != null ? (ownLaunch ? "KuboFun Ekubo pool" : dexPriceAvailable ? "DEX Screener" : usingEstimatedPrice ? "Ekubo quote estimate" : "USD indexed price") : ownLaunch ? "KuboFun pool price unavailable" : "Price feed unavailable"}</p>
              </div>
            </section>

            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
              <div className="min-w-0">
                <TokenChart
                  key={normalizeAddress(address)}
                  tokenAddress={address}
                  quoteAsset={ownLaunch?.quoteSymbol ?? null}
                  positionId={ownLaunch?.positionId ?? null}
                />
                <section id="token-community" className="mt-5 scroll-mt-24 overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A]">
                  <div className="flex flex-wrap gap-1 border-b border-white/10 p-3">
                    {([
                      ["community", "💬 Community"],
                      ["trades", "Trades"],
                      ["your-trades", "Your trades"],
                      ["top-traders", "Top traders"],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        onClick={() => setActiveTab(key)}
                        className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${activeTab === key ? "bg-[#D8B65C] text-[#101A2A]" : "text-[#F4F0E6] hover:bg-[#17263A]/10"}`}
                      >
                        {label}
                      </button>
                    ))}
                    <Link
                      href={`/token/${encodeURIComponent(address)}/holders?decimals=${token.decimals ?? 18}`}
                      className="rounded-lg px-4 py-2.5 text-sm font-semibold text-[#F4F0E6] transition hover:bg-[#17263A]/10"
                    >
                      Holders <span aria-hidden="true">↗</span>
                    </Link>
                  </div>

                  <div className={activeTab === "community" ? "px-3 pb-3 sm:px-4 [&>section]:mt-3" : "hidden"}>
                    <TokenSocialFeed tokenAddress={address} tokenSymbol={token.symbol} />
                  </div>

                  {activeTab === "trades" && (
                    <div className="p-6">
                      {ownLaunch ? (
                        <LaunchTradeHistory
                          tokenAddress={address}
                          tokenSymbol={token.symbol}
                          quoteAsset={ownLaunch.quoteSymbol}
                          positionId={ownLaunch.positionId}
                        />
                      ) : (
                        <p className="py-8 text-center text-sm text-slate-400">
                          This trade-history view indexes KuboFun factory launches. External-token trades are not indexed here.
                        </p>
                      )}
                    </div>
                  )}

                  {activeTab === "your-trades" && (
                    <div className="p-6">
                      {ownLaunch ? (
                        <LaunchTradeHistory tokenAddress={address} tokenSymbol={token.symbol} quoteAsset={ownLaunch.quoteSymbol} positionId={ownLaunch.positionId} view="wallet" />
                      ) : (
                        <p className="py-8 text-center text-sm text-slate-400">Wallet trade history is available for KuboFun launches.</p>
                      )}
                    </div>
                  )}

                  {activeTab === "top-traders" && (
                    <div className="p-6">
                      {ownLaunch ? (
                        <LaunchTradeHistory tokenAddress={address} tokenSymbol={token.symbol} quoteAsset={ownLaunch.quoteSymbol} positionId={ownLaunch.positionId} view="top-traders" />
                      ) : (
                        <p className="py-8 text-center text-sm text-slate-400">Top trader rankings are available for KuboFun launches.</p>
                      )}
                    </div>
                  )}
                </section>

                {ownLaunch && (
                  <details className="mt-5 rounded-2xl border border-white/10 p-4">
                    <summary className="cursor-pointer text-sm font-semibold">Holder rewards and creator tools</summary>
                    <div className="mt-2">
                {ownLaunch && (
                  <CreatorFeeSettings
                    creator={ownLaunch.creator}
                    positionId={ownLaunch.positionId}
                    launchTokenAddress={address}
                    quoteSymbol={ownLaunch.quoteSymbol}
                  />
                )}
                {ownLaunch && token && (
                  <HolderRewardsManager
                    creator={ownLaunch.creator}
                    positionId={ownLaunch.positionId}
                    launchTokenAddress={address}
                    launchTokenSymbol={token.symbol}
                    quoteSymbol={ownLaunch.quoteSymbol}
                  />
                )}
                {ownLaunch && token && (
                  <HolderRewardsClaim
                    positionId={ownLaunch.positionId}
                    launchTokenAddress={address}
                    launchTokenSymbol={token.symbol}
                    quoteSymbol={ownLaunch.quoteSymbol}
                  />
                )}
                    </div>
                  </details>
                )}
              </div>

              <aside className="overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A] xl:sticky xl:top-5">
                <div className="border-b border-white/10 p-5">
                  <p className="text-xs font-semibold uppercase tracking-widest text-[#F4F0E6]">Trade token</p>
                  <h2 className="mt-1 text-xl font-bold">Buy / Sell {token.symbol}</h2>
                  <p className="mt-2 text-xs leading-5 text-[#F4F0E6]">Trading is routed through the token&apos;s available Starknet pool.</p>
                </div>
                <div className="space-y-4 p-5">
                  <ExternalTokenTrade
                    tokenAddress={address}
                    tokenSymbol={token.symbol}
                    tokenName={token.name}
                    tokenDecimals={token.decimals ?? 18}
                    quoteSymbol={ownLaunch?.quoteSymbol ?? "STRK"}
                  />
                </div>
              </aside>
            </div>

            <section className="mt-5 grid gap-3 rounded-2xl border border-[#D8B65C] bg-[#142238] p-5 md:grid-cols-3">
              <div>
                <p className="text-xs text-[#F4F0E6]">Total supply</p>
                <p className="mt-1 font-bold">{token.total_supply != null ? Number(token.total_supply).toLocaleString("en-US", { maximumFractionDigits: 4 }) : "Unavailable"}</p>
              </div>
              <div>
                <p className="text-xs text-[#F4F0E6]">Pool</p>
                <p className="mt-1 font-bold">{dexData?.mainPool?.dex || "Ekubo / indexed Starknet pools"}</p>
              </div>
              <div>
                <p className="text-xs text-[#F4F0E6]">Creator</p>
                {ownLaunch ? (
                  <a
                    href={`https://voyager.online/contract/${ownLaunch.creator}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 block break-all font-mono text-xs text-[#F4F0E6] hover:text-[#c58a08]"
                  >
                    {shortAddress(ownLaunch.creator)}
                  </a>
                ) : (
                  <p className="mt-1 text-sm text-[#F4F0E6]">Creator address is not currently indexed.</p>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      <footer className="mt-16 border-t border-white/10 bg-[#101A2A] px-5 py-8">
        <div className="mx-auto max-w-6xl">
          <p className="font-black tracking-tight">
            KUBO<span className="text-[#C99A2E]">FUN</span>
          </p>
          <p className="mt-2 text-xs text-[#F4F0E6]">
            Built for the Starknet ecosystem.
          </p>
        </div>
      </footer>
    </main>
  );
}

export default function TokenDetailsClient({
  address,
  initialToken,
  initialLaunch,
  initialPoolStats,
}: {
  address: string;
  initialToken: Token | null;
  initialLaunch: OwnLaunch | null;
  initialPoolStats: InitialPoolStats | null;
}) {
  return <TokenDetailsContent address={address} initialToken={initialToken} initialLaunch={initialLaunch} initialPoolStats={initialPoolStats} />;
}
