"use client";

import { useEffect, useMemo, useState } from "react";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { useWallet } from "@/app/components/WalletProvider";
import { encodeRoutes, type Quote } from "./PortfolioActions";
import {
  readChildTokenBalance,
  readSmartAccountPoolAllowed,
  readSmartAccountTokenPolicy,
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
import { parseAmount, parseSlippageBps } from "@/lib/portfolio-treasury/bulk-validation";
import TokenSelect from "./TokenSelect";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
  logo_url?: string | null;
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
  minStrkReserve: bigint;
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
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [prepared, setPrepared] = useState<PreparedTrade[]>([]);
  const [pendingPermissionCalls, setPendingPermissionCalls] = useState<Call[]>([]);
  const [results, setResults] = useState<WalletResult[]>([]);
  const [activity, setActivity] = useState<SmartActivityEvent[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [balances, setBalances] = useState<Record<string, string>>({});
  const [balancesForToken, setBalancesForToken] = useState("");
  const [balancesLoading, setBalancesLoading] = useState(false);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [customTokens, setCustomTokens] = useState<Token[]>([]);
  const availableTokens = useMemo(() => {
    const unique = new Map<string, Token>();
    for (const token of [...tokens, ...customTokens]) unique.set(token.address.toLowerCase(), token);
    return [...unique.values()];
  }, [tokens, customTokens]);

  const inputToken = useMemo(
    () => availableTokens.find((item) => item.address.toLowerCase() === inputAddress.toLowerCase()) ?? null,
    [availableTokens, inputAddress],
  );
  const outputToken = useMemo(
    () => availableTokens.find((item) => item.address.toLowerCase() === outputAddress.toLowerCase()) ?? null,
    [availableTokens, outputAddress],
  );
  const sweepToken = useMemo(
    () => availableTokens.find((item) => item.address.toLowerCase() === sweepAddress.toLowerCase()) ?? null,
    [availableTokens, sweepAddress],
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
    if (!availableTokens.length) return;
    const strk = availableTokens.find((item) => item.symbol.toUpperCase() === "STRK");
    const kubo = availableTokens.find((item) => item.symbol.toUpperCase() === "KUBO");
    if (!inputAddress) setInputAddress(strk?.address ?? availableTokens[0].address);
    if (!outputAddress) setOutputAddress(kubo?.address ?? availableTokens.find((item) => item.address !== (strk?.address ?? availableTokens[0].address))?.address ?? "");
    if (!sweepAddress) setSweepAddress(strk?.address ?? availableTokens[0].address);
  }, [availableTokens, inputAddress, outputAddress, sweepAddress]);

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

  async function resolveTokenAddress(address: string, target: "input" | "output" | "sweep") {
    const normalized = address.trim();
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(normalized) || BigInt(normalized) === 0n) {
      throw new Error("Paste a valid, non-zero Starknet contract address.");
    }
    const existing = availableTokens.find((token) => token.address.toLowerCase() === normalized.toLowerCase());
    if (existing) {
      if (target === "input") setInputAddress(existing.address);
      else if (target === "output") setOutputAddress(existing.address);
      else setSweepAddress(existing.address);
      return;
    }
    const response = await fetch("/api/ekubo/token?address=" + encodeURIComponent(normalized), { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !data?.success || !data?.token) {
      throw new Error(data?.error || "This address is not a readable Starknet token contract.");
    }
    const token: Token = {
      address: String(data.token.address),
      name: String(data.token.name),
      symbol: String(data.token.symbol),
      decimals: Number(data.token.decimals),
      logo_url: null,
    };
    if (!Number.isInteger(token.decimals) || token.decimals! < 0 || token.decimals! > 36) {
      throw new Error("The token returned invalid decimal metadata.");
    }
    setCustomTokens((current) => [...current.filter((item) => item.address.toLowerCase() !== token.address.toLowerCase()), token]);
    if (target === "input") setInputAddress(token.address);
    else if (target === "output") setOutputAddress(token.address);
    else setSweepAddress(token.address);
    setAmounts({});
    setPrepared([]);
    setPendingPermissionCalls([]);
    setMessage(token.symbol + " was verified on Starknet and added to this token selector.");
  }

  async function fillMaxAmount(child: SmartAccountWallet) {
    if (!inputToken) return;
    setBusy(true);
    setMessage("");
    try {
      const decimals = Math.max(0, Math.min(inputToken.decimals ?? 18, 36));
      const balance = await readChildTokenBalance(child.address, inputToken.address);
      const isStrkInput = inputToken.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase();
      let spendable = balance;
      if (isStrkInput) {
        if (!strkReserve.trim()) throw new Error("Enter the STRK fee reserve first, then use MAX.");
        const reserve = parseAmount(strkReserve, decimals);
        spendable = balance > reserve ? balance - reserve : 0n;
      }
      if (spendable <= 0n) throw new Error("No spendable " + inputToken.symbol + " balance is available in this wallet.");
      setAmounts((current) => ({ ...current, [String(child.id)]: formatAmount(spendable, decimals) }));
      setBalances((current) => ({ ...current, [String(child.id)]: balance.toString() }));
      setBalancesForToken(inputToken.address);
      setPrepared([]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read this wallet balance.");
    } finally {
      setBusy(false);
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
    setPendingPermissionCalls([]);
    setResults([]);
    try {
      if (!account?.address) throw new Error("Connect your master wallet first.");
      if (!wallet) throw new Error("Connect your owner wallet to approve trading permissions when needed.");
      if (!inputToken || !outputToken || inputToken.address.toLowerCase() === outputToken.address.toLowerCase()) {
        throw new Error("Choose two different trade tokens.");
      }
      if (!selectedWallets.length) throw new Error("Select at least one child wallet.");
      const slippageBps = parseSlippageBps(slippage);
      const inputDecimals = Math.max(0, Math.min(inputToken.decimals ?? 18, 36));
      const outputDecimals = Math.max(0, Math.min(outputToken.decimals ?? 18, 36));
      const isStrkInput = inputToken.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase();
      const reserve = isStrkInput
        ? parseAmount(strkReserve, inputDecimals)
        : 0n;
      if (isStrkInput && reserve <= 0n) {
        throw new Error("Set a STRK reserve to keep network fees available in each child wallet.");
      }

      const rows: PreparedTrade[] = [];
      const emptyWalletResults: WalletResult[] = [];
      const permissionCalls: Call[] = [];
      const seenPermissions = new Set<string>();
      let skippedEmptyWallets = 0;

      for (const child of selectedWallets) {
        if (!isStrkInput) {
          const gasBalance = await readChildTokenBalance(child.address, KUBO_CHAIN_CONFIG.mainnet.strk);
          if (gasBalance <= 0n) {
            throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: this child wallet has no STRK for its network fee.`);
          }
        }

        const balance = await readChildTokenBalance(child.address, inputToken.address);
        const spendableBalance = isStrkInput ? (balance > reserve ? balance - reserve : 0n) : balance;
        if (mode === "sell" && spendableBalance === 0n) {
          skippedEmptyWallets += 1;
          emptyWalletResults.push({
            walletId: child.id,
            address: child.address,
            status: "empty",
            message: `${labels[String(child.id)] || `Wallet ${child.id}`}: no ${inputToken.symbol} balance to sell`,
          });
          continue;
        }

        const grossInput = parseAmount(amounts[String(child.id)] ?? "", inputDecimals);
        if (grossInput <= 0n || grossInput > MAX_U128) {
          throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: enter a valid trade amount.`);
        }
        if (grossInput > spendableBalance) {
          throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: amount exceeds the available ${inputToken.symbol} balance after its STRK reserve.`);
        }
        const fee = grossInput * 50n / 10000n;
        if (fee <= 0n || fee >= grossInput) {
          throw new Error(`${labels[String(child.id)] || `Wallet ${child.id}`}: amount is too small for the 0.5% service fee.`);
        }

        const [inputPolicy, outputPolicy] = await Promise.all([
          readSmartAccountTokenPolicy(child.address, inputToken.address),
          readSmartAccountTokenPolicy(child.address, outputToken.address),
        ]);
        if (!inputPolicy.allowed || inputPolicy.maxPerTrade < grossInput || inputPolicy.dailyLimit < grossInput) {
          const maxPerTrade = inputPolicy.maxPerTrade > grossInput ? inputPolicy.maxPerTrade : grossInput;
          const dailyLimit = inputPolicy.dailyLimit > maxPerTrade ? inputPolicy.dailyLimit : maxPerTrade;
          const key = `${child.address.toLowerCase()}:token:${inputToken.address.toLowerCase()}`;
          if (!seenPermissions.has(key)) {
            seenPermissions.add(key);
            permissionCalls.push(smartAccountTokenPolicyCall(child.address, inputToken.address, true, maxPerTrade, dailyLimit));
          }
        }
        if (!outputPolicy.allowed) {
          const key = `${child.address.toLowerCase()}:token:${outputToken.address.toLowerCase()}`;
          if (!seenPermissions.has(key)) {
            seenPermissions.add(key);
            permissionCalls.push(smartAccountTokenPolicyCall(child.address, outputToken.address, true, 1n, 1n));
          }
        }

        const quote = await fetchQuote(inputToken.address, outputToken.address, grossInput - fee);
        const output = BigInt(quote.total_calculated);
        const minimum = output * (10000n - slippageBps) / 10000n;
        if (minimum <= 0n || minimum > MAX_U128) throw new Error(`Wallet ${child.id}: minimum output is invalid.`);

        for (const split of quote.splits) {
          for (const node of split.route) {
            const pool = normalizePoolKey(node.pool_key);
            const key = [pool.token0, pool.token1, pool.fee, pool.tick_spacing, pool.extension].join(":");
            const permissionKey = `${child.address.toLowerCase()}:pool:${key}`;
            if (seenPermissions.has(permissionKey)) continue;
            if (!(await readSmartAccountPoolAllowed(child.address, pool))) {
              seenPermissions.add(permissionKey);
              permissionCalls.push(smartAccountPoolPolicyCall(child.address, pool, true));
            }
          }
        }

        rows.push({
          requestId: crypto.randomUUID(),
          wallet: child,
          grossInput,
          expectedOutput: output,
          minimumOutput: minimum,
          inputDecimals,
          outputDecimals,
          minStrkReserve: reserve,
        });
      }

      if (permissionCalls.length) {
        if (selectedWallets.length > 10) {
          throw new Error("Select up to 10 wallets at a time to approve their required trading permissions in one confirmation.");
        }
        setPendingPermissionCalls(permissionCalls);
        setResults(emptyWalletResults);
        setMessage(`${permissionCalls.length} token and pool permission(s) need approval. Approve them together once; KuboFun will refresh your quotes automatically.`);
        return;
      }

      if (!rows.length) throw new Error("None of the selected wallets has a sellable balance for this token.");
      setResults(emptyWalletResults);
      setPrepared(rows);
      setMessage(`Quotes ready for ${rows.length} wallet(s)${skippedEmptyWallets ? `; skipped ${skippedEmptyWallets} wallet(s) with no balance` : ""}. Review the amounts, then confirm the trade.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not prepare the trade.");
    } finally {
      setBusy(false);
    }
  }

  async function approveRequiredPermissions() {
    setBusy(true);
    setMessage("");
    try {
      if (!wallet || !pendingPermissionCalls.length) throw new Error("There are no trading permissions waiting for approval.");
      if (selectedWallets.length > 10) throw new Error("Select up to 10 wallets for one owner approval.");
      const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, pendingPermissionCalls);
      await waitForSuccessfulTransaction(new RpcProvider({ nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl }), hash);
      setPendingPermissionCalls([]);
      setMessage("Owner approval confirmed. Refreshing quotes…");
      await prepareTrades();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Trading permission approval failed.");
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
      const slippageBps = parseSlippageBps(slippage);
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
            // From this point a lost HTTP response may still mean the server broadcast.
            // Keep the same request ID until the authenticated status endpoint resolves it.
            tradeUnresolved = true;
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
                minStrkReserveRaw: item.minStrkReserve.toString(),
              }),
            });
            const data = await response.json();
            if (data?.transactionHash) pendingHash = data.transactionHash as string;
            let finalStatus = data?.status as string | undefined;
            if (finalStatus !== "confirmed") {
              if (finalStatus === "failed" || finalStatus === "reverted") tradeUnresolved = false;
              for (let attempt = 0; attempt < 15 && finalStatus !== "confirmed"; attempt += 1) {
                const statusResponse = await fetch("/api/portfolio-treasury/session-trades/status?requestId=" + encodeURIComponent(item.requestId), { cache: "no-store" });
                if (!statusResponse.ok) {
                  if (statusResponse.status === 404) {
                    tradeUnresolved = false;
                    throw new Error("The trade request was not recorded; prepare the trade again.");
                  }
                  tradeUnresolved = true;
                  break;
                }
                const statusData = await statusResponse.json();
                finalStatus = statusData.status as string;
                if (statusData.transactionHash) pendingHash = statusData.transactionHash as string;
                if (finalStatus === "confirmed") break;
                if (finalStatus === "failed" || finalStatus === "reverted") {
                  tradeUnresolved = false;
                  throw new Error("The child-wallet trade " + finalStatus + ". Prepare a fresh quote before retrying.");
                }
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
      const unresolved = unresolvedCount > 0;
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

  const fieldClass = "mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-3 text-sm text-[var(--foreground)] outline-none focus:border-[var(--accent)]";
  const buttonClass = "rounded-xl bg-[#C7A45A] px-4 py-3 text-sm font-bold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-40";

  if (!account?.address || !wallets.length) return null;

  return (
    <section className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-[var(--foreground)]">Smart Account Trading</h3>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-[var(--muted)]">
            Run independent trades from each selected child address, or return a selected token from multiple child wallets to your master wallet.
          </p>
        </div>
        <span className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[10px] text-[var(--accent)]">{wallets.length} child wallets</span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button className={mode === "buy" ? buttonClass : "rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--foreground)]"} disabled={busy} onClick={() => { if (mode !== "buy") { setInputAddress(outputAddress); setOutputAddress(inputAddress); } setMode("buy"); setAmounts({}); setPrepared([]); setPendingPermissionCalls([]); }}>Buy</button>
        <button className={mode === "sell" ? buttonClass : "rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--foreground)]"} disabled={busy} onClick={() => { if (mode !== "sell") { setInputAddress(outputAddress); setOutputAddress(inputAddress); } setMode("sell"); setAmounts({}); setPrepared([]); setPendingPermissionCalls([]); }}>Sell</button>
        <button className={mode === "sweep" ? buttonClass : "rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--foreground)]"} disabled={busy} onClick={() => { setMode("sweep"); setPrepared([]); }}>Wallet Sweep</button>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-[var(--foreground)]">Choose child wallets</h4>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button className="text-[var(--accent)]" disabled={busy} onClick={() => setSelectedIds(wallets.map((item) => item.id))}>Select all</button>
            <button className="text-[var(--muted)]" disabled={busy} onClick={() => setSelectedIds([])}>Clear</button>
            <button className="rounded-lg border border-[var(--border)] px-3 py-2 font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={busy || balancesLoading || selectedWallets.length === 0} onClick={() => void refreshBalances()}>{balancesLoading ? "Reading balances…" : "Refresh balances"}</button>
          </div>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {wallets.map((child) => {
            const id = String(child.id);
            const checked = selectedIds.includes(child.id);
            return (
              <div key={id} className="rounded-lg border border-[var(--border)] p-3">
                <div className="flex items-center gap-2">
                  <input type="checkbox" checked={checked} disabled={busy} onChange={(event) => {
                    setSelectedIds((current) => event.target.checked ? [...current, child.id] : current.filter((value) => value !== child.id));
                    setPrepared([]);
                  }} className="h-4 w-4 accent-[#C7A45A]" />
                  <input
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-xs text-[var(--foreground)]"
                    value={labels[id] ?? `Smart Account ${child.id}`}
                    disabled={busy}
                    aria-label={`Name Smart Account ${child.id}`}
                    onChange={(event) => saveLabel(child.id, event.target.value)}
                  />
                  <span className="text-[10px] text-[var(--muted)]">#{child.id}</span>
                </div>
                <p className="mt-2 break-all font-mono text-[10px] text-[var(--muted)]">{child.address}</p>
                {balancesForToken.toLowerCase() === (mode === "sweep" ? sweepAddress : inputAddress).toLowerCase() && balances[id] !== undefined && (
                  <p className="mt-2 text-[11px] font-semibold text-[var(--accent)]">
                    {(mode === "sweep" ? sweepToken : inputToken)?.symbol ?? "Token"} balance: {formatAmount(BigInt(balances[id]), Math.max(0, Math.min((mode === "sweep" ? sweepToken : inputToken)?.decimals ?? 18, 36)))}
                  </p>
                )}
                {checked && mode !== "sweep" && (
                  <div className="mt-3">
                    <label className="block text-xs text-[var(--muted)]">
                      {mode === "buy" ? "Buy" : "Sell"} amount ({inputToken?.symbol ?? "token"})
                      <input className={fieldClass} inputMode="decimal" placeholder={"Enter " + (inputToken?.symbol ?? "token") + " amount"} value={amounts[id] ?? ""} disabled={busy} onChange={(event) => { setAmounts((current) => ({ ...current, [id]: event.target.value })); setPrepared([]); }} />
                    </label>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[10px] text-[var(--muted)]">
                        {balancesForToken.toLowerCase() === inputAddress.toLowerCase() && balances[id] !== undefined
                          ? "Available: " + formatAmount(BigInt(balances[id]), Math.max(0, Math.min(inputToken?.decimals ?? 18, 36))) + " " + (inputToken?.symbol ?? "")
                          : "Read balance when using MAX"}
                      </span>
                      <button type="button" disabled={busy || !inputToken} onClick={() => void fillMaxAmount(child)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[10px] font-bold text-[var(--accent)] disabled:opacity-40">MAX</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {mode !== "sweep" ? (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <TokenSelect tokens={availableTokens} value={inputAddress} onChange={(address) => { setInputAddress(address); setAmounts({}); setPrepared([]); setPendingPermissionCalls([]); }} label="Sell / spend token" disabled={busy} onResolveAddress={(address) => resolveTokenAddress(address, "input")} />
            <TokenSelect tokens={availableTokens} value={outputAddress} onChange={(address) => { setOutputAddress(address); setPrepared([]); setPendingPermissionCalls([]); }} label="Buy / receive token" disabled={busy} excludeAddress={inputAddress} onResolveAddress={(address) => resolveTokenAddress(address, "output")} />
            <label className="text-xs font-semibold text-[var(--muted)]">Slippage tolerance (%)
              <input className={fieldClass} value={slippage} disabled={busy} inputMode="decimal" onChange={(event) => { setSlippage(event.target.value); setPrepared([]); }} />
            </label>
            {inputToken?.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase() && (
              <label className="text-xs font-semibold text-[var(--muted)]">STRK fee reserve per wallet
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
          <label className="text-xs font-semibold text-[var(--muted)]">Asset to sweep to master wallet
            <TokenSelect tokens={availableTokens} value={sweepAddress} onChange={setSweepAddress} label="Asset to sweep to master wallet" disabled={busy} onResolveAddress={(address) => resolveTokenAddress(address, "sweep")} />
          </label>
          <p className="self-end text-xs leading-5 text-[var(--muted)]">The master wallet pays the transaction fee. Each child wallet authorizes its own withdrawal call. Sweep one asset type per transaction.</p>
        </div>
      )}

      {mode !== "sweep" && (
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">
          KuboFun checks token limits, pool access, balances and network fees before trading. If a permission is missing, you approve all required permissions together once.
        </p>
      )}

      {mode !== "sweep" && prepared.length > 0 && (
        <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
          <h4 className="text-sm font-bold text-[var(--foreground)]">Review separate child-wallet trades</h4>
          <div className="mt-3 space-y-2">
            {prepared.map((item) => (
              <div key={item.wallet.id} className="flex flex-wrap justify-between gap-2 border-b border-[var(--border)] pb-2 text-xs">
                <span className="font-semibold text-[var(--foreground)]">{labels[String(item.wallet.id)] || `Wallet ${item.wallet.id}`}</span>
                <span className="text-[var(--foreground)]">{formatAmount(item.grossInput, item.inputDecimals)} {inputToken?.symbol}</span>
                <span className="text-right text-[var(--muted)]">Est. {formatAmount(item.expectedOutput, item.outputDecimals)} {outputToken?.symbol}<span className="block text-[10px]">Min. {formatAmount(item.minimumOutput, item.outputDecimals)}</span></span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-5 text-[var(--muted)]">Each trade is submitted separately from its child address. Fresh quotes are obtained at execution; final output can differ within your slippage setting.</p>
        </div>
      )}

      {pendingPermissionCalls.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/5 p-4">
          <p className="text-sm font-semibold text-[var(--foreground)]">One owner approval is needed</p>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{pendingPermissionCalls.length} required token and Ekubo pool permissions will be approved together for the selected wallets. This does not execute a trade.</p>
          <button className={buttonClass + " mt-3"} disabled={busy || selectedWallets.length > 10} onClick={approveRequiredPermissions}>{busy ? "Approving and refreshing quotes…" : "Approve once and get quote"}</button>
          {selectedWallets.length > 10 && <p className="mt-2 text-xs text-amber-200">Select 10 or fewer wallets for one owner approval.</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        {mode === "sweep" ? (
          <button className={buttonClass} disabled={busy || selectedWallets.length === 0 || !sweepToken} onClick={sweepSelectedToken}>{busy ? "Sweeping…" : `Sweep ${sweepToken?.symbol ?? "token"} to master wallet`}</button>
        ) : prepared.length > 0 ? (
          <button className={buttonClass} disabled={busy} onClick={executeBulkTrades}>{busy ? "Executing child trades…" : `${mode === "buy" ? "BUY" : "SELL"} ${prepared.length} SELECTED WALLET(S)`}</button>
        ) : (
          <button className={buttonClass} disabled={busy || selectedWallets.length === 0 || !inputToken || !outputToken || (inputToken.address.toLowerCase() === KUBO_CHAIN_CONFIG.mainnet.strk.toLowerCase() && !strkReserve.trim()) || selectedWallets.some((item) => !(amounts[String(item.id)] ?? "").trim())} onClick={prepareTrades}>{busy ? "Preparing quotes…" : mode === "buy" ? "Get buy quote" : "Get sell quote"}</button>
        )}
      </div>

      {results.length > 0 && (
        <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
          <h4 className="text-sm font-bold text-[var(--foreground)]">Wallet execution results</h4>
          <div className="mt-3 space-y-3">
            {results.map((result) => (
              <div key={result.walletId} className="border-b border-[var(--border)] pb-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--foreground)]">{labels[String(result.walletId)] || `Wallet ${result.walletId}`}</span>
                  <span className={result.status === "confirmed" || result.status === "swept" ? "text-emerald-300" : result.status === "failed" ? "text-red-300" : "text-[var(--muted)]"}>{result.status}</span>
                </div>
                <p className="mt-1 break-all text-[var(--muted)]">{result.address}</p>
                <p className="mt-1 text-[var(--muted)]">{result.message}</p>
                {result.transactionHash && <a className="mt-1 inline-block break-all text-[var(--accent)] underline" href={`https://voyager.online/tx/${result.transactionHash}`} target="_blank" rel="noreferrer">View transaction</a>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--foreground)]">Smart Account trading history</h4>
            <p className="mt-1 text-[11px] text-[var(--muted)]">Confirmed trades and withdrawals read directly from each child account on Starknet.</p>
          </div>
          <button className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={activityLoading} onClick={() => void refreshActivity()}>{activityLoading ? "Refreshing…" : "Refresh history"}</button>
        </div>
        {activityError && <p className="mt-3 text-xs text-amber-200">{activityError}</p>}
        {!activityLoading && !activityError && activity.length === 0 && <p className="mt-3 text-xs text-[var(--muted)]">No confirmed Smart Account trades or withdrawals have been found yet.</p>}
        <div className="mt-3 space-y-3">
          {activity.map((item) => {
            const input = availableTokens.find((token) => token.address.toLowerCase() === (item.inputToken ?? "").toLowerCase());
            const output = availableTokens.find((token) => token.address.toLowerCase() === (item.outputToken ?? "").toLowerCase());
            const token = availableTokens.find((entry) => entry.address.toLowerCase() === (item.token ?? "").toLowerCase());
            const inputDecimals = Math.max(0, Math.min(input?.decimals ?? 18, 36));
            const outputDecimals = Math.max(0, Math.min(output?.decimals ?? 18, 36));
            const tokenDecimals = Math.max(0, Math.min(token?.decimals ?? 18, 36));
            return (
              <div key={`${item.transactionHash}-${item.walletId}-${item.type}`} className="border-b border-[var(--border)] pb-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--foreground)]">{item.type} · {labels[String(item.walletId)] || `Wallet ${item.walletId}`}</span>
                  <span className="text-[var(--muted)]">Block {item.block}</span>
                </div>
                {item.type === "Trade" ? (
                  <p className="mt-1 text-[var(--muted)]">{formatAmount(BigInt(item.grossInput ?? "0"), inputDecimals)} {input?.symbol ?? "input"} → {formatAmount(BigInt(item.outputReceived ?? "0"), outputDecimals)} {output?.symbol ?? "output"} · fee {formatAmount(BigInt(item.fee ?? "0"), inputDecimals)} {input?.symbol ?? ""}</p>
                ) : (
                  <p className="mt-1 text-[var(--muted)]">Returned {formatAmount(BigInt(item.amount ?? "0"), tokenDecimals)} {token?.symbol ?? "token"} to master wallet</p>
                )}
                <a className="mt-1 inline-block break-all text-[var(--accent)] underline" href={`https://voyager.online/tx/${item.transactionHash}`} target="_blank" rel="noreferrer">View transaction on Voyager</a>
              </div>
            );
          })}
        </div>
      </div>

      {message && <p className="mt-4 break-words text-sm leading-6 text-[var(--foreground)]">{message}</p>}
    </section>
  );
}
