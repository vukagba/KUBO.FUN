"use client";

import { useEffect, useMemo, useState } from "react";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { useWallet } from "@/app/components/WalletProvider";
import { encodeRoutes, type Quote } from "./PortfolioActions";
import {
  readChildTokenBalance,
  readSmartAccountPoolAllowed,
  type SmartAccountWallet,
} from "@/lib/portfolio-treasury/read";
import {
  smartAccountPoolPolicyCall,
  smartAccountTokenPolicyCall,
  smartAccountWithdrawCall,
  type SmartAccountPoolKey,
} from "@/lib/portfolio-treasury/client";
import {
  submitWalletTransaction,
  waitForSuccessfulTransaction,
} from "@/lib/starknet/wallet-transactions";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
};

type Props = {
  wallets: SmartAccountWallet[];
  tokens: Token[];
  onConfirmed: () => void;
};

type PreparedTrade = {
  requestId: string;
  wallet: SmartAccountWallet;
  grossInput: bigint;
  expectedOutput: bigint;
  minimumOutput: bigint;
  inputDecimals: number;
  outputDecimals: number;
};

type SmartActivityEvent = {
  type: string;
  walletId: number;
  block: number;
  transactionHash: string;
  token?: string;
  amount?: string;
  inputToken?: string;
  outputToken?: string;
  grossInput?: string;
  fee?: string;
  netInput?: string;
  outputReceived?: string;
};

type WalletResult = {
  walletId: number;
  address: string;
  status: "queued" | "confirmed" | "failed" | "swept" | "empty";
  message: string;
  transactionHash?: string;
};

const MAX_U128 = (1n << 128n) - 1n;

