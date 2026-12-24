"use client";

import { useEffect, useMemo, useState } from "react";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { RpcProvider } from "starknet";
import { useWallet } from "../components/WalletProvider";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { recoverCall, depositCall, getPortfolioManagerAddress } from "@/lib/portfolio-treasury/client";
import { readChildTokenBalance, type ChildWallet } from "@/lib/portfolio-treasury/read";
import { submitWalletTransaction, waitForSuccessfulTransaction } from "@/lib/starknet/wallet-transactions";

type Token = { address: string; name: string; symbol: string; decimals?: number };
type Props = {
  section: "Sweep" | "Distribute";
  tokens: Token[];
  wallets: ChildWallet[];
  onConfirmed: () => void;
};

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const MAX_U128 = (1n << 128n) - 1n;
const MAX_U256 = 1n << 256n;
const MAX_BATCH_CALLS = 101;

function decimalsForToken(token: Token) {
  const value = Number(token.decimals ?? 18);
  return Number.isInteger(value) && value >= 0 && value <= 36 ? value : 18;
}

function parseAmount(value: string, decimals: number): bigint {
  const input = value.trim();
  if (!/^\d+(\.\d*)?$/.test(input)) throw new Error("Enter a valid amount for every wallet you want to fund.");
  const [whole, fraction = ""] = input.split(".");
  if (fraction.length > decimals) throw new Error("The amount has too many decimal places for this token.");
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function formatAmount(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString()}.${fraction}` : whole.toLocaleString();
}

function splitU256(value: bigint): [string, string] {
  if (value < 0n || value >= MAX_U256) throw new Error("The approval amount is outside the supported range.");
  return [(value & MAX_U128).toString(), (value >> 128n).toString()];
}

export default function PortfolioBulkActions({ section, tokens, wallets, onConfirmed }: Props) {
  const { wallet, account } = useWallet();
  const [tokenAddress, setTokenAddress] = useState("");
  const [balances, setBalances] = useState<Record<number, bigint>>({});
  const [allocations, setAllocations] = useState<Record<number, string>>({});
  const [selectedWalletIds, setSelectedWalletIds] = useState<number[]>([]);
  const [gasReserve, setGasReserve] = useState("");
  const [previewReady, setPreviewReady] = useState(false);
  const [mainBalance, setMainBalance] = useState<bigint | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [transactionHash, setTransactionHash] = useState("");

  const selectedToken = useMemo(
    () => tokens.find((token) => token.address.toLowerCase() === tokenAddress.toLowerCase()) ?? null,
    [tokens, tokenAddress],
  );

  useEffect(() => {
    if (!tokenAddress && tokens.length) {
      const preferred = tokens.find((token) => token.symbol.toUpperCase() === "KUBO") ?? tokens[0];
      setTokenAddress(preferred.address);
    }
  }, [tokens, tokenAddress]);

  useEffect(() => {
    setSelectedWalletIds(wallets.map((item) => item.id));
    setAllocations({});
    setPreviewReady(false);
  }, [wallets]);

  async function submit(calls: Call[], successMessage: string) {
    if (!wallet || !account?.address) throw new Error("Connect your Starknet wallet first.");
    if (calls.length > MAX_BATCH_CALLS) {
      throw new Error("This operation is too large for one safe batch. Reduce the selected wallets and try again.");
    }
    const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
    setTransactionHash(hash);
    setMessage("Transaction submitted. Waiting for Starknet Mainnet confirmation.");
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    await waitForSuccessfulTransaction(provider, hash);
    onConfirmed();
    setMessage(successMessage);
  }

  async function previewSweep() {
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    setPreviewReady(false);
    setBalances({});
    try {
      if (!selectedToken) throw new Error("Choose a token to sweep.");
      if (!wallets.length) throw new Error("You do not have any child wallets yet.");
      const next: Record<number, bigint> = {};
      for (let offset = 0; offset < wallets.length; offset += 8) {
        const batch = await Promise.all(wallets.slice(offset, offset + 8).map(async (child) => ({
          id: child.id,
          balance: await readChildTokenBalance(child.address, selectedToken.address),
        })));
        for (const row of batch) next[row.id] = row.balance;
      }
      setBalances(next);
      setPreviewReady(true);
      const nonZero = Object.values(next).filter((value) => value > 0n).length;
      setMessage(nonZero ? `Ready to sweep ${nonZero} child wallet${nonZero === 1 ? "" : "s"}.` : "No child wallet currently holds this token.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read child-wallet balances.");
    } finally {
      setBusy(false);
    }
  }

  async function executeSweep() {
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    try {
      if (!selectedToken || !previewReady) throw new Error("Check balances before sweeping.");
      const rows = wallets.map((child) => ({ child, balance: balances[child.id] ?? 0n })).filter((row) => row.balance > 0n);
      if (!rows.length) throw new Error("There is no balance to sweep.");
      const calls: Call[] = [];
      for (const { child, balance } of rows) {
        let remaining = balance;
        while (remaining > 0n) {
          const part = remaining > MAX_U128 ? MAX_U128 : remaining;
          calls.push(recoverCall(child.id, selectedToken.address, part));
          remaining -= part;
        }
      }
      await submit(calls, `Sweep confirmed. ${rows.length} child wallet${rows.length === 1 ? "" : "s"} returned ${selectedToken.symbol} to your connected main wallet.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sweep failed.");
    } finally {
      setBusy(false);
    }
  }

  const allocationParseError = useMemo(() => {
    if (!selectedToken) return false;
    try {
      for (const child of wallets) {
        if (!selectedWalletIds.includes(child.id) || !allocations[child.id]?.trim()) continue;
        parseAmount(allocations[child.id], decimalsForToken(selectedToken));
      }
      return false;
    } catch {
      return true;
    }
  }, [wallets, selectedWalletIds, allocations, selectedToken]);

  const selectedAllocations = useMemo(() => {
    if (!selectedToken || allocationParseError) return [];
    const decimals = decimalsForToken(selectedToken);
    return wallets
      .filter((child) => selectedWalletIds.includes(child.id) && allocations[child.id]?.trim())
      .map((child) => ({ child, raw: parseAmount(allocations[child.id], decimals) }))
      .filter((row) => row.raw > 0n);
  }, [wallets, selectedWalletIds, allocations, selectedToken, allocationParseError]);

  const allocationTotal = selectedAllocations.reduce((total, row) => total + row.raw, 0n);

  async function previewDistribution() {
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    setPreviewReady(false);
    setMainBalance(null);
    try {
      if (!account?.address) throw new Error("Connect your Starknet wallet first.");
      if (!selectedToken) throw new Error("Choose a token to distribute.");
      if (allocationParseError) throw new Error("One of the wallet amounts is invalid. Check the decimal places and try again.");
      if (!selectedAllocations.length) throw new Error("Enter an amount for at least one selected child wallet.");
      for (const row of selectedAllocations) {
        if (row.raw <= 0n || row.raw > MAX_U128) throw new Error(`Wallet ${row.child.id} amount must fit within u128.`);
      }
      const available = await readChildTokenBalance(account.address, selectedToken.address);
      if (allocationTotal > available) throw new Error(`The main wallet has ${formatAmount(available, decimalsForToken(selectedToken))} ${selectedToken.symbol}; the requested distribution is higher.`);
      if (selectedToken.symbol.toUpperCase() === "STRK") {
        const reserve = gasReserve.trim() ? parseAmount(gasReserve, decimalsForToken(selectedToken)) : 0n;
        if (available - allocationTotal < reserve) {
          throw new Error("The distribution must leave the STRK gas reserve you entered in the main wallet.");
        }
        if (reserve === 0n) throw new Error("Enter a STRK amount to keep in the main wallet for transaction fees.");
      }
      setMainBalance(available);
      setPreviewReady(true);
      setMessage("Distribution preview is ready. Review the amounts, then approve the transaction in your wallet.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not prepare the distribution.");
    } finally {
      setBusy(false);
    }
  }

  async function executeDistribution() {
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    try {
      if (!selectedToken || !previewReady || !mainBalance || !account?.address) {
        throw new Error("Review the distribution before submitting.");
      }
      const currentBalance = await readChildTokenBalance(account.address, selectedToken.address);
      if (allocationTotal > currentBalance) throw new Error("The main-wallet balance changed. Review the distribution again.");
      if (selectedToken.symbol.toUpperCase() === "STRK") {
        const reserve = gasReserve.trim() ? parseAmount(gasReserve, decimalsForToken(selectedToken)) : 0n;
        if (currentBalance - allocationTotal < reserve || reserve === 0n) {
          throw new Error("The STRK gas reserve is no longer sufficient. Review the distribution again.");
        }
      }
      const manager = getPortfolioManagerAddress();
      if (!manager) throw new Error("Portfolio Manager address is not configured.");
      const [low, high] = splitU256(allocationTotal);
      const calls: Call[] = [
        { contract_address: selectedToken.address, entry_point: "approve", calldata: [manager, low, high] },
        ...selectedAllocations.map(({ child, raw }) => depositCall(child.id, selectedToken.address, raw)),
      ];
      await submit(calls, `Distribution confirmed. ${selectedAllocations.length} child wallet${selectedAllocations.length === 1 ? "" : "s"} funded with ${selectedToken.symbol}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Distribution failed.");
    } finally {
      setBusy(false);
    }
  }

  const fieldClass = "mt-2 w-full rounded-xl border border-white/10 bg-[#0B1525] px-3 py-3 text-sm text-white outline-none focus:border-[#C7A45A]/60";
  const buttonClass = "rounded-xl bg-[#C7A45A] px-5 py-3 text-sm font-bold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <section className="mt-5 rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-bold">{section === "Sweep" ? "Sweep a token to your main wallet" : "Distribute tokens to child wallets"}</h3>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-400">
            {section === "Sweep"
              ? "Choose one token. We check every child wallet and collect its full available balance in one wallet-approved transaction."
              : "Choose a token and set a separate amount for each child wallet. The main wallet funds all selected allocations in one transaction."}
          </p>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1.5 text-[10px] text-slate-400">Starknet Mainnet</span>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="text-xs font-semibold text-slate-400">
          Token
          <select className={fieldClass} value={tokenAddress} onChange={(event) => { setTokenAddress(event.target.value); setPreviewReady(false); setMessage(""); }}>
            <option value="">Choose token</option>
            {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol} — {token.name}</option>)}
          </select>
        </label>
        {section === "Sweep" ? (
          <button className={buttonClass} disabled={busy || !selectedToken || !wallets.length} onClick={previewSweep}>
            {busy ? "Checking balances…" : "Check all child wallets"}
          </button>
        ) : (
          <button className={buttonClass} disabled={busy || !selectedToken || !wallets.length} onClick={previewDistribution}>
            {busy ? "Checking amounts…" : "Review distribution"}
          </button>
        )}
      </div>

      {section === "Sweep" && previewReady && selectedToken && (
        <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">Sweep preview · {selectedToken.symbol}</p>
            <p className="text-xs text-slate-400">{wallets.filter((child) => (balances[child.id] ?? 0n) > 0n).length} wallets with a balance</p>
          </div>
          <div className="mt-3 divide-y divide-white/10">
            {wallets.map((child) => (
              <div key={child.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>Wallet {child.id}</span>
                <span className="font-semibold tabular-nums">{formatAmount(balances[child.id] ?? 0n, decimalsForToken(selectedToken))} {selectedToken.symbol}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
            <p className="text-sm font-bold">Total: {formatAmount(wallets.reduce((sum, child) => sum + (balances[child.id] ?? 0n), 0n), decimalsForToken(selectedToken))} {selectedToken.symbol}</p>
            <button className={buttonClass} disabled={busy || !wallets.some((child) => (balances[child.id] ?? 0n) > 0n)} onClick={executeSweep}>
              {busy ? "Waiting for approval…" : "Sweep all balances"}
            </button>
          </div>
          <p className="mt-3 text-[11px] leading-5 text-slate-500">The main wallet pays the network fee. Only the selected token is swept; other tokens remain in the child wallets.</p>
        </div>
      )}

      {section === "Distribute" && selectedToken && (
        <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Choose child wallets and amounts</p>
              <p className="mt-1 text-xs text-slate-400">Enter a different amount for each wallet. Leave an amount blank to skip that wallet.</p>
            </div>
            <button type="button" className="text-xs font-semibold text-[#D6B66C] underline" onClick={() => { setSelectedWalletIds(selectedWalletIds.length === wallets.length ? [] : wallets.map((child) => child.id)); setPreviewReady(false); }}>
              {selectedWalletIds.length === wallets.length ? "Deselect all" : "Select all"}
            </button>
          </div>
          {wallets.map((child) => (
            <div key={child.id} className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-lg border border-white/[0.07] p-3 sm:grid-cols-[auto_120px_minmax(0,1fr)]">
              <input type="checkbox" checked={selectedWalletIds.includes(child.id)} onChange={(event) => { setSelectedWalletIds((current) => event.target.checked ? [...current, child.id] : current.filter((id) => id !== child.id)); setPreviewReady(false); }} aria-label={`Include wallet ${child.id}`} />
              <span className="text-sm font-semibold">Wallet {child.id}</span>
              <label className="col-span-2 text-xs text-slate-400 sm:col-span-1">
                Amount ({selectedToken.symbol})
                <input className={fieldClass} inputMode="decimal" placeholder="0.0" value={allocations[child.id] ?? ""} onChange={(event) => { setAllocations((current) => ({ ...current, [child.id]: event.target.value })); setPreviewReady(false); }} disabled={!selectedWalletIds.includes(child.id)} />
              </label>
            </div>
          ))}
          {selectedToken.symbol.toUpperCase() === "STRK" && (
            <label className="mt-4 block text-xs font-semibold text-slate-400">
              STRK to keep in main wallet for network fees
              <input className={fieldClass} inputMode="decimal" placeholder="Enter gas reserve" value={gasReserve} onChange={(event) => { setGasReserve(event.target.value); setPreviewReady(false); }} />
              <span className="mt-1 block font-normal text-slate-500">Set aside a reserve yourself. The actual fee is determined by your wallet/network when you approve.</span>
            </label>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
            <p className="text-sm font-bold">Allocation total: {formatAmount(allocationTotal, decimalsForToken(selectedToken))} {selectedToken.symbol}</p>
            <button className={buttonClass} disabled={busy} onClick={previewDistribution}>
              {busy ? "Checking balance…" : "Review distribution"}
            </button>
          </div>
          {previewReady && mainBalance !== null && (
            <div className="mt-4 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] p-3">
              <p className="text-sm font-semibold text-emerald-300">Ready for wallet approval</p>
              <p className="mt-1 text-xs text-slate-400">Main wallet balance: {formatAmount(mainBalance, decimalsForToken(selectedToken))} {selectedToken.symbol}</p>
              <div className="mt-3 space-y-1">
                {selectedAllocations.map(({ child, raw }) => <p key={child.id} className="text-xs text-slate-300">Wallet {child.id}: {formatAmount(raw, decimalsForToken(selectedToken))} {selectedToken.symbol}</p>)}
              </div>
              <button className={`${buttonClass} mt-4`} disabled={busy} onClick={executeDistribution}>
                {busy ? "Waiting for wallet…" : "Approve and distribute"}
              </button>
              <p className="mt-2 text-[11px] text-slate-500">One token approval and one deposit call per selected wallet, sent together in one transaction.</p>
            </div>
          )}
        </div>
      )}

      {message && <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4 text-sm leading-6 text-slate-300">{message}
        {transactionHash && <a className="mt-2 block break-all text-xs font-semibold text-[#D6B66C] underline" href={`https://voyager.online/tx/${transactionHash}`} target="_blank" rel="noreferrer">View transaction on Voyager</a>}
      </div>}
    </section>
  );
}
