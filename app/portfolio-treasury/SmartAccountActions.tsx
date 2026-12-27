"use client";

import { useEffect, useMemo, useState } from "react";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import SmartAccountBulkOperations from "./SmartAccountBulkOperations";
import SmartAccountWalletBalances from "./SmartAccountWalletBalances";
import SmartAccountGuide from "./SmartAccountGuide";
import SmartAccountAutoSell from "./SmartAccountAutoSell";
import { encodeRoutes, type Quote } from "./PortfolioActions";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { useWallet } from "../components/WalletProvider";
import {
  createSmartAccountWalletCall,
  smartAccountTokenPolicyCall,
  smartAccountPoolPolicyCall,
  type SmartAccountPoolKey,
  smartAccountWithdrawCall,
} from "@/lib/portfolio-treasury/client";
import {
  readChildTokenBalance,
  readSmartAccountOverview,
  readSmartAccountWallet,
  readSmartAccountPoolAllowed,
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

type PreparedSession = {
  sessionId: string;
  sessionPublicKey: string;
  sessionExpiresAt: string;
  setupExpiresAt: string;
  permissions: string[];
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
  const [tradeInputAddress, setTradeInputAddress] = useState("");
  const [tradeOutputAddress, setTradeOutputAddress] = useState("");
  const [tradeAmount, setTradeAmount] = useState("");
  const [tradeSlippage, setTradeSlippage] = useState("1");
  const [preparedSession, setPreparedSession] = useState<PreparedSession | null>(null);
  const [batchWalletQuantity, setBatchWalletQuantity] = useState("5");
  const [preparedBatchSessions, setPreparedBatchSessions] = useState<PreparedSession[]>([]);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [pendingPoolKeys, setPendingPoolKeys] = useState<SmartAccountPoolKey[]>([]);
  const [pendingPoolAccountAddress, setPendingPoolAccountAddress] = useState("");
  const [approvedPoolKeys, setApprovedPoolKeys] = useState<SmartAccountPoolKey[]>([]);
  const [quotedPoolAccountAddress, setQuotedPoolAccountAddress] = useState("");

  const selectedWallet = useMemo(
    () => overview?.wallets.find((item) => String(item.id) === selectedWalletId) ?? null,
    [overview, selectedWalletId],
  );
  const tradeInputToken = useMemo(() => tokens.find((item) => item.address.toLowerCase() === tradeInputAddress.toLowerCase()) ?? null, [tokens, tradeInputAddress]);
  const tradeOutputToken = useMemo(() => tokens.find((item) => item.address.toLowerCase() === tradeOutputAddress.toLowerCase()) ?? null, [tokens, tradeOutputAddress]);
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
      const selectedId = Number(selectedWalletId);
      const selectedReadFailed =
        Number.isSafeInteger(selectedId) &&
        selectedId >= 1 &&
        selectedId <= result.walletCount &&
        result.walletErrors.some((error) => error.startsWith(`Smart wallet ${selectedId}:`));

      if (!selectedReadFailed) {
        const stillExists = result.wallets.some((item) => String(item.id) === selectedWalletId);
        if (!stillExists) {
          // Prefer the child wallet that already has tokens and STRK for fees.
          // This avoids dropping users onto a newly-created, empty wallet.
          const funded = await Promise.all(result.wallets.map(async (item) => {
            const [kuboResult, strkResult] = await Promise.allSettled([
              readChildTokenBalance(item.address, "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4"),
              readChildTokenBalance(item.address, KUBO_CHAIN_CONFIG.mainnet.strk),
            ]);
            const kubo = kuboResult.status === "fulfilled" ? kuboResult.value : 0n;
            const strk = strkResult.status === "fulfilled" ? strkResult.value : 0n;
            return { wallet: item, kubo, strk };
          }));
          funded.sort((left, right) => {
            const leftScore = (left.kubo > 0n ? 1 : 0) + (left.strk > 0n ? 2 : 0);
            const rightScore = (right.kubo > 0n ? 1 : 0) + (right.strk > 0n ? 2 : 0);
            if (leftScore !== rightScore) return rightScore - leftScore;
            if (left.strk !== right.strk) return left.strk > right.strk ? -1 : 1;
            if (left.kubo !== right.kubo) return left.kubo > right.kubo ? -1 : 1;
            return left.wallet.id - right.wallet.id;
          });
          setSelectedWalletId(String(funded[0]?.wallet.id ?? result.wallets[0]?.id ?? ""));
        }
      }
    } catch {
      setMessage("Could not read smart accounts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // Wallet identity is the only input to this initial read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.address]);

  useEffect(() => {
    if (!tokens.length) return;
    if (!tradeInputAddress) {
      const kubo = tokens.find((item) => item.symbol.toUpperCase() === "KUBO");
      setTradeInputAddress(kubo?.address ?? tokens[0].address);
    }
    if (!tradeOutputAddress) {
      const strk = tokens.find((item) => item.symbol.toUpperCase() === "STRK");
      const other = tokens.find((item) => item.address.toLowerCase() !== tradeInputAddress.toLowerCase());
      setTradeOutputAddress(strk?.address ?? other?.address ?? "");
    }
  }, [tokens, tradeInputAddress, tradeOutputAddress]);

  async function submit(calls: Call[]) {
    if (!wallet || !account?.address) {
      throw new Error("Connect your Starknet owner wallet first.");
    }
    const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
    setTxHash(hash);
    await waitForSuccessfulTransaction(
      new RpcProvider({
        nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl,
      }),
      hash,
    );
    return hash;
  }

  async function prepareSession() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!account?.address) throw new Error("Connect your owner wallet first.");
      const response = await fetch("/api/portfolio-treasury/session-keys/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownerAddress: account.address }),
      });
      const prepared = await response.json();
      if (!response.ok || !prepared.sessionId || !prepared.sessionPublicKey || !prepared.sessionExpiresAt) {
        throw new Error(prepared.error || "Secure session preparation failed.");
      }
      setPreparedSession(prepared as PreparedSession);
      setMessage("Review the restricted permissions before authorizing the session on-chain.");
    } catch {
      setMessage("Secure session preparation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function createSmartAccount() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!account?.address || !preparedSession) throw new Error("Prepare and review a session first.");
      const setupExpiry = Math.floor(new Date(preparedSession.setupExpiresAt).getTime() / 1000);
      if (!Number.isSafeInteger(setupExpiry) || setupExpiry <= Math.floor(Date.now() / 1000)) {
        throw new Error("The prepared session setup has expired. Prepare a new session.");
      }
      const expiry = Math.floor(new Date(preparedSession.sessionExpiresAt).getTime() / 1000);
      if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000)) {
        throw new Error("The prepared session expiry is invalid. Prepare a new session.");
      }

      await submit([createSmartAccountWalletCall(preparedSession.sessionPublicKey, String(expiry))]);
      const nextOverview = await readSmartAccountOverview(account.address);
      if (nextOverview.walletCount < 1) {
        throw new Error("The new smart account was not found after confirmation.");
      }

      // Read the exact ID confirmed by the manager. Never substitute an older
      // wallet merely because its RPC read succeeded while the newest read failed.
      const created = await readSmartAccountWallet(account.address, nextOverview.walletCount);
      const confirmedOverview: SmartAccountOverview = {
        ...nextOverview,
        wallets: [
          ...nextOverview.wallets.filter((item) => item.id !== created.id),
          created,
        ].sort((a, b) => a.id - b.id),
        walletErrors: nextOverview.walletErrors.filter(
          (error) => !error.startsWith(`Smart wallet ${created.id}:`),
        ),
      };

      const activationResponse = await fetch("/api/portfolio-treasury/session-keys/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: preparedSession.sessionId,
          accountAddress: created.address,
        }),
      });
      const activation = await activationResponse.json();
      if (!activationResponse.ok || activation.status !== "active") {
        throw new Error(activation.error || "The on-chain account was created, but session activation needs attention.");
      }

      setOverview(confirmedOverview);
      setSelectedWalletId(String(created.id));
      setPreparedSession(null);
      setMessage(`Smart Account ${created.id} created. Its restricted trading session is active. Allowlist tokens and set limits before trading.`);
      onConfirmed();
    } catch {
      setMessage("Smart-account creation failed.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function prepareBatchSessions() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    setPreparedBatchSessions([]);
    try {
      if (!account?.address) throw new Error("Connect your owner wallet first.");
      const quantity = Number(batchWalletQuantity);
      const remainingSlots = Math.max(0, 100 - (overview?.walletCount ?? 0) - (overview?.legacyWalletCount ?? 0));
      if (!Number.isSafeInteger(quantity) || quantity < 2 || quantity > Math.min(10, remainingSlots)) {
        throw new Error(`Choose between 2 and ${Math.min(10, remainingSlots)} wallets. ${remainingSlots} Smart Account slot(s) remain in this manager.`);
      }

      const sessions: PreparedSession[] = [];
      for (let index = 0; index < quantity; index += 1) {
        const response = await fetch("/api/portfolio-treasury/session-keys/prepare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ownerAddress: account.address }),
        });
        const prepared = await response.json();
        if (!response.ok || !prepared.sessionId || !prepared.sessionPublicKey || !prepared.sessionExpiresAt || !prepared.setupExpiresAt) {
          throw new Error(prepared.error || `Could not prepare the session for wallet ${index + 1}.`);
        }
        sessions.push(prepared as PreparedSession);
      }
      setPreparedBatchSessions(sessions);
      setMessage(`${sessions.length} separate trading sessions are ready. Review the shared restrictions, then create the child wallets in one owner-signed transaction.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Batch session preparation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function createBatchSmartAccounts() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!account?.address || !preparedBatchSessions.length) {
        throw new Error("Prepare the child-wallet sessions first.");
      }
      const now = Math.floor(Date.now() / 1000);
      for (const session of preparedBatchSessions) {
        const setupExpiry = Math.floor(new Date(session.setupExpiresAt).getTime() / 1000);
        const expiry = Math.floor(new Date(session.sessionExpiresAt).getTime() / 1000);
        if (!Number.isSafeInteger(setupExpiry) || setupExpiry <= now || !Number.isSafeInteger(expiry) || expiry <= now) {
          throw new Error("One or more prepared sessions expired. Prepare the batch again.");
        }
      }

      const before = await readSmartAccountOverview(account.address);
      const firstWalletId = before.walletCount + 1;
      const calls = preparedBatchSessions.map((session) =>
        createSmartAccountWalletCall(session.sessionPublicKey, String(Math.floor(new Date(session.sessionExpiresAt).getTime() / 1000))),
      );
      await submit(calls);

      const after = await readSmartAccountOverview(account.address);
      if (after.walletCount < before.walletCount + preparedBatchSessions.length) {
        throw new Error("The creation transaction confirmed, but the manager did not report every requested child wallet. Refresh before retrying.");
      }

      const createdWallets = await Promise.all(
        preparedBatchSessions.map((_, index) => readSmartAccountWallet(account.address, firstWalletId + index)),
      );
      const activationResults = await Promise.all(
        preparedBatchSessions.map(async (session, index) => {
          try {
            const response = await fetch("/api/portfolio-treasury/session-keys/activate", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                sessionId: session.sessionId,
                accountAddress: createdWallets[index].address,
              }),
            });
            const activation = await response.json();
            return {
              walletId: createdWallets[index].id,
              active: response.ok && activation.status === "active",
              error: activation.error as string | undefined,
            };
          } catch {
            return {
              walletId: createdWallets[index].id,
              active: false,
              error: "Session activation request could not be completed.",
            };
          }
        }),
      );

      const refreshed = await readSmartAccountOverview(account.address);
      setOverview(refreshed);
      setSelectedWalletId(String(createdWallets[createdWallets.length - 1]?.id ?? ""));
      setPreparedBatchSessions([]);
      const failed = activationResults.filter((item) => !item.active);
      if (failed.length) {
        setMessage(`${createdWallets.length} child wallets were created. ${failed.length} trading session(s) need attention: ${failed.map((item) => `Wallet ${item.walletId}`).join(", ")}. Do not recreate those wallets; refresh and repair their sessions.`);
      } else {
        setMessage(`${createdWallets.length} independent Smart Accounts created and their separate trading sessions activated successfully.`);
      }
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Batch smart-account creation failed.");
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

  async function removeToken() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !selectedToken) throw new Error("Choose a smart account and token.");
      await submit([
        smartAccountTokenPolicyCall(selectedWallet.address, selectedToken.address, false, 0n, 0n),
      ]);
      setMessage(`${selectedToken.symbol} was removed from Smart Account ${selectedWallet.id}'s session allowlist.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Token permission removal failed.");
    } finally {
      setBusy(false);
    }
  }

  async function approvePendingPools() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !pendingPoolKeys.length || selectedWallet.address !== pendingPoolAccountAddress) {
        throw new Error("Switch back to the smart account that requested these pool approvals, then retry.");
      }
      await submit(pendingPoolKeys.map((poolKey) =>
        smartAccountPoolPolicyCall(selectedWallet.address, poolKey, true),
      ));
      setPendingPoolKeys([]);
      setPendingPoolAccountAddress("");
      setApprovedPoolKeys((current) => [...current, ...pendingPoolKeys]);
      setMessage(`Approved ${pendingPoolKeys.length} exact Ekubo pool key(s) on Smart Account ${selectedWallet.id}. Retry the trade to request a fresh quote.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Ekubo pool approval failed.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeQuotedPools() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !approvedPoolKeys.length || selectedWallet.address !== quotedPoolAccountAddress) {
        throw new Error("Switch back to the smart account that owns these pool permissions, then retry.");
      }
      await submit(approvedPoolKeys.map((poolKey) =>
        smartAccountPoolPolicyCall(selectedWallet.address, poolKey, false),
      ));
      setApprovedPoolKeys([]);
      setMessage(`Revoked ${approvedPoolKeys.length} exact Ekubo pool permission(s) on Smart Account ${selectedWallet.id}.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Ekubo pool permission revocation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function executeAutomatedTrade() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !account?.address || !tradeInputToken || !tradeOutputToken) {
        throw new Error("Choose a smart account and two trade tokens.");
      }
      if (tradeInputToken.address.toLowerCase() === tradeOutputToken.address.toLowerCase()) {
        throw new Error("Choose two different tokens.");
      }
      if (!/^\d{1,2}(\.\d{1,2})?$/.test(tradeSlippage)) {
        throw new Error("Enter slippage between 0.5% and 49%.");
      }
      const [whole, fraction = ""] = tradeSlippage.split(".");
      const slippageBps = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
      if (slippageBps < 50n || slippageBps > 4900n) {
        throw new Error("Slippage must be between 0.5% and 49%.");
      }

      const inputDecimals = Math.max(0, Math.min(tradeInputToken.decimals ?? 18, 36));
      const grossInput = parseAmount(tradeAmount, inputDecimals);
      if (grossInput <= 0n || grossInput > (1n << 128n) - 1n) {
        throw new Error("Trade amount must be positive and fit within u128.");
      }
      const serviceFee = grossInput * 50n / 10_000n;
      if (serviceFee <= 0n || serviceFee >= grossInput) {
        throw new Error("Trade amount is too small for the 0.5% service fee.");
      }
      const netInput = grossInput - serviceFee;

      const params = new URLSearchParams({
        tokenIn: tradeInputToken.address,
        tokenOut: tradeOutputToken.address,
        amount: netInput.toString(),
      });
      const quoteResponse = await fetch(`/api/ekubo/quote?${params.toString()}`, { cache: "no-store" });
      const quoteData = await quoteResponse.json();
      if (!quoteResponse.ok || !quoteData?.success || !quoteData?.quote) {
        throw new Error(quoteData?.error || "Ekubo could not quote this trade.");
      }
      const quote = quoteData.quote as Quote;
      const nowSeconds = Math.floor(Date.now() / 1000);
      if (
        !Number.isSafeInteger(quote.quote_timestamp) ||
        !quote.quote_timestamp ||
        quote.quote_timestamp < nowSeconds - 30 ||
        quote.quote_timestamp > nowSeconds + 5
      ) {
        throw new Error("The Ekubo quote is stale. Try again.");
      }

      const uniquePoolKeys = Array.from(new Map(
        quote.splits.flatMap((split) => split.route.map((node) => node.pool_key)).map((poolKey) => [
          [poolKey.token0, poolKey.token1, poolKey.fee, poolKey.tick_spacing, poolKey.extension].map(String).join(":"),
          poolKey,
        ]),
      ).values());
      const poolsNeedingApproval: SmartAccountPoolKey[] = [];
      const poolsAlreadyApproved: SmartAccountPoolKey[] = [];
      setQuotedPoolAccountAddress(selectedWallet.address);
      for (const poolKey of uniquePoolKeys) {
        if (await readSmartAccountPoolAllowed(selectedWallet.address, poolKey)) {
          poolsAlreadyApproved.push(poolKey);
        } else {
          poolsNeedingApproval.push(poolKey);
        }
      }
      setApprovedPoolKeys(poolsAlreadyApproved);
      if (poolsNeedingApproval.length) {
        setPendingPoolKeys(poolsNeedingApproval);
        setPendingPoolAccountAddress(selectedWallet.address);
        setMessage(`${poolsNeedingApproval.length} exact Ekubo pool key(s) need approval from your owner wallet. Review them below, approve them, then retry the trade.`);
        return;
      }
      setPendingPoolKeys([]);
      setPendingPoolAccountAddress("");

      const expectedOutput = BigInt(quote.total_calculated);
      const minOutput = expectedOutput * (10_000n - slippageBps) / 10_000n;
      if (minOutput <= 0n || minOutput > (1n << 128n) - 1n) {
        throw new Error("Minimum output is outside the supported range.");
      }
      const routeCalldata = encodeRoutes(quote, tradeInputToken.address, tradeOutputToken.address, netInput);
      const response = await fetch("/api/portfolio-treasury/session-trades", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          ownerAddress: account.address,
          accountAddress: selectedWallet.address,
          inputToken: tradeInputToken.address,
          outputToken: tradeOutputToken.address,
          grossInput: grossInput.toString(),
          minOutput: minOutput.toString(),
          deadline: quote.quote_timestamp + 30,
          routeCalldata,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error || "Buy or sell submission failed.");
      if (result.status !== "confirmed" || !result.transactionHash) {
        throw new Error(`Trade request status: ${result.status || "unknown"}. Do not resubmit with a new request until you check the execution record.`);
      }
      setTxHash(result.transactionHash);
      setMessage(`Trade confirmed from Smart Account ${selectedWallet.id}. Expected minimum: ${minOutput.toString()} raw ${tradeOutputToken.symbol}. The 0.5% KuboFun service fee was charged once.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Automated trade failed.");
    } finally {
      setBusy(false);
    }
  }

  async function rotateSession() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!account?.address || !selectedWallet || !preparedSession) {
        throw new Error("Choose a smart account and prepare a new session first.");
      }
      const setupExpiry = Math.floor(new Date(preparedSession.setupExpiresAt).getTime() / 1000);
      if (!Number.isSafeInteger(setupExpiry) || setupExpiry <= Math.floor(Date.now() / 1000)) {
        throw new Error("The prepared session setup has expired. Prepare a new session.");
      }
      const expiry = Math.floor(new Date(preparedSession.sessionExpiresAt).getTime() / 1000);
      if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000)) {
        throw new Error("The prepared session expiry is invalid. Prepare a new session.");
      }

      const hash = await submit([{
        contract_address: selectedWallet.address,
        entry_point: "set_session",
        calldata: [preparedSession.sessionPublicKey, String(expiry)],
      }]);
      const activationResponse = await fetch("/api/portfolio-treasury/session-keys/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: preparedSession.sessionId,
          accountAddress: selectedWallet.address,
        }),
      });
      const activation = await activationResponse.json();
      if (!activationResponse.ok || activation.status !== "active") {
        throw new Error(activation.error || "The on-chain session changed, but server activation needs attention.");
      }

      setPreparedSession(null);
      setTxHash(hash);
      setMessage(`The trading session for Smart Account ${selectedWallet.id} has been rotated and re-encrypted on the server.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Session rotation failed.");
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
      const sync = await fetch("/api/portfolio-treasury/session-keys/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountAddress: selectedWallet.address }),
      });
      const syncData = await sync.json();
      if (!sync.ok) throw new Error(syncData.error || "On-chain revocation succeeded, but server status sync failed.");
      setMessage(`Automated session revoked on Smart Account ${selectedWallet.id}. Sending funds back to your wallet is still available.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Session revocation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function depositTokens() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !selectedToken) throw new Error("Choose a smart account and deposit token.");
      const decimals = Math.max(0, Math.min(selectedToken.decimals ?? 18, 36));
      const amount = parseAmount(depositAmount, decimals);
      if (amount <= 0n || amount > (1n << 128n) - 1n) {
        throw new Error("Deposit amount must be positive and fit within u128.");
      }
      const low = amount & ((1n << 128n) - 1n);
      const high = amount >> 128n;
      await submit([{
        contract_address: selectedToken.address,
        entry_point: "transfer",
        calldata: [selectedWallet.address, low.toString(), high.toString()],
      }]);
      setDepositAmount("");
      setMessage(`Deposited ${selectedToken.symbol} into Smart Account ${selectedWallet.id}. The owner wallet paid for this transfer.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Smart-account deposit failed.");
    } finally {
      setBusy(false);
    }
  }

  async function recoverTokens() {
    setBusy(true);
    setMessage("");
    setTxHash("");
    try {
      if (!selectedWallet || !selectedToken) throw new Error("Choose a smart account and recovery token.");
      const decimals = Math.max(0, Math.min(selectedToken.decimals ?? 18, 36));
      const amount = parseAmount(withdrawAmount, decimals);
      if (amount <= 0n || amount > (1n << 128n) - 1n) throw new Error("Recovery amount must fit within u128.");
      const balance = await readChildTokenBalance(selectedWallet.address, selectedToken.address);
      if (amount > balance) throw new Error("The smart account does not hold enough of this token.");
      await submit([smartAccountWithdrawCall(selectedWallet.address, selectedToken.address, amount)]);
      setWithdrawAmount("");
      setMessage(`Recovered ${selectedToken.symbol} to your owner wallet. Recovery remains available even below the KUBO eligibility threshold.`);
      onConfirmed();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Token recovery failed.");
    } finally {
      setBusy(false);
    }
  }

  const tradeActionLabel = tradeOutputToken?.symbol.toUpperCase() === "KUBO"
    ? "Buy KUBO"
    : tradeInputToken?.symbol.toUpperCase() === "KUBO"
      ? "Sell KUBO"
      : "Swap tokens";
  const fieldClass = "mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-3 text-sm text-[var(--foreground)] outline-none focus:border-[#C7A45A]/60";
  const buttonClass = "rounded-xl bg-[#C7A45A] px-4 py-3 text-sm font-bold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-40";

  if (!account?.address) return null;

  return (
    <section className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-[var(--foreground)]">Your trading wallets</h3>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
            Choose a wallet, pick the tokens you want to trade, and enter an amount. Your funded wallet is selected automatically.
          </p>
        </div>
        <span className="rounded-full border border-[#C7A45A]/30 px-3 py-1.5 text-[10px] text-[#E5C77E]">Owner controlled</span>
      </div>

      <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
        <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">How does this work?</summary>
        <SmartAccountGuide />
      </details>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {!preparedSession ? (
          <button className={buttonClass} disabled={busy} onClick={prepareSession}>
            {busy ? "Preparing…" : "Approve this wallet once"}
          </button>
        ) : (
          <div className="w-full rounded-xl border border-[#C7A45A]/30 bg-[var(--background)] p-4">
            <p className="text-xs font-semibold text-[#E5C77E]">Approve this wallet</p>
            <p className="mt-1 text-[10px] text-[var(--muted)]">Access expires: {new Date(preparedSession.sessionExpiresAt).toLocaleString()} · Approval expires: {new Date(preparedSession.setupExpiresAt).toLocaleString()}</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-5 text-[var(--foreground)]">
              {preparedSession.permissions.map((permission) => <li key={permission}>{permission}</li>)}
            </ul>
            <div className="mt-4 flex flex-wrap gap-3">
              {selectedWallet ? (
                <button className={buttonClass} disabled={busy} onClick={rotateSession}>
                  {busy ? "Approving…" : `Approve wallet`}
                </button>
              ) : (
                <button className={buttonClass} disabled={busy} onClick={createSmartAccount}>
                  {busy ? "Creating wallet…" : "Create wallet and approve access"}
                </button>
              )}
              <button className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={busy} onClick={() => setPreparedSession(null)}>Cancel</button>
            </div>
          </div>
        )}
        <button className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={busy || loading} onClick={() => void refresh()}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
        <span className="text-xs text-[var(--muted)]">
          {overview ? `${overview.walletCount} smart account${overview.walletCount === 1 ? "" : "s"}` : "Loading smart accounts…"}
        </span>
      </div>

      {overview?.wallets.length ? (
        <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">View wallet balances</summary>
          <SmartAccountWalletBalances wallets={overview.wallets} />
        </details>
      ) : null}

      <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
        <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">Create more wallets (optional)</summary>
        <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-semibold text-[var(--muted)]">
              Number of extra wallets
              <p className="mt-1 text-xs font-normal leading-5 text-[var(--muted)]">You already have wallets. You do not need to create more to start trading.</p>
              <input
                className={fieldClass}
                type="number"
                min="2"
                max={Math.min(10, Math.max(0, 100 - (overview?.walletCount ?? 0) - (overview?.legacyWalletCount ?? 0)))}
                step="1"
                value={batchWalletQuantity}
                disabled={busy}
                onChange={(event) => { setBatchWalletQuantity(event.target.value); setPreparedBatchSessions([]); }}
              />
            </label>
            <button className={buttonClass} disabled={busy || Number(batchWalletQuantity) < 2 || Number(batchWalletQuantity) > Math.min(10, Math.max(0, 100 - (overview?.walletCount ?? 0) - (overview?.legacyWalletCount ?? 0)))} onClick={prepareBatchSessions}>
              {busy ? "Preparing sessions…" : "Continue"}
            </button>
          </div>
          {preparedBatchSessions.length > 0 && (
            <div className="mt-4 rounded-lg border border-[#C7A45A]/25 p-3">
              <p className="text-sm font-semibold text-[var(--foreground)]">{preparedBatchSessions.length} independent sessions prepared</p>
              <p className="mt-1 text-xs leading-5 text-[var(--muted)]">Each new child wallet receives its own encrypted session key. The owner wallet will deploy all selected child accounts in one transaction. Session permissions are the same restricted trade-only permissions shown above.</p>
              <button className={buttonClass + " mt-3"} disabled={busy} onClick={createBatchSmartAccounts}>
                {busy ? "Creating and activating…" : `Create ${preparedBatchSessions.length} smart wallets`}
              </button>
              <button className="ml-2 rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={busy} onClick={() => setPreparedBatchSessions([])}>Cancel batch</button>
            </div>
          )}
        </div>
      </details>

      {overview?.wallets.length ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[var(--muted)]">
            Choose wallet
            <select className={fieldClass} value={selectedWalletId} onChange={(event) => setSelectedWalletId(event.target.value)}>
              {overview.wallets.map((item) => (
                <option key={item.id} value={String(item.id)}>Smart Account {item.id} · {item.address.slice(0, 8)}…{item.address.slice(-6)}</option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            {selectedWallet ? <p className="break-all text-xs text-[var(--muted)]">{selectedWallet.address}</p> : null}
          </div>
        </div>
      ) : null}

      {selectedWallet ? (
        <>
        <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
          <h4 className="text-sm font-bold text-[var(--foreground)]">Buy or sell</h4>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">Choose what you want to pay and receive, enter the amount, then confirm. If this is your first trade, your wallet may ask you to approve it.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-semibold text-[var(--muted)]">You pay
              <select className={fieldClass} value={tradeInputAddress} onChange={(event) => setTradeInputAddress(event.target.value)}>
                {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-[var(--muted)]">You receive
              <select className={fieldClass} value={tradeOutputAddress} onChange={(event) => setTradeOutputAddress(event.target.value)}>
                {tokens.filter((token) => token.address.toLowerCase() !== tradeInputAddress.toLowerCase()).map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-[var(--muted)]">Amount to spend
              <input className={fieldClass} value={tradeAmount} onChange={(event) => setTradeAmount(event.target.value)} placeholder="Amount" inputMode="decimal" />
            </label>
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--muted)]">More settings</summary>
            <label className="mt-3 block text-xs font-semibold text-[var(--muted)]">Allow price to change by (%)
              <input className={fieldClass} value={tradeSlippage} onChange={(event) => setTradeSlippage(event.target.value)} inputMode="decimal" />
            </label>
          </details>
          
          <button className={buttonClass + " mt-4"} disabled={busy || !tradeInputToken || !tradeOutputToken || !tradeAmount} onClick={executeAutomatedTrade}>
            {busy ? "Processing…" : tradeActionLabel}
          </button>

          {approvedPoolKeys.length && quotedPoolAccountAddress === selectedWallet.address ? (
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs font-semibold text-[var(--foreground)]">Trading pool already approved</p>
              <ul className="mt-2 space-y-1 text-[10px] text-[var(--muted)]">
                {approvedPoolKeys.map((poolKey) => (
                  <li key={`${poolKey.token0}:${poolKey.token1}:${poolKey.fee}:${poolKey.tick_spacing}:${poolKey.extension}`} className="break-all">
                    {poolKey.token0} / {poolKey.token1} · fee {poolKey.fee} · spacing {poolKey.tick_spacing} · extension {poolKey.extension}
                  </li>
                ))}
              </ul>
              <button className="mt-3 rounded-xl border border-red-400/30 px-4 py-3 text-xs font-semibold text-red-200 disabled:opacity-40" disabled={busy} onClick={revokeQuotedPools}>
                Revoke these pool permissions
              </button>
            </div>
          ) : null}
          {pendingPoolKeys.length && pendingPoolAccountAddress === selectedWallet.address ? (
            <div className="mt-4 rounded-xl border border-[#C7A45A]/30 bg-[var(--surface)] p-4">
              <p className="text-xs font-semibold text-[#E5C77E]">One more approval is needed</p>
              <p className="mt-1 text-[11px] leading-5 text-[var(--muted)]">Your owner wallet must approve this trading pool once. Confirm the approval in your wallet, then try the trade again.</p>
              <ul className="mt-3 space-y-2 text-[10px] text-[var(--foreground)]">
                {pendingPoolKeys.map((poolKey, index) => (
                  <li key={`${poolKey.token0}:${poolKey.token1}:${poolKey.fee}:${poolKey.tick_spacing}:${poolKey.extension}`} className="break-all rounded-lg bg-[var(--background)] p-2">
                    Pool {index + 1}: {poolKey.token0} / {poolKey.token1}<br />
                    Fee: {poolKey.fee} · Tick spacing: {poolKey.tick_spacing}<br />
                    Extension: {poolKey.extension}
                  </li>
                ))}
              </ul>
              <button className={buttonClass + " mt-3"} disabled={busy} onClick={approvePendingPools}>
                {busy ? "Approving…" : "Approve pool"}
              </button>
            </div>
          ) : null}
        </div>

        <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">Add or withdraw funds</summary>
          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
            <h4 className="text-sm font-bold text-[var(--foreground)]">Send funds back to your wallet</h4>
            <p className="mt-1 text-xs leading-5 text-[var(--muted)]">Send tokens from this child wallet back to your connected wallet.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <select className={fieldClass} value={selectedTokenAddress} onChange={(event) => setSelectedTokenAddress(event.target.value)}>
                <option value="">Choose token</option>
                {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}
              </select>
              <input className={fieldClass} value={withdrawAmount} onChange={(event) => setWithdrawAmount(event.target.value)} placeholder="Amount to send back" inputMode="decimal" />
              <button className={buttonClass} disabled={busy || !selectedToken || !withdrawAmount} onClick={recoverTokens}>Send back</button>
            </div>
          </div>
        </details>

        <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">Add funds or manage approvals</summary>
          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
            <h4 className="text-sm font-bold text-[var(--foreground)]">Allow tokens for trading</h4>
            <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
              Approve each token this wallet will use. Set the maximum amount for one trade and per day.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <label className="text-xs font-semibold text-[var(--muted)]">
                Token
                <select className={fieldClass} value={selectedTokenAddress} onChange={(event) => setSelectedTokenAddress(event.target.value)}>
                  <option value="">Choose token</option>
                  {tokens.map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-[var(--muted)]">
                Maximum per trade
                <input className={fieldClass} value={maxPerTrade} onChange={(event) => setMaxPerTrade(event.target.value)} placeholder="e.g. 100" inputMode="decimal" />
              </label>
              <label className="text-xs font-semibold text-[var(--muted)]">
                Maximum per day
                <input className={fieldClass} value={dailyLimit} onChange={(event) => setDailyLimit(event.target.value)} placeholder="e.g. 500" inputMode="decimal" />
              </label>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="text-xs font-semibold text-[var(--muted)]">
                Add funds ({selectedToken?.symbol ?? "token"})
                <input className={fieldClass} value={depositAmount} onChange={(event) => setDepositAmount(event.target.value)} placeholder="Amount to fund account" inputMode="decimal" />
              </label>
              <p className="text-[11px] leading-5 text-[var(--muted)]">Move tokens from your connected wallet into this child wallet. It also needs STRK to pay network fees.</p>
              <button className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={busy || !selectedToken || !depositAmount} onClick={depositTokens}>Add funds</button>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button className={buttonClass} disabled={busy || !selectedToken || !maxPerTrade || !dailyLimit} onClick={configureToken}>
                {busy ? "Saving…" : "Approve token"}
              </button>
              <button className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] disabled:opacity-40" disabled={busy || !selectedToken} onClick={removeToken}>
                Remove token approval
              </button>
              <button className="rounded-xl border border-red-400/30 px-4 py-3 text-sm font-semibold text-red-200 disabled:opacity-40" disabled={busy} onClick={revokeSession}>
                Turn off trading access
              </button>
            </div>
          </div>
        </details>
        </>
      ) : null}

      {overview?.wallets.length ? (
        <>
          <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
            <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">Automatic selling</summary>
            <SmartAccountAutoSell wallets={overview.wallets} tokens={tokens} />
          </details>
          <details className="mt-4 rounded-xl border border-[var(--border)] p-3">
            <summary className="cursor-pointer text-sm font-semibold text-[var(--foreground)]">Trade with multiple wallets</summary>
            <SmartAccountBulkOperations wallets={overview.wallets} tokens={tokens} onConfirmed={refresh} />
          </details>
        </>
      ) : null}

      {message ? <p className="mt-4 break-words text-sm text-[var(--foreground)]">{message}</p> : null}
      {txHash ? <p className="mt-2 break-all text-xs text-[var(--muted)]">Transaction: {txHash}</p> : null}
      {overview?.walletErrors.length ? <p className="mt-2 text-xs text-amber-200">{overview.walletErrors.join(" · ")}</p> : null}
    </section>
  );
}
