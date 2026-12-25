"use client";

import Link from "next/link";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

type Holder = { address: string; balanceRaw: string };
type HolderResponse = {
  success?: boolean;
  holders?: Holder[];
  holdersCount?: number;
  totalSupplyRaw?: string;
  pinnedBlock?: number;
  supplyVerified?: boolean;
  error?: string;
};

function formatTokenAmount(raw: string, decimals: number) {
  const value = BigInt(raw);
  const unit = 10n ** BigInt(decimals);
  const whole = value / unit;
  const suffixes = ["", "K", "M", "B", "T"];
  let tier = 0;
  while (tier < suffixes.length - 1 && whole >= 10n ** BigInt((tier + 1) * 3)) {
    tier += 1;
  }

  if (tier === 0) {
    const rounded = (value * 100n + unit / 2n) / unit;
    const integer = rounded / 100n;
    const fraction = (rounded % 100n).toString().padStart(2, "0").replace(/0+$/, "");
    return fraction
      ? integer.toLocaleString("en-US") + "." + fraction
      : integer.toLocaleString("en-US");
  }

  let divisor = unit * 10n ** BigInt(tier * 3);
  let rounded = (value * 100n + divisor / 2n) / divisor;
  if (rounded >= 100000n && tier < suffixes.length - 1) {
    tier += 1;
    divisor = unit * 10n ** BigInt(tier * 3);
    rounded = (value * 100n + divisor / 2n) / divisor;
  }
  const integer = rounded / 100n;
  const fraction = (rounded % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return (fraction ? integer.toString() + "." + fraction : integer.toString()) + suffixes[tier];
}

export default function TokenHoldersPage() {
  const params = useParams<{ address: string }>();
  const searchParams = useSearchParams();
  const address = decodeURIComponent(String(params.address || ""));
  const decimalsParam = Number(searchParams.get("decimals") ?? "18");
  const decimals = Number.isInteger(decimalsParam) && decimalsParam >= 0 && decimalsParam <= 36
    ? decimalsParam
    : 18;

  const [data, setData] = useState<HolderResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!address) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch("/api/starkscan/token-holders?address=" + encodeURIComponent(address), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load holders.");
        return result as HolderResponse;
      })
      .then(setData)
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setError(friendlyMessage(cause, "Could not load holders."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [address]);

  const holders = useMemo(() => data?.holders ?? [], [data]);

  async function copyAddress(wallet: string) {
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(wallet);
      window.setTimeout(() => setCopied((current) => current === wallet ? "" : current), 1600);
    } catch {
      setError("Could not copy this wallet address.");
    }
  }

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)] md:px-8">
      <div className="mx-auto max-w-5xl">
        <Link
          href={"/token/" + encodeURIComponent(address)}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--accent)] transition hover:text-[var(--accent)]"
        >
          <span aria-hidden="true">←</span> Back to token
        </Link>

        <header className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">Token distribution</p>
            <h1 className="mt-2 text-3xl font-bold">Holders</h1>
            <p className="mt-2 break-all font-mono text-xs text-[var(--muted)]">{address}</p>
          </div>
          {!loading && !error && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              <p className="text-xs text-[var(--muted)]">Total holders</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{data?.holdersCount ?? holders.length}</p>
            </div>
          )}
        </header>

        <section className="mt-6 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-4 md:px-6">
            <div>
              <h2 className="font-semibold">Wallet balances</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">Sorted by token balance, highest first</p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              disabled={loading}
              className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-[var(--accent)] transition hover:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] disabled:opacity-50"
            >
              Refresh
            </button>
          </div>

          {loading && (
            <div className="px-6 py-16 text-center text-sm text-[var(--muted)]">Loading wallet balances…</div>
          )}
          {!loading && error && (
            <div className="px-6 py-12 text-center">
              <p className="text-sm text-rose-300">{error}</p>
              <button onClick={() => window.location.reload()} className="mt-4 text-sm font-semibold text-[var(--accent)]">Try again</button>
            </div>
          )}
          {!loading && !error && holders.length === 0 && (
            <div className="px-6 py-12 text-center text-sm text-[var(--muted)]">No token holders found.</div>
          )}
          {!loading && !error && holders.length > 0 && (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] md:px-6">
                <span>Wallet address</span>
                <span className="text-right">Balance</span>
              </div>
              <div className="divide-y divide-[var(--border)]">
                {holders.map((holder, index) => (
                  <div key={holder.address} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-4 md:px-6">
                    <div className="min-w-0">
                      <p className="mb-1 text-[10px] text-[var(--muted)]">#{index + 1}</p>
                      <p className="break-all font-mono text-xs leading-5 text-[var(--foreground)] md:text-sm">{holder.address}</p>
                    </div>
                    <div className="text-right">
                      <p className="whitespace-nowrap text-sm font-semibold tabular-nums text-[var(--accent)] md:text-base">
                        {formatTokenAmount(holder.balanceRaw, decimals)}
                      </p>
                      <button
                        type="button"
                        onClick={() => void copyAddress(holder.address)}
                        className="mt-1 text-[11px] text-[var(--muted)] transition hover:text-[var(--accent)]"
                      >
                        {copied === holder.address ? "Copied" : "Copy address"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-[var(--border)] px-4 py-4 text-xs text-[var(--muted)] md:px-6">
                {data?.supplyVerified
                  ? "Balances reconciled against the token's total supply."
                  : "Holder balances are reconstructed from indexed transfer history and could not be fully reconciled against total supply."}
                {data?.pinnedBlock != null && <span className="ml-1">Snapshot block {data.pinnedBlock.toLocaleString("en-US")}.</span>}
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
