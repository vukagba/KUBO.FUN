"use client";

import { useCallback, useEffect, useState } from "react";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { readChildTokenBalance } from "@/lib/portfolio-treasury/read";

const KUBO_TOKEN = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const STRK_TOKEN = KUBO_CHAIN_CONFIG.mainnet.strk;

type Wallet = { id: number; address: string };
type TokenRead = { value: string | null; error: string | null };
type WalletRead = { kubo: TokenRead; strk: TokenRead; loading: boolean };

const EMPTY_READ: TokenRead = { value: null, error: null };

function formatBalance(raw: bigint): string {
  const scale = 10n ** 18n;
  const whole = raw / scale;
  const fraction = (raw % scale).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString("en-US")}.${fraction}` : whole.toLocaleString("en-US");
}

export default function SmartAccountWalletBalances({ wallets }: { wallets: Wallet[] }) {
  const [reads, setReads] = useState<Record<number, WalletRead>>({});

  const refreshWallet = useCallback(async (wallet: Wallet) => {
    setReads((current) => ({
      ...current,
      [wallet.id]: {
        kubo: current[wallet.id]?.kubo ?? EMPTY_READ,
        strk: current[wallet.id]?.strk ?? EMPTY_READ,
        loading: true,
      },
    }));

    const [kuboResult, strkResult] = await Promise.allSettled([
      readChildTokenBalance(wallet.address, KUBO_TOKEN),
      readChildTokenBalance(wallet.address, STRK_TOKEN),
    ]);

    setReads((current) => ({
      ...current,
      [wallet.id]: {
        kubo: kuboResult.status === "fulfilled"
          ? { value: formatBalance(kuboResult.value), error: null }
          : { value: null, error: "KUBO balance unavailable" },
        strk: strkResult.status === "fulfilled"
          ? { value: formatBalance(strkResult.value), error: null }
          : { value: null, error: "STRK balance unavailable" },
        loading: false,
      },
    }));
  }, []);

  const walletKey = wallets.map((wallet) => `${wallet.id}:${wallet.address.toLowerCase()}`).join("|");

  useEffect(() => {
    for (const wallet of wallets) void refreshWallet(wallet);
    // walletKey changes only when the actual wallet set or an address changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletKey, refreshWallet]);

  if (!wallets.length) return null;

  return (
    <div className="mt-5 rounded-xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--foreground)" }}>
      <div className="mb-4">
        <h4 className="text-sm font-bold">All child wallet balances</h4>
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>Balances load automatically for every wallet. Refresh one wallet without changing your selection.</p>
      </div>
      <div className="grid gap-3">
        {wallets.map((wallet) => {
          const read = reads[wallet.id];
          return (
            <article key={wallet.id} className="rounded-xl border p-4" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold">Smart Account {wallet.id}</p>
                  <p className="mt-1 break-all font-mono text-[11px]" style={{ color: "var(--muted)" }}>{wallet.address}</p>
                </div>
                <button
                  type="button"
                  className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:cursor-wait disabled:opacity-50" style={{ borderColor: "var(--border)", color: "var(--accent)" }}
                  disabled={Boolean(read?.loading)}
                  onClick={() => void refreshWallet(wallet)}
                >
                  {read?.loading ? "Refreshing…" : "Refresh balances"}
                </button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border p-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted)" }}>KUBO</p>
                  <p className="mt-1 text-base font-bold tabular-nums">
                    {read?.kubo.error ?? (read?.kubo.value ?? (read?.loading ? "Loading…" : "Not loaded"))}
                  </p>
                </div>
                <div className="rounded-lg border p-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted)" }}>STRK · transaction fees</p>
                  <p className="mt-1 text-base font-bold tabular-nums">
                    {read?.strk.error ?? (read?.strk.value ?? (read?.loading ? "Loading…" : "Not loaded"))}
                  </p>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
