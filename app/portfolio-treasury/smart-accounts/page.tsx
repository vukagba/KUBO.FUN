"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { RpcProvider } from "starknet";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { useWallet } from "@/app/components/WalletProvider";
import WalletConnect from "@/app/components/WalletConnect";
import ThemeToggle from "@/app/components/ThemeToggle";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import {
  createSmartAccountWalletCall,
  getPortfolioSmartAccountManagerAddress,
  smartAccountTokenPolicyCall,
  smartAccountWithdrawCall,
} from "@/lib/portfolio-treasury/client";
import {
  readChildTokenBalance,
  readSmartAccountOverview,
  type SmartAccountOverview,
  type SmartAccountWallet,
} from "@/lib/portfolio-treasury/read";
import {
  submitWalletTransaction,
  waitForSuccessfulTransaction,
} from "@/lib/starknet/wallet-transactions";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
};

type PreparedSession = {
  sessionId: string;
  sessionPublicKey: string;
  sessionExpiresAt: string;
  setupExpiresAt: string;
  permissions: string[];
};

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const KUBO_TOKEN = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";

function parseAmount(value: string, decimals: number): bigint {
  if (!/^\d+(\.\d*)?$/.test(value.trim())) throw new Error("Enter a valid token amount.");
  const [whole, fraction = ""] = value.trim().split(".");
  if (fraction.length > decimals) throw new Error("Too many decimal places for this token.");
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function formatAmount(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString()}.${fraction}` : whole.toLocaleString();
}

export default function SmartAccountsPage() {
  const { wallet, account } = useWallet();
  const managerAddress = getPortfolioSmartAccountManagerAddress();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [overview, setOverview] = useState<SmartAccountOverview | null>(null);
  const [selectedWalletId, setSelectedWalletId] = useState("");
  const [selectedTokenAddress, setSelectedTokenAddress] = useState(KUBO_TOKEN);
  const [maxPerTrade, setMaxPerTrade] = useState("");
  const [dailyLimit, setDailyLimit] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [preparedSession, setPreparedSession] = useState<PreparedSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);

  const selectedWallet = useMemo(
    () => overview?.wallets.find((item) => String(item.id) === selectedWalletId) ?? null,
    [overview, selectedWalletId],
  );
  const selectedToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === selectedTokenAddress.toLowerCase()) ?? null,
    [tokens, selectedTokenAddress],
  );

  useEffect(() => {
    let active = true;
    fetch("/api/ekubo/tokens", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Token list unavailable");
        return response.json();
      })
      .then((data) => {
        if (!active) return;
        const rows = Array.isArray(data) ? data : Array.isArray(data?.tokens) ? data.tokens : [];
        const list: Token[] = rows
          .filter((item: any) => typeof item?.address === "string" && /^0x[0-9a-f]+$/i.test(item.address))
          .map((item: any) => ({
            address: item.address,
            name: item.name || "Unknown token",
            symbol: item.symbol || "UNKNOWN",
            decimals: Math.max(0, Math.min(Number(item.decimals ?? 18), 36)),
          }));
        if (!list.some((item) => item.address.toLowerCase() === KUBO_TOKEN.toLowerCase())) {
          list.unshift({ address: KUBO_TOKEN, name: "KuboFun", symbol: "KUBO", decimals: 18 });
        }
        setTokens(list);
        if (!list.some((item) => item.address.toLowerCase() === selectedTokenAddress.toLowerCase())) {
          setSelectedTokenAddress(list[0]?.address ?? KUBO_TOKEN);
        }
      })
      .catch(() => {
        if (active) setTokens([{ address: KUBO_TOKEN, name: "KuboFun", symbol: "KUBO", decimals: 18 }]);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!account?.address || !managerAddress) {
      setOverview(null);
      return () => { active = false; };
    }
    setLoading(true);
    readSmartAccountOverview(account.address, (value) => {
      if (active) setOverview(value);
    })
      .then((value) => {
        if (active) {
          setOverview(value);
          if (!selectedWalletId && value.wallets.length) {
            setSelectedWalletId(String(value.wallets[value.wallets.length - 1].id));
          }
        }
      })
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : "Could not load smart accounts.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [account?.address, managerAddress, refresh]);

  async function submit(calls: Call[]) {
    if (!wallet || !account?.address) throw new Error("Connect your Starknet owner wallet first.");
    const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    await waitForSuccessfulTransaction(provider, hash);
    return hash;
  }

  async function prepareSession() {
    setBusy(true);
    setMessage("");
    try {
      if (!account?.address) throw new Error("Connect your Starknet wallet first.");
      const response = await fetch("/api/portfolio-treasury/session-keys/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerAddress: account.address }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not prepare the restricted session.");
      setPreparedSession(data as PreparedSession);
      setMessage("Session prepared. Review its permissions before authorizing it on-chain.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Session preparation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function createSmartAccount() {
    setBusy(true);
    setMessage("");
    try {
      if (!wallet || !account?.address || !preparedSession) {
        throw new Error("Prepare a session and connect your owner wallet first.");
      }
      if (!managerAddress) throw new Error("The smart-account manager is not deployed or configured.");
      const expirySeconds = Math.floor(new Date(preparedSession.sessionExpiresAt).getTime() / 1000);
      if (!Number.isSafeInteger(expirySeconds) || expirySeconds <= Math.floor(Date.now() / 1000)) {
        throw new Error("The prepared session has expired. Prepare a new session.");
      }

      const createHash = await submit([createSmartAccountWalletCall(
        preparedSession.sessionPublicKey,
        String(expirySeconds),
      )]);
      setMessage(`Account deployment confirmed: ${createHash}`);

      const provider = new RpcProvider({ nodeUrl: RPC_URL });
      const countResult = await provider.callContract({
        contractAddress: managerAddress,
        entrypoint: "get_wallet_count",
        calldata: [account.address],
      });
      const walletId = Number(BigInt(countResult[0] ?? "0"));
      if (!Number.isSafeInteger(walletId) || walletId < 1) {
        throw new Error("The manager did not return the new wallet number.");
      }
      const walletResult = await provider.callContract({
        contractAddress: managerAddress,
        entrypoint: "get_wallet",
        calldata: [account.address, String(walletId)],
      });
      const accountAddress = walletResult[0];
      if (!accountAddress || BigInt(accountAddress) === 0n) {
        throw new Error("The manager did not return the deployed child-account address.");
      }

      const activation = await fetch("/api/portfolio-treasury/session-keys/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: preparedSession.sessionId, accountAddress }),
      });
      const activationData = await activation.json();
      if (!activation.ok) throw new Error(activationData?.error || "The new account could not activate its session.");

      setSelectedWalletId(String(walletId));
      setPreparedSession(null);
      setRefresh((value) => value + 1);
      setMessage(`Smart account created and session activated: ${accountAddress}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Smart-account creation failed.");
      setRefresh((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function saveTokenPolicy(allowed: boolean) {
    setBusy(true);
    setMessage("");
    try {
      if (!selectedWallet || !selectedToken) throw new Error("Choose a smart account and token.");
      let max = 0n;
      let daily = 0n;
      if (allowed) {
        max = parseAmount(maxPerTrade, selectedToken.decimals);
        daily = parseAmount(dailyLimit, selectedToken.decimals);
        if (max <= 0n || daily < max || max >= (1n << 128n) || daily >= (1n << 128n)) {
          throw new Error("Set valid u128 limits. The daily limit must be at least the per-trade limit.");
        }
      }
      await submit([smartAccountTokenPolicyCall(
        selectedWallet.address,
        selectedToken.address,
        allowed,
        max,
        daily,
      )]);
      setMessage(allowed
        ? `${selectedToken.symbol} is allowlisted with token-specific limits.`
        : `${selectedToken.symbol} has been removed from the session allowlist.`);
      setRefresh((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Token policy update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeSession() {
    setBusy(true);
    setMessage("");
    try {
      if (!selectedWallet) throw new Error("Choose a smart account.");
      await submit([{
        contract_address: selectedWallet.address,
        entry_point: "revoke_session",
        calldata: [],
      }]);
      const response = await fetch("/api/portfolio-treasury/session-keys/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountAddress: selectedWallet.address }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "On-chain revocation succeeded, but status sync failed.");
      setMessage("Session revoked on-chain. The server can no longer sign trades for this account.");
      setRefresh((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Session revocation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    setMessage("");
    try {
      if (!selectedWallet || !selectedToken) throw new Error("Choose a smart account and token.");
      const amount = parseAmount(withdrawAmount, selectedToken.decimals);
      if (amount <= 0n || amount >= (1n << 128n)) throw new Error("Withdrawal amount must fit within u128.");
      const balance = await readChildTokenBalance(selectedWallet.address, selectedToken.address);
      if (amount > balance) throw new Error("The smart account does not have enough of this token.");
      await submit([smartAccountWithdrawCall(selectedWallet.address, selectedToken.address, amount)]);
      setMessage("Recovery confirmed. Tokens were sent directly to your owner wallet.");
      setWithdrawAmount("");
      setRefresh((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Recovery failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#0B1220] px-4 py-6 text-[#F4F0E6] sm:px-6 lg:px-10">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <Link href="/portfolio-treasury" className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl border border-[#C7A45A]/40 bg-[#C7A45A]/10 p-1">
              <Image src="/kubofun-logo-transparent.png" alt="KuboFun" width={88} height={88} unoptimized className="h-full w-full object-contain" />
            </span>
            <span>
              <span className="block text-sm font-black tracking-wide">KUBOFUN</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#D6B66C]">Portfolio and Treasury Manager</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <WalletConnect />
          </div>
        </header>

        <div className="mb-6">
          <Link href="/portfolio-treasury" className="text-xs text-[#D6B66C] hover:text-[#E5C77E]">← Back to Portfolio and Treasury Manager</Link>
          <h1 className="mt-3 text-2xl font-black sm:text-3xl">Smart child accounts</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
            Each account is owned by your connected wallet. Its separate server-encrypted session key can submit only approved trades within the limits you set on-chain. Your owner wallet keeps recovery and revocation control.
          </p>
        </div>

        {!account?.address ? (
          <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-8 text-center">
            <h2 className="text-lg font-bold">Connect your Starknet owner wallet</h2>
            <p className="mt-2 text-sm text-slate-400">Connecting does not move funds or authorize a session.</p>
          </section>
        ) : !managerAddress ? (
          <section className="rounded-2xl border border-amber-400/20 bg-[#111D30] p-6">
            <h2 className="font-bold text-[#E5C77E]">Smart-account manager not deployed</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              The contracts and secure session setup are in development. This page will become available after the new manager is deployed and its address is configured. Your existing wallets remain unchanged.
            </p>
          </section>
        ) : (
          <>
            <section className="mb-6 rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold">Create a smart account</h2>
                  <p className="mt-1 text-xs text-slate-400">The 30-day session is authorized in the same transaction that creates your account.</p>
                </div>
                <span className="text-xs text-slate-500">{overview?.walletCount ?? 0} smart account(s)</span>
              </div>

              {!preparedSession ? (
                <button disabled={busy} onClick={prepareSession} className="mt-5 rounded-xl bg-[#C7A45A] px-5 py-3 text-sm font-bold text-[#101A2A] disabled:opacity-50">
                  {busy ? "Preparing secure session..." : "Prepare 24/7 session"}
                </button>
              ) : (
                <div className="mt-5 rounded-xl border border-[#C7A45A]/30 bg-[#C7A45A]/[0.05] p-4">
                  <p className="text-xs font-semibold text-[#E5C77E]">Review before authorizing</p>
                  <p className="mt-2 break-all font-mono text-[11px] text-slate-300">Session public key: {preparedSession.sessionPublicKey}</p>
                  <p className="mt-1 text-[11px] text-slate-400">Expires: {new Date(preparedSession.sessionExpiresAt).toLocaleString()}</p>
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-5 text-slate-300">
                    {preparedSession.permissions.map((permission) => <li key={permission}>{permission}</li>)}
                  </ul>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button disabled={busy} onClick={createSmartAccount} className="rounded-xl bg-[#C7A45A] px-4 py-2.5 text-xs font-bold text-[#101A2A] disabled:opacity-50">
                      {busy ? "Creating and verifying..." : "Create account and authorize session"}
                    </button>
                    <button disabled={busy} onClick={() => setPreparedSession(null)} className="rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-300">
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="mb-6 rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-bold">Your smart accounts</h2>
                <button disabled={loading} onClick={() => setRefresh((value) => value + 1)} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-slate-300 disabled:opacity-50">Refresh</button>
              </div>
              {loading && <p className="mt-3 text-xs text-slate-400">Reading Starknet Mainnet...</p>}
              {!loading && !overview?.wallets.length && <p className="mt-3 text-sm text-slate-400">No smart child accounts have been created from this manager yet.</p>}
              {!!overview?.wallets.length && (
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {overview.wallets.map((item) => (
                    <button key={item.id} onClick={() => setSelectedWalletId(String(item.id))} className={`rounded-xl border p-3 text-left transition ${selectedWalletId === String(item.id) ? "border-[#C7A45A]/50 bg-[#C7A45A]/10" : "border-white/[0.08] bg-white/[0.02]"}`}>
                      <span className="block text-xs font-bold">Smart wallet {item.id}</span>
                      <span className="mt-1 block break-all font-mono text-[10px] text-slate-400">{item.address}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {selectedWallet && (
              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-6">
                  <h2 className="font-bold">Token permissions and limits</h2>
                  <p className="mt-1 text-xs leading-5 text-slate-400">Set a separate maximum trade and daily input limit for each token. Both the allowlist and limits are enforced by the child account.</p>
                  <label className="mt-4 block text-xs text-slate-400">Token</label>
                  <select value={selectedTokenAddress} onChange={(event) => setSelectedTokenAddress(event.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B1220] px-3 py-3 text-sm text-white">
                    {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol} — {token.name}</option>)}
                  </select>
                  <label className="mt-4 block text-xs text-slate-400">Maximum per trade ({selectedToken?.symbol ?? "token"})</label>
                  <input value={maxPerTrade} onChange={(event) => setMaxPerTrade(event.target.value)} placeholder="0.0" className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B1220] px-3 py-3 text-sm text-white" />
                  <label className="mt-4 block text-xs text-slate-400">Daily input limit ({selectedToken?.symbol ?? "token"})</label>
                  <input value={dailyLimit} onChange={(event) => setDailyLimit(event.target.value)} placeholder="0.0" className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B1220] px-3 py-3 text-sm text-white" />
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button disabled={busy || !selectedToken} onClick={() => saveTokenPolicy(true)} className="rounded-xl bg-[#C7A45A] px-4 py-2.5 text-xs font-bold text-[#101A2A] disabled:opacity-50">Allow token and save limits</button>
                    <button disabled={busy || !selectedToken} onClick={() => saveTokenPolicy(false)} className="rounded-xl border border-red-400/20 px-4 py-2.5 text-xs font-semibold text-red-200 disabled:opacity-50">Remove token</button>
                  </div>
                </section>

                <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-6">
                  <h2 className="font-bold">Owner controls</h2>
                  <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{selectedWallet.address}</p>
                  <p className="mt-3 text-xs leading-5 text-slate-400">Your owner wallet can revoke the session or recover tokens at any time. The session key cannot withdraw or transfer assets.</p>
                  <button disabled={busy} onClick={revokeSession} className="mt-4 rounded-xl border border-red-400/30 px-4 py-2.5 text-xs font-semibold text-red-200 disabled:opacity-50">Revoke 24/7 session on-chain</button>
                  <div className="mt-6 border-t border-white/[0.08] pt-5">
                    <h3 className="text-sm font-bold">Recover tokens</h3>
                    <label className="mt-3 block text-xs text-slate-400">Token</label>
                    <select value={selectedTokenAddress} onChange={(event) => setSelectedTokenAddress(event.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B1220] px-3 py-3 text-sm text-white">
                      {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol} — {token.name}</option>)}
                    </select>
                    <label className="mt-3 block text-xs text-slate-400">Amount</label>
                    <input value={withdrawAmount} onChange={(event) => setWithdrawAmount(event.target.value)} placeholder="0.0" className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B1220] px-3 py-3 text-sm text-white" />
                    <button disabled={busy || !selectedToken} onClick={withdraw} className="mt-4 rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-200 disabled:opacity-50">Recover to owner wallet</button>
                  </div>
                </section>
              </div>
            )}
          </>
        )}

        {message && <p className="mt-6 break-words rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs leading-5 text-slate-300">{message}</p>}
        <p className="mt-8 text-[10px] leading-5 text-slate-500">No existing child-wallet balances are migrated. Smart-account deployment, session authorization, token-policy changes and withdrawals each require an explicit owner-wallet transaction. The KuboFun platform admin cannot withdraw from your child account.</p>
      </div>
    </main>
  );
}
