
"use client";

import CreatorFeeSettings from "@/app/components/CreatorFeeSettings";
import HolderRewardsManager from "@/app/components/HolderRewardsManager";
import HolderRewardsClaim from "@/app/components/HolderRewardsClaim";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import TokenChart from "@/app/components/TokenChart";
import BubbleMap from "@/app/components/BubbleMap";
import ExternalTokenTrade from "@/app/components/ExternalTokenTrade";

type Token = {
  name: string;
  symbol: string;
  address: string;
  decimals: number | null;
  logo_url?: string | null;
  total_supply?: number | string | null;
  usd_price?: number | null;
  volume24hRaw?: string;
  liquidityToken?: number | null;
  liquidityUsd?: number | null;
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


function formatStrk(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "Unavailable";

  return new Intl.NumberFormat("en-US", {
    maximumSignificantDigits: 10,
    minimumSignificantDigits: 1,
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


function TokenDetailsContent() {
  const params = useParams();
  const address = decodeURIComponent(String(params.address || ""));

  const [token, setToken] = useState<Token | null>(null);
  const [marketQuote, setMarketQuote] = useState<MarketQuote | null>(null);
  const [dexData, setDexData] = useState<DexScreenerData | null>(null);
  const [ownLaunch, setOwnLaunch] = useState<{ sale: string | null; creator: string; totalSupply: string; blockNumber: number; positionId: string; quoteSymbol: "STRK" | "USDC" } | null>(null);
  const [launchpadData, setLaunchpadData] = useState<any>(null);
  const [native24hChange, setNative24hChange] = useState<number | null>(null);
  const [kuboVolume24hUsd, setKuboVolume24hUsd] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [activeTab, setActiveTab] = useState<"trades" | "holders" | "your-trades" | "top-traders">("trades");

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

  useEffect(() => {
    if (!address) return;

    let cancelled = false;

    async function loadLaunchpadData() {
      try {
        const response = await fetch(
          `/api/launchpad/token?address=${encodeURIComponent(address)}`,
          { cache: "no-store" }
        );
        const result = await response.json().catch(() => null);

        if (!cancelled && response.ok && result?.success) {
          setLaunchpadData(result);
        }
      } catch (err) {
        console.warn("Launchpad data request failed:", err);
      }
    }

    void loadLaunchpadData();

    return () => {
      cancelled = true;
    };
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
  }, [address, ownLaunch?.quoteSymbol]);

  useEffect(() => {
    if (!address) {
      setError("No token contract address was provided.");
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadDetails() {
      try {
        setLoading(true);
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
        ]);

        const [
          tokensData,
          trendingData,
          liquidityData,
          scanData,
          dexResult,
          marketData,
          launchesData,
        ] = await Promise.all([
          tokensResponse.json().catch(() => null),
          trendingResponse.json().catch(() => null),
          liquidityResponse.json().catch(() => null),
          scanResponse.json().catch(() => null),
          dexResponse.json().catch(() => null),
          marketResponse.json().catch(() => null),
          launchesResponse.json().catch(() => null),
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

        let kuboPoolData: any = null;
        if (ownLaunchMatch?.quoteSymbol) {
          const poolResponse = await fetch(
            `/api/kubo/pool?token=${encodeURIComponent(address)}&quoteAsset=${encodeURIComponent(ownLaunchMatch.quoteSymbol)}&interval=300`,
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

        if (!ekuboToken && !scanAvailable && !dex && !ownLaunchMatch) {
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

        // Kubo launches are valued only from their direct Ekubo pool. External DEX
        // prices are reserved for tokens that were not launched through Kubo.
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
            ekuboToken?.logo_url ||
            scanToken.logo_url ||
            scanToken.logoUrl ||
            null,

          total_supply:
            ekuboToken?.total_supply ??
            starkscanSupply ??
            (ownLaunchMatch ? Number(BigInt(ownLaunchMatch.tokenSupply ?? ownLaunchMatch.totalSupply)) / Math.pow(10, decimals ?? 18) : null),

          usd_price: usdPrice,

          volume24hRaw: trendingToken?.volume24hRaw,

          liquidityToken: liquidityTokenAmount,

          liquidityUsd:
            (ownLaunchMatch?.liquidityUsd != null && Number.isFinite(Number(ownLaunchMatch.liquidityUsd))
              ? Number(ownLaunchMatch.liquidityUsd)
              : null) ?? reportedLiquidityUsd ?? calculatedLiquidityUsd,
        };

        if (cancelled) return;

        setToken({
          ...finalToken,
          name: finalToken.name === "Unknown token" && ownLaunchMatch ? (ownLaunchMatch.name || "Unknown token") : finalToken.name,
          symbol: finalToken.symbol === "UNKNOWN" && ownLaunchMatch ? (ownLaunchMatch.symbol || "UNKNOWN") : finalToken.symbol,
        });
        setOwnLaunch(ownLaunchMatch ? {
          sale: ownLaunchMatch.sale ?? null,
          creator: ownLaunchMatch.creator,
          totalSupply: ownLaunchMatch.tokenSupply ?? ownLaunchMatch.totalSupply,
          blockNumber: Number(ownLaunchMatch.blockNumber),
          positionId: String(ownLaunchMatch.positionId),
          quoteSymbol: ownLaunchMatch.quoteSymbol === "STRK" ? "STRK" : "USDC",
        } : null);
        setMarketQuote(fetchedMarketQuote);
        setDexData(dex);
      } catch (err) {
        if (cancelled) return;

        setError(
          err instanceof Error
            ? err.message
            : "Unable to load token details."
        );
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
  }, [address]);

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

  const nativePriceStrk =
    launchpadData?.curve?.priceSTRK != null &&
    Number.isFinite(Number(launchpadData.curve.priceSTRK)) &&
    Number(launchpadData.curve.priceSTRK) > 0
      ? Number(launchpadData.curve.priceSTRK)
      : null;

  const nativeMarketCapStrk =
    launchpadData?.curve?.marketCapSTRK != null &&
    Number.isFinite(Number(launchpadData.curve.marketCapSTRK)) &&
    Number(launchpadData.curve.marketCapSTRK) > 0
      ? Number(launchpadData.curve.marketCapSTRK)
      : null;

  const nativeFdvUsd = ownLaunch
    ? token?.usd_price != null && token.total_supply != null
      ? Number(token.usd_price) * Number(token.total_supply)
      : null
    : launchpadData?.curve?.fdvUSD != null &&
      Number.isFinite(Number(launchpadData.curve.fdvUSD)) &&
      Number(launchpadData.curve.fdvUSD) > 0
      ? Number(launchpadData.curve.fdvUSD)
      : null;

  const displayedTokenPrice =
    token != null && token.usd_price != null && Number.isFinite(Number(token.usd_price)) && Number(token.usd_price) > 0
      ? formatUsd(Number(token.usd_price))
      : !ownLaunch && nativePriceStrk != null
        ? `${formatStrk(nativePriceStrk)} STRK`
        : "Unavailable";

  return (
    <main className="min-h-screen bg-[#101A2A] text-[#F4F0E6]">
      <header className="border-b border-white/10 bg-[#101A2A]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
          <a
            href="/"
            className="ml-auto rounded-lg border border-white/10 px-4 py-2 text-sm text-[#F4F0E6] hover:bg-[#101A2A]"
          >
            ← Back to tokens
          </a>
        </div>
      </header>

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
            <a href="/" className="mt-6 inline-block text-sm text-[#F4F0E6]">Return to markets</a>
          </div>
        )}

        {!loading && !error && token && (
          <>
            <section className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D8B65C] bg-[#142238] p-5">
              <div className="flex min-w-0 items-center gap-4">
                {(launchpadData?.metadata?.logoUrl || launchpadData?.metadata?.logo_url || token.logo_url) ? (
                  <img src={launchpadData?.metadata?.logoUrl || launchpadData?.metadata?.logo_url || token.logo_url || ""} alt={token.symbol} className="h-14 w-14 rounded-full bg-[#101A2A] object-cover" />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#101A2A] text-2xl font-bold text-[#F4F0E6]">
                    {token.symbol.slice(0, 1) || "?"}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-2xl font-black">{token.name}</h1>
                    <span className="rounded-md bg-[#101A2A] px-2 py-1 text-xs font-semibold text-[#F4F0E6]">{token.symbol}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#F4F0E6]">
                    <span>{token.symbol} / STRK</span>
                    <span className="font-mono">{shortAddress(address)}</span>
                    <button onClick={copyAddress} className="text-[#F4F0E6] hover:text-[#c58a08]">Copy</button>
                    {copyMessage && <span className="text-[#F4F0E6]">{copyMessage}</span>}
                  </div>
                </div>
              </div>
              <a href="/" className="rounded-lg border border-white/10 px-4 py-2 text-sm text-[#F4F0E6] hover:bg-[#101A2A]">← Markets</a>
            </section>

            <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
              <div className="rounded-xl border border-[#D8B65C] bg-[#142238] p-4">
                <p className="text-xs text-[#F4F0E6]">Market cap</p>
                <p className="mt-2 text-xl font-bold">{ownLaunch && nativeFdvUsd != null ? compactUsd(nativeFdvUsd) : dexData?.marketCap != null || dexData?.fdv != null ? compactUsd(dexData.marketCap ?? dexData.fdv) : "Unavailable"}</p>
                <p className="mt-1 text-[11px] text-[#F4F0E6]">{ownLaunch && nativeFdvUsd != null ? "Kubo direct-Ekubo FDV (USD)" : dexData?.marketCap != null ? "DEX Screener" : dexData?.fdv != null ? "Reported FDV" : "USD conversion unavailable"}</p>
              </div>
              <div className="rounded-xl border border-[#D8B65C] bg-[#142238] p-4">
                <p className="text-xs text-[#F4F0E6]">24h change</p>
                <p className={`mt-2 text-xl font-bold ${priceChange == null ? "text-[#F4F0E6]" : priceChange >= 0 ? "text-[#F4F0E6]" : "text-red-400"}`}>
                  {priceChange == null ? (ownLaunch ? "New / no 24h baseline" : "Unavailable") : `${priceChange > 0 ? "+" : ""}${priceChange.toFixed(2)}%`}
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
                <p className="mt-1 text-[11px] text-[#F4F0E6]">{token?.usd_price != null ? (ownLaunch ? "Kubo Ekubo pool" : dexPriceAvailable ? "DEX Screener" : usingEstimatedPrice ? "Ekubo quote estimate" : "USD indexed price") : ownLaunch ? "Kubo pool price unavailable" : nativePriceStrk != null ? "Live Ekubo pool" : "Price feed unavailable"}</p>
              </div>
            </section>

            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
              <div className="min-w-0">
                <TokenChart
                  key={normalizeAddress(address)}
                  tokenAddress={address}
                  saleAddress={ownLaunch?.sale ?? null}
                  launchBlock={ownLaunch?.blockNumber ?? null}
                  tokenDecimals={token.decimals ?? 18}
                  quoteAsset={ownLaunch?.quoteSymbol ?? null}
                />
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

                <section className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A]">
                  <div className="flex flex-wrap gap-1 border-b border-white/10 p-3">
                    {([
                      ["trades", "Trades"],
                      ["holders", "Holders"],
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
                  </div>

                  {activeTab === "trades" && (
                    <div className="p-6">
                      <div className="rounded-xl border border-white/10 bg-[#17263A] p-6">
                        <h2 className="font-semibold">Ekubo swap history</h2>
                        <p className="mt-2 text-sm text-slate-400">Verified wallet-level swap events are not indexed by Kubo yet. Price candles and 24-hour volume are sourced from Ekubo market data.</p>
                      </div>
                    </div>
                  )}

                  {activeTab === "holders" && (
                    <div className="p-4 md:p-5">
                      <div className="mb-4">
                        <h2 className="font-bold">Holder distribution</h2>
                        <p className="mt-1 text-xs text-[#F4F0E6]">Select any bubble to inspect that wallet.</p>
                      </div>
                      <BubbleMap tokenAddress={address} decimals={token.decimals} symbol={token.symbol} />
                    </div>
                  )}

                  {activeTab === "your-trades" && (
                    <div className="p-8 text-center">
                      <h2 className="font-bold">Your trades</h2>
                      <p className="mt-2 text-sm text-[#F4F0E6]">Connect a wallet and complete a swap to see your token trading history here. Wallet-based trade history is not connected yet.</p>
                    </div>
                  )}

                  {activeTab === "top-traders" && (
                    <div className="p-8 text-center">
                      <h2 className="font-bold">Top traders</h2>
                      <p className="mt-2 text-sm text-[#F4F0E6]">Top trader rankings will appear here once indexed swap data is available.</p>
                    </div>
                  )}
                </section>
              </div>

              <aside className="overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A] xl:sticky xl:top-5">
                <div className="border-b border-white/10 p-5">
                  <p className="text-xs font-semibold uppercase tracking-widest text-[#F4F0E6]">Trade token</p>
                  <h2 className="mt-1 text-xl font-bold">Buy / Sell {token.symbol}</h2>
                  <p className="mt-2 text-xs leading-5 text-[#F4F0E6]">Trading is routed through the available Starknet Ekubo pool.</p>
                </div>
                <div className="space-y-4 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-[#F4F0E6]">Price</span>
                    <strong className="text-sm">{displayedTokenPrice}</strong>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-[#101A2A] p-3">
                      <p className="text-[10px] uppercase text-[#F4F0E6]">24h volume</p>
                      <p className="mt-1 text-sm font-bold">{displayedVolumeText}</p>
                    </div>
                    <div className="rounded-lg bg-[#101A2A] p-3">
                      <p className="text-[10px] uppercase text-[#F4F0E6]">Liquidity</p>
                      <p className="mt-1 text-sm font-bold">{compactUsd(ownLaunch ? token.liquidityUsd ?? dexLiquidity : dexLiquidity ?? token.liquidityUsd)}</p>
                    </div>
                  </div>
                  <ExternalTokenTrade
                    tokenAddress={address}
                    tokenSymbol={token.symbol}
                    tokenName={token.name}
                    tokenDecimals={token.decimals ?? 18}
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
          <p className="font-black">
            KUBO<span className="text-[#C99A2E]">.FUN</span>
          </p>
          <p className="mt-2 text-xs text-[#F4F0E6]">
            Built for the Starknet ecosystem.
          </p>
        </div>
      </footer>
    </main>
  );
}

export default function TokenDetailsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#101A2A] text-[#F4F0E6]">
          Loading token details...
        </div>
      }
    >
      <TokenDetailsContent />
    </Suspense>
  );
}
