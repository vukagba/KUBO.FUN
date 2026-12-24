"use client";

import { useEffect, useMemo, useState } from "react";
import { RpcProvider } from "starknet";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { useWallet } from "../components/WalletProvider";
import {
  createSmartAccountWalletCall,
  smartAccountTokenPolicyCall,
} from "@/lib/portfolio-treasury/client";
import {
  readSmartAccountOverview,
  type SmartAccountOverview,
} from "@/lib/portfolio-treasury/read";
import {
  submitWalletTransaction,
  waitForSuccessfulTransaction,
} from "@/lib/starknet/wallet-transactions";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
};

type Props = {
  tokens: Token[];
  onConfirmed: () => void;
};

function parseAmount(value: string, decimals: number): bigint {
  if (!/^\d+(\.\d*)?$/.test(value.trim())) {
    throw new Error("Enter a valid token amount.");
  }
  const [whole, fraction = ""] = value.trim().split(".");
  if (fraction.length > decimals) {
    throw new Error("Too many decimal places for this token.");
  }
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export default function SmartAccountActions({ tokens, onConfirmed }: Props) {
  const { wallet, account } = useWallet();
  const [overview, setOverview] = useState<SmartAccountOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");
  const [selectedWalletId, setSelectedWalletId] = useState("");
  const [selectedTokenAddress, setSelectedTokenAddress] = useState("");
  const [maxPerTrade, setMaxPerTrade] = useState("");
  const [dailyLimit, setDailyLimit] = useState("");

  const selectedWallet = useMemo(
    () => overview?.wallets.find((item) => String(item.id) === selectedWalletId) ?? null,
    [overview, selectedWalletId],
  );
  const selectedToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === selectedTokenAddress.toLowerCase()) ?? null,
    [tokens, selectedTokenAddress],
  );

  async function refresh() {
    if (!account?.address) {
      setOverview(null);
      return;
    }
    setLoading(true);
    try {
      const result = await readSmartAccountOverview(account.address);
      setOverview(result);
      if (result.wallets.length) {
        const stillExists = result.wallets.some((item) => String(item.id) === selectedWalletId);
        if (!stillExists) setSelectedWalletId(String(result.wallets[result.wallets.length - 1].id));
      } else {
        setSelectedWalletId("");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read smart accounts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // Wallet identity is the only input to this initial read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.address]);

  async function submit(calls: Call[]) {
    if (!wallet || !account?.address) {
      throw new Error("Connect your Starknet owner wallet first.");
    }
    const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
    setTxHash(hash);
    await waitForSuccessfulTransaction(
      new RpcProvider({
        nodeUrl: process.env.NEXT_PUBLIC_STARKNET_RPC_URL || "https://api.zan.top/public/starknet-mainnet/rpc/v0_10",
      }),
      hash,
    );
    return hash;
  }

  async function createSmartAccount() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!account?.address) throw new Error("Connect your owner wallet first.");
      const preparedResponse = await fetch("/api/portfolio-treasury/session-keys/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownerAddress: account.address }),
      });
      const prepared = await preparedResponse.json();
      if (!preparedResponse.ok || !prepared.sessionId || !prepared.sessionPublicKey || !prepared.sessionExpiresAt) {
        throw new Error(prepared.error || "Secure session preparation failed.");
      }

      const expiry = Math.floor(new Date(prepared.sessionExpiresAt).getTime() / 1000);
      if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000)) {
        throw new Error("The prepared session expiry is invalid.");
      }

      await submit([createSmartAccountWalletCall(prepared.sessionPublicKey, String(expiry))]);
      const nextOverview = await readSmartAccountOverview(account.address);
      const created = nextOverview.wallets[nextOverview.wallets.length - 1];
      if (!created) throw new Error("The new smart account was not found after confirmation.");

      const activationResponse = await fetch("/api/portfolio-treasury/session-keys/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: prepared.sessionId,
          accountAddress: created.address,
        }),
      });
      const activation = await activationResponse.json();
      if (!activationResponse.ok || activation.status !== "active") {
        throw new Error(activation.error || "The on-chain account was created, but session activation needs attention.");
      }

      setOverview(nextOverview);
      setSelectedWalletId(String(created.id));
      setMessage(`Smart Account ${created.id} created. Its restricted 24/7 session is active. Allowlist tokens and set limits before trading.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Smart-account creation failed.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function configureToken() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !selectedToken) throw new Error("Choose a smart account and token.");
      const decimals = Math.max(0, Math.min(selectedToken.decimals ?? 18, 36));
      const max = parseAmount(maxPerTrade, decimals);
      const daily = parseAmount(dailyLimit, decimals);
      if (max <= 0n || daily < max || max > (1n << 128n) - 1n || daily > (1n << 128n) - 1n) {
        throw new Error("Limits must be positive u128 amounts, and the daily limit must be at least the per-trade limit.");
      }
      await submit([
        smartAccountTokenPolicyCall(selectedWallet.address, selectedToken.address, true, max, daily),
      ]);
      setMessage(`${selectedToken.symbol} is allowlisted on Smart Account ${selectedWallet.id} with owner-set limits.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Token permission update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeSession() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet) throw new Error("Choose a smart account.");
      await submit([{
        contract_address: selectedWallet.address,
        entry_point: "revoke_session",
        calldata: [],
      }]);
      setMessage(`Automated session revoked on Smart Account ${selectedWallet.id}. Owner recovery remains available.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Session revocation failed.");
    } finally {
      setBusy(false);
    }
  }

  const fieldClass = "mt-2 w-full rounded-xl border border-white/10 bg-[#0B1525] px-3 py-3 text-sm text-white outline-none focus:border-[#C7A45A]/60";
  const buttonClass = "rounded-xl bg-[#C7A45A] px-4 py-3 text-sm font-bold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-40";

  if (!account?.address) return null;

  return (
    <section className="mt-5 rounded-2xl border border-[#C7A45A]/20 bg-[#111D30] p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-white">Smart Accounts · 24/7 Trading</h3>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            Separate Starknet accounts with owner-controlled token permissions and revocable session keys.
          </p>
        </div>
        <span className="rounded-full border border-[#C7A45A]/30 px-3 py-1.5 text-[10px] text-[#E5C77E]">Owner controlled</span>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button className={buttonClass} disabled={busy} onClick={createSmartAccount}>
          {busy ? "Please wait…" : "Create Smart Account"}
        </button>
        <button className="rounded-xl border border-white/15 px-4 py-3 text-sm font-semibold text-slate-200 disabled:opacity-40" disabled={busy || loading} onClick={() => void refresh()}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
        <span className="text-xs text-slate-500">
          {overview ? `${overview.walletCount} smart account${overview.walletCount === 1 ? "" : "s"}` : "Loading smart accounts…"}
        </span>
      </div>

      {overview?.wallets.length ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-400">
            Smart account
            <select className={fieldClass} value={selectedWalletId} onChange={(event) => setSelectedWalletId(event.target.value)}>
              {overview.wallets.map((item) => (
                <option key={item.id} value={String(item.id)}>Wallet {item.id} · {item.address.slice(0, 8)}…{item.address.slice(-6)}</option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            {selectedWallet ? <p className="break-all text-xs text-slate-400">{selectedWallet.address}</p> : null}
          </div>
        </div>
      ) : null}

      {selectedWallet ? (
        <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4">
          <h4 className="text-sm font-bold text-white">Owner token permissions</h4>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Configure each token separately. The input token’s limits are enforced on-chain for every automated trade.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <label className="text-xs font-semibold text-slate-400">
              Token
              <select className={fieldClass} value={selectedTokenAddress} onChange={(event) => setSelectedTokenAddress(event.target.value)}>
                <option value="">Choose token</option>
                {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-400">
              Max per trade
              <input className={fieldClass} value={maxPerTrade} onChange={(event) => setMaxPerTrade(event.target.value)} placeholder="e.g. 100" inputMode="decimal" />
            </label>
            <label className="text-xs font-semibold text-slate-400">
              Daily input limit
              <input className={fieldClass} value={dailyLimit} onChange={(event) => setDailyLimit(event.target.value)} placeholder="e.g. 500" inputMode="decimal" />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button className={buttonClass} disabled={busy || !selectedToken || !maxPerTrade || !dailyLimit} onClick={configureToken}>
              {busy ? "Saving…" : "Allow token and save limits"}
            </button>
            <button className="rounded-xl border border-red-400/30 px-4 py-3 text-sm font-semibold text-red-200 disabled:opacity-40" disabled={busy} onClick={revokeSession}>
              Revoke 24/7 session
            </button>
          </div>
        </div>
      ) : null}

      {message ? <p className="mt-4 break-words text-sm text-slate-300">{message}</p> : null}
      {txHash ? <p className="mt-2 break-all text-xs text-slate-500">Transaction: {txHash}</p> : null}
      {overview?.walletErrors.length ? <p className="mt-2 text-xs text-amber-200">{overview.walletErrors.join(" · ")}</p> : null}
    </section>
  );
}