function parseAmount(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d*)?$/.test(trimmed)) throw new Error("Enter a valid amount.");
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) throw new Error("Too many decimal places for this token.");
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function formatAmount(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function normalizePoolKey(pool: Quote["splits"][number]["route"][number]["pool_key"]): SmartAccountPoolKey {
  return {
    token0: pool.token0,
    token1: pool.token1,
    fee: pool.fee,
    tick_spacing: pool.tick_spacing,
    extension: pool.extension,
  };
}

async function fetchQuote(tokenIn: string, tokenOut: string, amount: bigint): Promise<Quote> {
  const params = new URLSearchParams({
    tokenIn,
    tokenOut,
    amount: amount.toString(),
  });
  const response = await fetch(`/api/ekubo/quote?${params.toString()}`, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data?.success || !data?.quote) {
    throw new Error(data?.error || "Ekubo could not quote this wallet.");
  }
  const quote = data.quote as Quote;
  const now = Math.floor(Date.now() / 1000);
  if (
    !Number.isSafeInteger(quote.quote_timestamp) ||
    !quote.quote_timestamp ||
    quote.quote_timestamp < now - 30 ||
    quote.quote_timestamp > now + 5
  ) {
    throw new Error("Ekubo returned a stale quote. Try again.");
  }
  return quote;
}

export default function SmartAccountBulkOperations({ wallets, tokens, onConfirmed }: Props) {
  const { wallet, account } = useWallet();
  const [mode, setMode] = useState<"buy" | "sell" | "sweep">("buy");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [inputAddress, setInputAddress] = useState("");
  const [outputAddress, setOutputAddress] = useState("");
  const [sweepAddress, setSweepAddress] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [slippage, setSlippage] = useState("1");
  const [strkReserve, setStrkReserve] = useState("");
  const [inputMaxLimit, setInputMaxLimit] = useState("");
  const [inputDailyLimit, setInputDailyLimit] = useState("");
  const [outputMaxLimit, setOutputMaxLimit] = useState("");
  const [outputDailyLimit, setOutputDailyLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [prepared, setPrepared] = useState<PreparedTrade[]>([]);
  const [pendingPoolCalls, setPendingPoolCalls] = useState<Call[]>([]);
  const [results, setResults] = useState<WalletResult[]>([]);
  const [activity, setActivity] = useState<SmartActivityEvent[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [balances, setBalances] = useState<Record<string, string>>({});
  const [balancesForToken, setBalancesForToken] = useState("");
  const [balancesLoading, setBalancesLoading] = useState(false);
  const [labels, setLabels] = useState<Record<string, string>>({});

  const inputToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === inputAddress.toLowerCase()) ?? null,
    [tokens, inputAddress],
  );
  const outputToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === outputAddress.toLowerCase()) ?? null,
    [tokens, outputAddress],
  );
  const sweepToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === sweepAddress.toLowerCase()) ?? null,
    [tokens, sweepAddress],
  );
  const selectedWallets = useMemo(
    () => wallets.filter((item) => selectedIds.includes(item.id)),
    [wallets, selectedIds],
  );

  useEffect(() => {
    setSelectedIds((current) => {
      const valid = current.filter((id) => wallets.some((item) => item.id === id));
      return valid.length ? valid : wallets.map((item) => item.id);
    });
  }, [wallets]);

  useEffect(() => {
    if (!tokens.length) return;
    const strk = tokens.find((item) => item.symbol.toUpperCase() === "STRK");
    const kubo = tokens.find((item) => item.symbol.toUpperCase() === "KUBO");
    if (!inputAddress) setInputAddress(strk?.address ?? tokens[0].address);
    if (!outputAddress) setOutputAddress(kubo?.address ?? tokens.find((item) => item.address !== (strk?.address ?? tokens[0].address))?.address ?? "");
    if (!sweepAddress) setSweepAddress(strk?.address ?? tokens[0].address);
  }, [tokens, inputAddress, outputAddress, sweepAddress]);

  useEffect(() => {
    if (!account?.address) return;
    const key = `kubofun-smart-account-labels:${account.address.toLowerCase()}`;
    try {
      const saved = window.localStorage.getItem(key);
      if (saved) setLabels(JSON.parse(saved) as Record<string, string>);
    } catch {
      setLabels({});
    }
  }, [account?.address]);

  function saveLabel(walletId: number, value: string) {
    const next = { ...labels, [String(walletId)]: value };
    setLabels(next);
    if (account?.address) {
      try {
        window.localStorage.setItem(
          `kubofun-smart-account-labels:${account.address.toLowerCase()}`,
          JSON.stringify(next),
        );
      } catch {
        // Labels remain available in the current page even if storage is unavailable.
      }
    }
  }

  async function refreshBalances() {
    const token = mode === "sweep" ? sweepToken : inputToken;
    if (!token || !selectedWallets.length) return;
    setBalancesLoading(true);
    try {
      const next: Record<string, string> = {};
      for (const child of selectedWallets) {
        const balance = await readChildTokenBalance(child.address, token.address);
        next[String(child.id)] = balance.toString();
      }
      setBalances(next);
      setBalancesForToken(token.address);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not refresh child-wallet balances.");
    } finally {
      setBalancesLoading(false);
    }
  }

  async function refreshActivity() {
    if (!account?.address) return;
    setActivityLoading(true);
    setActivityError("");
    try {
      const response = await fetch(`/api/portfolio-treasury/smart-activity?owner=${encodeURIComponent(account.address)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Smart Account activity could not be loaded.");
      setActivity(Array.isArray(data.events) ? data.events as SmartActivityEvent[] : []);
    } catch (error) {
      setActivityError(error instanceof Error ? error.message : "Smart Account activity could not be loaded.");
    } finally {
      setActivityLoading(false);
    }
  }

  useEffect(() => {
    void refreshActivity();
    // Refresh when the connected master wallet changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.address, wallets.length]);

  function updateResult(result: WalletResult) {
    setResults((current) => [
      ...current.filter((item) => item.walletId !== result.walletId),
      result,
    ].sort((a, b) => a.walletId - b.walletId));
  }

  async function prepareTrades() {
    setBusy(true);
    setMessage("");
    setPrepared([]);
    setPendingPoolCalls([]);
    setResults([]);
    try {
      if (!account?.address) throw new Error("Connect your master wallet first.");
      if (!inputToken || !outputToken || inputToken.address.toLowerCase() === outputToken.address.toLowerCase()) {
        throw new Error("Choose two different trade tokens.");
      }
      if (!selectedWallets.length) throw new Error("Select at least one child wallet.");
      if (!/^\d{1,2}(\.\d{1,2})?$/.test(slippage)) throw new Error("Enter slippage between 0.5% and 49%.");
      const [whole, fraction = ""] = slippage.split(".");
      const slippageBps = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
      if (slippageBps < 50n || slippageBps > 4900n) throw new Error("Slippage must be between 0.5% and 49%.");

      const inputDecimals = Math.max(0, Math.min(inputToken.decimals ?? 18, 36));
      const outputDecimals = Math.max(0, Math.min(outputToken.decimals ?? 18, 36));
      const isStrkInput = inputToken.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase();
      const reserve = isStrkInput
        ? parseAmount(strkReserve, Math.max(0, Math.min(inputToken.decimals ?? 18, 36)))
        : 0n;
      if (isStrkInput && reserve <= 0n) {
        throw new Error("Set a positive STRK reserve so each child wallet can still pay its network fee.");
      }
      const rows: PreparedTrade[] = [];
      const emptyWalletResults: WalletResult[] = [];
      let skippedEmptyWallets = 0;
      const missingCalls: Call[] = [];
      const missingKeys = new Set<string>();

      for (const child of selectedWallets) {
        if (!isStrkInput) {
          const gasBalance = await readChildTokenBalance(child.address, KUBO_CHAIN_CONFIG.mainnet.strk);
          if (gasBalance <= 0n) {
            throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: this child wallet has no STRK for its own network fee.`);
          }
        }
        const balance = await readChildTokenBalance(child.address, inputToken.address);
        const spendableBalance = isStrkInput
          ? balance > reserve ? balance - reserve : 0n
          : balance;
        if (mode === "sell" && spendableBalance === 0n) {
          skippedEmptyWallets += 1;
          emptyWalletResults.push({
            walletId: child.id,
            address: child.address,
            status: "empty" as const,
            message: `${labels[String(child.id)] || `Wallet ${child.id}`}: no ${inputToken.symbol} balance to sell`,
          });
          continue;
        }
        const grossInput = mode === "buy"
          ? parseAmount(amounts[String(child.id)] ?? "", inputDecimals)
          : spendableBalance;
        if (grossInput <= 0n || grossInput > MAX_U128) {
          throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: no sellable balance or invalid buy amount.`);
        }
        if (grossInput > spendableBalance) {
          throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: amount exceeds the spendable ${inputToken.symbol} balance after the network-fee reserve.`);
        }
        const fee = grossInput * 50n / 10000n;
        if (fee <= 0n || fee >= grossInput) {
          throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: amount is too small for the 0.5% service fee.`);
        }
        const quote = await fetchQuote(inputToken.address, outputToken.address, grossInput - fee);
        const output = BigInt(quote.total_calculated);
        const minimum = output * (10000n - slippageBps) / 10000n;
        if (minimum <= 0n || minimum > MAX_U128) throw new Error(`Wallet ${child.id}: minimum output is invalid.`);

        for (const split of quote.splits) {
          for (const node of split.route) {
            const pool = normalizePoolKey(node.pool_key);
            const key = [pool.token0, pool.token1, pool.fee, pool.tick_spacing, pool.extension].join(":");
            if (missingKeys.has(`${child.address}:${key}`)) continue;
            const allowed = await readSmartAccountPoolAllowed(child.address, pool);
            if (!allowed) {
              missingKeys.add(`${child.address}:${key}`);
              missingCalls.push(smartAccountPoolPolicyCall(child.address, pool, true));
            }
          }
        }
        rows.push({ requestId: crypto.randomUUID(), wallet: child, grossInput, expectedOutput: output, minimumOutput: minimum, inputDecimals, outputDecimals });
      }

      if (missingCalls.length) {
        setPendingPoolCalls(missingCalls);
        setResults(emptyWalletResults);
        setMessage(`${missingCalls.length} wallet-specific Ekubo pool permission(s) need your approval. Approve them, then prepare the batch again.`);
        return;
      }

      if (!rows.length) throw new Error("None of the selected wallets has a sellable balance for this token.");
      setResults(emptyWalletResults);
      setPrepared(rows);
      setMessage(`Review ready: ${rows.length} separate child-wallet trades${skippedEmptyWallets ? `; skipped ${skippedEmptyWallets} wallet(s) with no balance` : ""}. No trade has been submitted yet.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not prepare the bulk trade.");
    } finally {
      setBusy(false);
    }
  }

  async function configureBulkTokenPolicies() {
    setBusy(true);
    setMessage("");
    try {
      if (!wallet || !inputToken || !outputToken || !selectedWallets.length) {
        throw new Error("Connect your master wallet, choose both tokens, and select child wallets.");
      }
      if (selectedWallets.length > 10) {
        throw new Error("For safety, configure token permissions for up to 10 child wallets per owner-signed batch. Select a smaller group and repeat.");
      }
      const inputDecimals = Math.max(0, Math.min(inputToken.decimals ?? 18, 36));
      const outputDecimals = Math.max(0, Math.min(outputToken.decimals ?? 18, 36));
      const inputMax = parseAmount(inputMaxLimit, inputDecimals);
      const inputDaily = parseAmount(inputDailyLimit, inputDecimals);
      const outputMax = parseAmount(outputMaxLimit, outputDecimals);
      const outputDaily = parseAmount(outputDailyLimit, outputDecimals);
      if (
        inputMax <= 0n || inputDaily < inputMax || inputMax > MAX_U128 || inputDaily > MAX_U128 ||
        outputMax <= 0n || outputDaily < outputMax || outputMax > MAX_U128 || outputDaily > MAX_U128
      ) {
        throw new Error("Each token needs a positive per-trade limit and a daily limit at least as large, within u128.");
      }

      const calls = selectedWallets.flatMap((child) => [
        smartAccountTokenPolicyCall(child.address, inputToken.address, true, inputMax, inputDaily),
        smartAccountTokenPolicyCall(child.address, outputToken.address, true, outputMax, outputDaily),
      ]);
      const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
      await waitForSuccessfulTransaction(new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl }), hash);
      setMessage(`Both trade tokens are now allowlisted with the specified limits on ${selectedWallets.length} child wallet(s). Transaction: ${hash}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Bulk token permission setup failed.");
    } finally {
      setBusy(false);
    }
  }

  async function approvePools() {
    setBusy(true);
    setMessage("");
    try {
      if (!wallet || !pendingPoolCalls.length) throw new Error("No pool approvals are waiting.");
      if (selectedWallets.length > 10) {
        throw new Error("Approve pool permissions for up to 10 child wallets per owner-signed batch. Select a smaller group and repeat.");
      }
      const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, pendingPoolCalls);
      await waitForSuccessfulTransaction(new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl }), hash);
      setPendingPoolCalls([]);
      setMessage("Pool permissions confirmed. Prepare the bulk trade again to refresh every quote.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Pool approvals failed.");
    } finally {
      setBusy(false);
    }
  }

  async function executeBulkTrades() {
    setBusy(true);
    setMessage("");
    setResults((current) => [
      ...current.filter((item) => item.status === "empty"),
      ...prepared.map((item) => ({
      walletId: item.wallet.id,
      address: item.wallet.address,
      status: "queued" as const,
      message: "Waiting to execute",
    })),
    ]);
    try {
      if (!account?.address || !prepared.length) throw new Error("Prepare a batch before execution.");
      const [whole, fraction = ""] = slippage.split(".");
      const slippageBps = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
      let cursor = 0;
      let unresolvedCount = 0;
      const worker = async () => {
        while (cursor < prepared.length) {
          const index = cursor++;
          const item = prepared[index];
          const label = labels[String(item.wallet.id)] || `Wallet ${item.wallet.id}`;
          updateResult({
            walletId: item.wallet.id,
            address: item.wallet.address,
            status: "queued" as const,
            message: "Refreshing quote and submitting from this child account",
          });
          let tradeUnresolved = false;
          let pendingHash: string | undefined;
          try {
            const fee = item.grossInput * 50n / 10000n;
            const freshQuote = await fetchQuote(inputToken!.address, outputToken!.address, item.grossInput - fee);
            const minimum = BigInt(freshQuote.total_calculated) * (10000n - slippageBps) / 10000n;
            const routeCalldata = encodeRoutes(
              freshQuote,
              inputToken!.address,
              outputToken!.address,
              item.grossInput - fee,
            );
            for (const split of freshQuote.splits) {
              for (const node of split.route) {
                const pool = normalizePoolKey(node.pool_key);
                if (!(await readSmartAccountPoolAllowed(item.wallet.address, pool))) {
                  throw new Error("A newly quoted Ekubo pool is not approved for this wallet. Approve pools and retry.");
                }
              }
            }
            const response = await fetch("/api/portfolio-treasury/session-trades", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                requestId: item.requestId,
                ownerAddress: account.address,
                accountAddress: item.wallet.address,
                inputToken: inputToken!.address,
                outputToken: outputToken!.address,
                grossInput: item.grossInput.toString(),
                minOutput: minimum.toString(),
                deadline: freshQuote.quote_timestamp! + 30,
                routeCalldata,
              }),
            });
            const data = await response.json();
            if (data?.transactionHash) pendingHash = data.transactionHash as string;
            let finalStatus = data?.status as string | undefined;
            if (finalStatus !== "confirmed") {
              tradeUnresolved = finalStatus === "processing" || finalStatus === "submitted" || response.status >= 500;
              for (let attempt = 0; attempt < 15 && finalStatus !== "confirmed"; attempt += 1) {
                const statusResponse = await fetch("/api/portfolio-treasury/session-trades/status?requestId=" + encodeURIComponent(item.requestId), { cache: "no-store" });
                if (!statusResponse.ok) {
                  if (statusResponse.status === 404) throw new Error("The trade request was not recorded; prepare the trade again.");
                  tradeUnresolved = true;
                  break;
                }
                const statusData = await statusResponse.json();
                finalStatus = statusData.status as string;
                if (statusData.transactionHash) pendingHash = statusData.transactionHash as string;
                if (finalStatus === "confirmed") break;
                if (finalStatus === "failed" || finalStatus === "reverted") { tradeUnresolved = false; throw new Error("The child-wallet trade " + finalStatus + ". Prepare a fresh quote before retrying."); }
                tradeUnresolved = true;
                await new Promise((resolve) => setTimeout(resolve, 2000));
              }
            }
            if (finalStatus !== "confirmed" || !pendingHash) {
              tradeUnresolved = true;
              unresolvedCount += 1;
              updateResult({ walletId: item.wallet.id, address: item.wallet.address, status: "queued", message: label + ": status is still being reconciled. Do not resubmit yet.", transactionHash: pendingHash });
              return;
            }
            updateResult({ walletId: item.wallet.id, address: item.wallet.address, status: "confirmed" as const, message: label + ": trade confirmed", transactionHash: pendingHash });
          } catch (error) {
            if (tradeUnresolved) unresolvedCount += 1;
            updateResult({
              walletId: item.wallet.id,
              address: item.wallet.address,
              status: tradeUnresolved ? "queued" as const : "failed" as const,
              message: error instanceof Error ? error.message : "Trade failed",
              ...(pendingHash ? { transactionHash: pendingHash } : {}),
            });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, prepared.length) }, () => worker()));
      const unresolved = prepared.some((item) => {
        const result = results.find((entry) => entry.walletId === item.wallet.id);
        return result?.status === "queued";
      });
      if (!unresolved) setPrepared([]);
      setMessage(unresolved
        ? "Some trades are still unresolved. Their original request IDs have been retained to prevent duplicate submissions. Check activity and transaction status before retrying."
        : "Bulk execution finished. Review each child wallet's individual result and transaction hash below.");
      onConfirmed();
      await refreshActivity();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Bulk execution could not start.");
    } finally {
      setBusy(false);
    }
  }

  async function sweepSelectedToken() {
    setBusy(true);
    setMessage("");
    setResults([]);
    const included: SmartAccountWallet[] = [];
    try {
      if (!wallet || !account?.address || !sweepToken) throw new Error("Connect your master wallet and choose a token to sweep.");
      if (!selectedWallets.length) throw new Error("Select at least one child wallet.");
      const calls: Call[] = [];
      for (const child of selectedWallets) {
        const balance = await readChildTokenBalance(child.address, sweepToken.address);
        if (balance > 0n) {
          calls.push(smartAccountWithdrawCall(child.address, sweepToken.address, balance));
          included.push(child);
        }
      }
      if (!calls.length) throw new Error(`No ${sweepToken.symbol} balance was found in the selected child wallets.`);
      const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
      setResults(included.map((child) => ({
        walletId: child.id,
        address: child.address,
        status: "queued" as const,
        message: "Sweep transaction submitted; waiting for confirmation",
        transactionHash: hash,
      })));
      await waitForSuccessfulTransaction(new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl }), hash);
      setResults(included.map((child) => ({
        walletId: child.id,
        address: child.address,
        status: "swept" as const,
        message: `${labels[String(child.id)] || `Wallet ${child.id}`}: ${sweepToken.symbol} returned to the master wallet`,
        transactionHash: hash,
      })));
      setMessage(`${sweepToken.symbol} was swept from ${included.length} child wallet(s) to your connected master wallet in one confirmed transaction.`);
      onConfirmed();
      await refreshActivity();
    } catch (error) {
      if (included.length) {
        setResults(included.map((child) => ({
          walletId: child.id,
          address: child.address,
          status: "failed" as const,
          message: error instanceof Error ? error.message : "Sweep transaction failed",
        })));
      }
      setMessage(error instanceof Error ? error.message : "Wallet sweep failed.");
    } finally {
      setBusy(false);
    }
  }

  const fieldClass = "mt-2 w-full rounded-xl border border-white/10 bg-[#0B1525] px-3 py-3 text-sm text-white outline-none focus:border-[#C7A45A]/60";
  const buttonClass = "rounded-xl bg-[#C7A45A] px-4 py-3 text-sm font-bold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-40";

  if (!account?.address || !wallets.length) return null;

  return (
    <section className="mt-6 rounded-2xl border border-[#C7A45A]/25 bg-[#111D30] p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-white">Multi-Wallet Operations</h3>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">
            Run independent trades from each selected child address, or return a selected token from multiple child wallets to your master wallet.
          </p>
        </div>
        <span className="rounded-full border border-[#C7A45A]/30 px-3 py-1.5 text-[10px] text-[#E5C77E]">{wallets.length} child wallets</span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button className={mode === "buy" ? buttonClass : "rounded-xl border border-white/15 px-4 py-3 text-sm text-slate-300"} disabled={busy} onClick={() => { setMode("buy"); setPrepared([]); }}>Bulk Buy</button>
        <button className={mode === "sell" ? buttonClass : "rounded-xl border border-white/15 px-4 py-3 text-sm text-slate-300"} disabled={busy} onClick={() => { setMode("sell"); setPrepared([]); }}>Bulk Sell</button>
        <button className={mode === "sweep" ? buttonClass : "rounded-xl border border-white/15 px-4 py-3 text-sm text-slate-300"} disabled={busy} onClick={() => { setMode("sweep"); setPrepared([]); }}>Wallet Sweep</button>
      </div>

      <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-white">Choose child wallets</h4>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button className="text-[#E5C77E]" disabled={busy} onClick={() => setSelectedIds(wallets.map((item) => item.id))}>Select all</button>
            <button className="text-slate-400" disabled={busy} onClick={() => setSelectedIds([])}>Clear</button>
            <button className="rounded-lg border border-white/15 px-3 py-2 font-semibold text-slate-300 disabled:opacity-40" disabled={busy || balancesLoading || selectedWallets.length === 0} onClick={() => void refreshBalances()}>{balancesLoading ? "Reading balances…" : "Refresh balances"}</button>
          </div>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {wallets.map((child) => {
            const id = String(child.id);
            const checked = selectedIds.includes(child.id);
            return (
              <div key={id} className="rounded-lg border border-white/10 p-3">
                <div className="flex items-center gap-2">
                  <input type="checkbox" checked={checked} disabled={busy} onChange={(event) => {
                    setSelectedIds((current) => event.target.checked ? [...current, child.id] : current.filter((value) => value !== child.id));
                    setPrepared([]);
                  }} className="h-4 w-4 accent-[#C7A45A]" />
                  <input
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#101A2A] px-2 py-1.5 text-xs text-white"
                    value={labels[id] ?? `Smart Account ${child.id}`}
                    disabled={busy}
                    aria-label={`Name Smart Account ${child.id}`}
                    onChange={(event) => saveLabel(child.id, event.target.value)}
                  />
                  <span className="text-[10px] text-slate-500">#{child.id}</span>
                </div>
                <p className="mt-2 break-all font-mono text-[10px] text-slate-500">{child.address}</p>
                {balancesForToken.toLowerCase() === (mode === "sweep" ? sweepAddress : inputAddress).toLowerCase() && balances[id] !== undefined && (
                  <p className="mt-2 text-[11px] font-semibold text-[#E5C77E]">
                    {(mode === "sweep" ? sweepToken : inputToken)?.symbol ?? "Token"} balance: {formatAmount(BigInt(balances[id]), Math.max(0, Math.min((mode === "sweep" ? sweepToken : inputToken)?.decimals ?? 18, 36)))}
                  </p>
                )}
                {checked && mode === "buy" && (
                  <label className="mt-3 block text-xs text-slate-400">
                    Buy amount ({inputToken?.symbol ?? "input token"})
                    <input className={fieldClass} inputMode="decimal" placeholder="Amount for this wallet" value={amounts[id] ?? ""} disabled={busy} onChange={(event) => { setAmounts((current) => ({ ...current, [id]: event.target.value })); setPrepared([]); }} />
                  </label>
                )}
                {checked && mode === "sell" && (
                  <p className="mt-3 text-[11px] text-slate-400">Will sell the available {inputToken?.symbol ?? "selected token"} balance in this wallet.</p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {mode !== "sweep" ? (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <label className="text-xs font-semibold text-slate-400">Sell / spend token
              <select className={fieldClass} value={inputAddress} disabled={busy} onChange={(event) => { setInputAddress(event.target.value); setPrepared([]); }}>
                {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol} · {token.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-400">Buy / receive token
              <select className={fieldClass} value={outputAddress} disabled={busy} onChange={(event) => { setOutputAddress(event.target.value); setPrepared([]); }}>
                {tokens.filter((token) => token.address.toLowerCase() !== inputAddress.toLowerCase()).map((token) => <option key={token.address} value={token.address}>{token.symbol} · {token.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-400">Slippage tolerance (%)
              <input className={fieldClass} value={slippage} disabled={busy} inputMode="decimal" onChange={(event) => { setSlippage(event.target.value); setPrepared([]); }} />
            </label>
            {inputToken?.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase() && (
              <label className="text-xs font-semibold text-slate-400">STRK fee reserve per wallet
                <input className={fieldClass} value={strkReserve} disabled={busy} inputMode="decimal" placeholder="Amount to leave for gas" onChange={(event) => { setStrkReserve(event.target.value); setPrepared([]); }} />
              </label>
            )}
          </div>
          {inputToken?.address.toLowerCase() !== KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase() && (
            <p className="mt-2 text-[11px] leading-5 text-amber-200">Each child account also needs enough STRK to pay its own network fee. The trade amount below does not include that fee balance.</p>
          )}
        </>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-400">Asset to sweep to master wallet
            <select className={fieldClass} value={sweepAddress} disabled={busy} onChange={(event) => setSweepAddress(event.target.value)}>
              {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol} · {token.name}</option>)}
            </select>
          </label>
          <p className="self-end text-xs leading-5 text-slate-500">The master wallet pays the transaction fee. Each child wallet authorizes its own withdrawal call. Sweep one asset type per transaction.</p>
        </div>
      )}

      {mode !== "sweep" && (
        <div className="mt-4 rounded-xl border border-white/10 bg-[#0B1525] p-4">
          <h4 className="text-sm font-bold text-white">Prepare selected wallets for trading</h4>
          <p className="mt-1 text-[11px] leading-5 text-slate-400">Both tokens must be allowlisted on every selected child account. This owner-signed setup applies the limits below to the selected wallets. It can replace their existing limits.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-slate-400">Max input per trade · {inputToken?.symbol ?? "input token"}
              <input className={fieldClass} value={inputMaxLimit} disabled={busy} inputMode="decimal" placeholder="e.g. 100" onChange={(event) => setInputMaxLimit(event.target.value)} />
            </label>
            <label className="text-xs text-slate-400">Daily input limit · {inputToken?.symbol ?? "input token"}
              <input className={fieldClass} value={inputDailyLimit} disabled={busy} inputMode="decimal" placeholder="e.g. 500" onChange={(event) => setInputDailyLimit(event.target.value)} />
            </label>
            <label className="text-xs text-slate-400">Max input per trade · {outputToken?.symbol ?? "output token"}
              <input className={fieldClass} value={outputMaxLimit} disabled={busy} inputMode="decimal" placeholder="e.g. 100000" onChange={(event) => setOutputMaxLimit(event.target.value)} />
            </label>
            <label className="text-xs text-slate-400">Daily input limit · {outputToken?.symbol ?? "output token"}
              <input className={fieldClass} value={outputDailyLimit} disabled={busy} inputMode="decimal" placeholder="e.g. 500000" onChange={(event) => setOutputDailyLimit(event.target.value)} />
            </label>
          </div>
          <button className="mt-3 rounded-xl border border-[#C7A45A]/30 px-4 py-3 text-xs font-semibold text-[#E5C77E] disabled:opacity-40" disabled={busy || selectedWallets.length === 0 || selectedWallets.length > 10 || !inputMaxLimit || !inputDailyLimit || !outputMaxLimit || !outputDailyLimit} onClick={configureBulkTokenPolicies}>
            {busy ? "Applying token permissions…" : `Allow both tokens on ${selectedWallets.length} selected wallets`}
          </button>
          {selectedWallets.length > 10 && <p className="mt-2 text-[11px] text-amber-200">Select 10 or fewer wallets for this permissions transaction.</p>}
        </div>
      )}

      {mode !== "sweep" && prepared.length > 0 && (
        <div className="mt-4 rounded-xl border border-[#C7A45A]/30 bg-[#0B1525] p-4">
          <h4 className="text-sm font-bold text-white">Review separate child-wallet trades</h4>
          <div className="mt-3 space-y-2">
            {prepared.map((item) => (
              <div key={item.wallet.id} className="flex flex-wrap justify-between gap-2 border-b border-white/[0.07] pb-2 text-xs">
                <span className="font-semibold text-white">{labels[String(item.wallet.id)] || `Wallet ${item.wallet.id}`}</span>
                <span className="text-slate-300">{formatAmount(item.grossInput, item.inputDecimals)} {inputToken?.symbol}</span>
                <span className="text-right text-slate-400">Est. {formatAmount(item.expectedOutput, item.outputDecimals)} {outputToken?.symbol}<span className="block text-[10px]">Min. {formatAmount(item.minimumOutput, item.outputDecimals)}</span></span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-5 text-slate-500">Each trade is submitted separately from its child address. Fresh quotes are obtained at execution; final output can differ within your slippage setting.</p>
        </div>
      )}

      {pendingPoolCalls.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/5 p-4">
          <p className="text-sm font-semibold text-amber-200">{pendingPoolCalls.length} pool permission(s) need owner approval.</p>
          <button className={buttonClass + " mt-3"} disabled={busy || selectedWallets.length > 10} onClick={approvePools}>{busy ? "Approving…" : "Approve required pools"}</button>
          {selectedWallets.length > 10 && <p className="mt-2 text-[11px] text-amber-200">Select 10 or fewer wallets to approve their pool permissions in one owner transaction.</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        {mode === "sweep" ? (
          <button className={buttonClass} disabled={busy || selectedWallets.length === 0 || !sweepToken} onClick={sweepSelectedToken}>{busy ? "Sweeping…" : `Sweep ${sweepToken?.symbol ?? "token"} to master wallet`}</button>
        ) : prepared.length > 0 ? (
          <button className={buttonClass} disabled={busy} onClick={executeBulkTrades}>{busy ? "Executing child trades…" : `Execute ${prepared.length} separate trades`}</button>
        ) : (
          <button className={buttonClass} disabled={busy || selectedWallets.length === 0 || !inputToken || !outputToken || (inputToken.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase() && !strkReserve.trim()) || (mode === "buy" && selectedWallets.some((item) => !(amounts[String(item.id)] ?? "").trim()))} onClick={prepareTrades}>{busy ? "Preparing quotes…" : mode === "buy" ? "Review bulk buy" : "Review bulk sell"}</button>
        )}
      </div>

      {results.length > 0 && (
        <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4">
          <h4 className="text-sm font-bold text-white">Wallet execution results</h4>
          <div className="mt-3 space-y-3">
            {results.map((result) => (
              <div key={result.walletId} className="border-b border-white/[0.07] pb-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">{labels[String(result.walletId)] || `Wallet ${result.walletId}`}</span>
                  <span className={result.status === "confirmed" || result.status === "swept" ? "text-emerald-300" : result.status === "failed" ? "text-red-300" : "text-slate-400"}>{result.status}</span>
                </div>
                <p className="mt-1 break-all text-slate-400">{result.address}</p>
                <p className="mt-1 text-slate-400">{result.message}</p>
                {result.transactionHash && <a className="mt-1 inline-block break-all text-[#E5C77E] underline" href={`https://voyager.online/tx/${result.transactionHash}`} target="_blank" rel="noreferrer">View transaction</a>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-6 rounded-xl border border-white/10 bg-[#0B1525] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-white">Smart Account trading history</h4>
            <p className="mt-1 text-[11px] text-slate-400">Confirmed trades and withdrawals read directly from each child account on Starknet.</p>
          </div>
          <button className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-slate-300 disabled:opacity-40" disabled={activityLoading} onClick={() => void refreshActivity()}>{activityLoading ? "Refreshing…" : "Refresh history"}</button>
        </div>
        {activityError && <p className="mt-3 text-xs text-amber-200">{activityError}</p>}
        {!activityLoading && !activityError && activity.length === 0 && <p className="mt-3 text-xs text-slate-400">No confirmed Smart Account trades or withdrawals have been found yet.</p>}
        <div className="mt-3 space-y-3">
          {activity.map((item) => {
            const input = tokens.find((token) => token.address.toLowerCase() === (item.inputToken ?? "").toLowerCase());
            const output = tokens.find((token) => token.address.toLowerCase() === (item.outputToken ?? "").toLowerCase());
            const token = tokens.find((entry) => entry.address.toLowerCase() === (item.token ?? "").toLowerCase());
            const inputDecimals = Math.max(0, Math.min(input?.decimals ?? 18, 36));
            const outputDecimals = Math.max(0, Math.min(output?.decimals ?? 18, 36));
            const tokenDecimals = Math.max(0, Math.min(token?.decimals ?? 18, 36));
            return (
              <div key={`${item.transactionHash}-${item.walletId}-${item.type}`} className="border-b border-white/[0.07] pb-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">{item.type} · {labels[String(item.walletId)] || `Wallet ${item.walletId}`}</span>
                  <span className="text-slate-500">Block {item.block}</span>
                </div>
                {item.type === "Trade" ? (
                  <p className="mt-1 text-slate-400">{formatAmount(BigInt(item.grossInput ?? "0"), inputDecimals)} {input?.symbol ?? "input"} → {formatAmount(BigInt(item.outputReceived ?? "0"), outputDecimals)} {output?.symbol ?? "output"} · fee {formatAmount(BigInt(item.fee ?? "0"), inputDecimals)} {input?.symbol ?? ""}</p>
                ) : (
                  <p className="mt-1 text-slate-400">Returned {formatAmount(BigInt(item.amount ?? "0"), tokenDecimals)} {token?.symbol ?? "token"} to master wallet</p>
                )}
                <a className="mt-1 inline-block break-all text-[#E5C77E] underline" href={`https://voyager.online/tx/${item.transactionHash}`} target="_blank" rel="noreferrer">View transaction on Voyager</a>
              </div>
            );
          })}
        </div>
      </div>

      {message && <p className="mt-4 break-words text-sm leading-6 text-slate-300">{message}</p>}
    </section>
  );
}
