"use client";

import { useEffect, useState } from "react";

type PairResponse = {
  success?: boolean;
  found?: boolean;
  mainPool?: { pairAddress?: string };
  message?: string;
  error?: string;
};

export default function TokenChart({ tokenAddress }: {
  tokenAddress: string;
  quoteAsset?: "STRK" | "USDC" | null;
  positionId?: string | null;
}) {
  const [pairAddress, setPairAddress] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isLightTheme, setIsLightTheme] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const syncTheme = () => {
      setIsLightTheme(root.dataset.theme === "light" || root.classList.contains("light"));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setPairAddress("");

    fetch(`/api/dexscreener/token?address=${encodeURIComponent(tokenAddress)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const result = (await response.json()) as PairResponse;
        if (!response.ok || !result.success) {
          throw new Error(result.error || "Could not find this token on DEX Screener.");
        }
        if (!cancelled) {
          if (result.found && result.mainPool?.pairAddress) {
            setPairAddress(result.mainPool.pairAddress);
          } else {
            setError(result.message || "DEX Screener has not indexed a trading pair for this token yet.");
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load the DEX Screener chart.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [tokenAddress]);

  const chartUrl = pairAddress
    ? `https://dexscreener.com/starknet/${encodeURIComponent(pairAddress)}?embed=1&theme=${isLightTheme ? "light" : "dark"}&trades=1&info=1`
    : "";

  return (
    <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#101A2A]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <div>
          <h2 className="text-xl font-bold text-white">Price chart</h2>
          <p className="mt-1 text-xs text-slate-400">DEX Screener · Starknet · Live market chart</p>
        </div>
        {pairAddress && (
          <a
            href={`https://dexscreener.com/starknet/${encodeURIComponent(pairAddress)}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
          >
            Open full chart ↗
          </a>
        )}
      </div>
      {loading ? (
        <div className="flex h-[620px] items-center justify-center text-sm text-slate-400">
          Loading DEX Screener chart...
        </div>
      ) : error ? (
        <div className="flex h-[420px] flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-sm font-semibold text-white">DEX Screener chart unavailable</p>
          <p className="max-w-lg text-xs text-slate-400">{error}</p>
        </div>
      ) : (
        <iframe
          key={chartUrl}
          title="DEX Screener token chart"
          src={chartUrl}
          className="block h-[620px] w-full border-0"
          loading="lazy"
          allow="clipboard-write"
        />
      )}
    </section>
  );
}
