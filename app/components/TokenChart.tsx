"use client";

import { useEffect, useState } from "react";

export default function TokenChart({
  tokenAddress,
}: {
  tokenAddress: string;
  quoteAsset?: "STRK" | "USDC" | null;
  positionId?: string | null;
}) {
  const [dexPairAddress, setDexPairAddress] = useState("");
  const [loading, setLoading] = useState(true);
  const [lookupError, setLookupError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setDexPairAddress("");
    setLookupError("");
    setLoading(true);

    fetch(`/api/dexscreener/token?address=${encodeURIComponent(tokenAddress)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result?.success) {
          throw new Error(result?.error || "Could not find this token on DEX Screener.");
        }
        if (!cancelled && result?.found && result?.mainPool?.pairAddress) {
          setDexPairAddress(String(result.mainPool.pairAddress));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLookupError(error instanceof Error ? error.message : "Could not load DEX Screener chart.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tokenAddress]);

  return (
    <section className="overflow-hidden rounded-xl border border-white/10 bg-[#101A2A]">
      {dexPairAddress ? (
        <iframe
          key={`${tokenAddress}-${dexPairAddress}`}
          title="DEX Screener token chart"
          src={`https://dexscreener.com/starknet/${encodeURIComponent(dexPairAddress)}?embed=1&theme=dark&trades=1&info=1`}
          className="h-[620px] w-full border-0"
          loading="lazy"
          allow="clipboard-write"
        />
      ) : loading ? (
        <div className="flex h-[620px] items-center justify-center text-sm text-slate-400">
          Loading DEX Screener chart...
        </div>
      ) : (
        <div className="flex h-[620px] flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-sm font-semibold text-[#F4F0E6]">
            DEX Screener chart unavailable
          </p>
          <p className="max-w-lg text-xs text-slate-400">
            {lookupError || "DEX Screener has not indexed a trading pair for this token yet."}
          </p>
        </div>
      )}
    </section>
  );
}
