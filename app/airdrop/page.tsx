"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  airdropOperationStorageKey,
  restoreAirdropOperation,
  serializeAirdropOperation,
  type PersistedAirdropOperation,
} from "@/lib/starknet/airdrop-operation";
import { RpcProvider } from "starknet";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";
import { useWallet } from "@/app/components/WalletProvider";
import TokenSelect from "@/app/portfolio-treasury/TokenSelect";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { readChildTokenBalance } from "@/lib/portfolio-treasury/read";
import {
  buildErc20TransferCall,
  formatTokenAmount,
  parseAirdropRecipients,
  calculateAirdropServiceFee,
  parseTokenAmount,
  type ParsedAirdropRecipient,
} from "@/lib/starknet/airdrop";
import {
  submitWalletTransaction,
  waitForSuccessfulTransaction,
} from "@/lib/starknet/wallet-transactions";

type Token = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logo_url?: string | null;
  logoUrl?: string | null;
};

type RecipientStatus = "pending" | "submitted" | "confirmed" | "failed";

const KUBO_TOKEN_ADDRESS = "0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";
const STRK_TOKEN_ADDRESS = KUBO_CHAIN_CONFIG.mainnet.strk;
const AIRDROP_FEE_TREASURY = "0x01190c9b2a84d7cca6ff8acedccf05f9a3d0132cf550e752a3d3b857bab0f9aa";
const MAX_BATCH_RECIPIENTS = 50;
const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;

function shortenAddress(value: string) {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

function statusLabel(status: RecipientStatus) {
  if (status === "confirmed") return "Confirmed";
  if (status === "submitted") return "Submitted";
  if (status === "failed") return "Failed";
  return "Waiting";
}

export default function AirdropPage() {
  const { wallet, account } = useWallet();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [tokenAddress, setTokenAddress] = useState("");
  const [tokenLoading, setTokenLoading] = useState(true);
  const [tokenError, setTokenError] = useState("");
  const [recipientInput, setRecipientInput] = useState("address,amount\n");
  const [fileName, setFileName] = useState("");
  const [gasReserve, setGasReserve] = useState("0.01");
  const [preview, setPreview] = useState<ParsedAirdropRecipient[] | null>(null);
  const [previewSender, setPreviewSender] = useState("");
  const [statuses, setStatuses] = useState<Record<string, RecipientStatus>>({});
  const [tokenBalance, setTokenBalance] = useState<bigint | null>(null);
  const [strkBalance, setStrkBalance] = useState<bigint | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [pendingHash, setPendingHash] = useState("");
  const [pendingAddresses, setPendingAddresses] = useState<string[]>([]);
  const [pendingFeeIncluded, setPendingFeeIncluded] = useState(false);
  const [serviceFeePaid, setServiceFeePaid] = useState(false);
  const [restoredWallet, setRestoredWallet] = useState("");

  const provider = useMemo(() => new RpcProvider({ nodeUrl: RPC_URL }), []);
  const selectedToken = useMemo(
    () => tokens.find((token) => token.address.toLowerCase() === tokenAddress.toLowerCase()) ?? null,
    [tokens, tokenAddress],
  );
  const totalAmount = useMemo(
    () => preview?.reduce((total, recipient) => total + recipient.rawAmount, 0n) ?? 0n,
    [preview],
  );
  const confirmedCount = preview?.filter((recipient) => statuses[recipient.address.toLowerCase()] === "confirmed").length ?? 0;
  const batchCount = preview ? Math.ceil(preview.length / MAX_BATCH_RECIPIENTS) : 0;
  const serviceFee = preview ? calculateAirdropServiceFee(preview.length) : 0n;
  const isComplete = Boolean(preview?.length && confirmedCount === preview.length);

  useEffect(() => {
    let active = true;
    fetch("/api/ekubo/tokens", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the supported token list.");
        return response.json();
      })
      .then((data) => {
        if (!active) return;
        const rows = Array.isArray(data) ? data : Array.isArray(data?.tokens) ? data.tokens : [];
        const discovered = rows
          .filter((item: any) =>
            typeof item?.address === "string" &&
            /^0x[0-9a-f]{1,64}$/i.test(item.address) &&
            Number.isInteger(Number(item?.decimals)) &&
            Number(item.decimals) >= 0 &&
            Number(item.decimals) <= 36,
          )
          .map((item: any) => ({
            address: item.address,
            name: item.name || "Unknown token",
            symbol: item.symbol || "UNKNOWN",
            decimals: Number(item.decimals),
            logo_url: item.logo_url || item.logoUrl || null,
          })) as Token[];
        const unique = new Map(discovered.map((token) => [token.address.toLowerCase(), token]));
        if (!unique.has(KUBO_TOKEN_ADDRESS.toLowerCase())) {
          unique.set(KUBO_TOKEN_ADDRESS.toLowerCase(), {
            address: KUBO_TOKEN_ADDRESS, name: "KuboFun", symbol: "KUBO", decimals: 18,
            logo_url: "/kubofun-logo-transparent.png",
          });
        }
        if (!unique.has(STRK_TOKEN_ADDRESS.toLowerCase())) {
          unique.set(STRK_TOKEN_ADDRESS.toLowerCase(), {
            address: STRK_TOKEN_ADDRESS, name: "Starknet", symbol: "STRK", decimals: 18,
            logo_url: "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo",
          });
        }
        const options = [...unique.values()].sort((a, b) =>
          a.symbol.toUpperCase() === "KUBO" ? -1 : b.symbol.toUpperCase() === "KUBO" ? 1 : a.symbol.localeCompare(b.symbol),
        );
        setTokens(options);
        setTokenAddress(options.find((token) => token.symbol.toUpperCase() === "KUBO")?.address ?? options[0]?.address ?? "");
      })
      .catch((error) => {
        if (active) {
          setTokenError(error instanceof Error ? error.message : "Token list unavailable.");
          const fallbackTokens: Token[] = [
            { address: KUBO_TOKEN_ADDRESS, name: "KuboFun", symbol: "KUBO", decimals: 18, logo_url: "/kubofun-logo-transparent.png" },
            { address: STRK_TOKEN_ADDRESS, name: "Starknet", symbol: "STRK", decimals: 18, logo_url: "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo" },
          ];
          setTokens(fallbackTokens);
          setTokenAddress(KUBO_TOKEN_ADDRESS);
        }
      })
      .finally(() => {
        if (active) setTokenLoading(false);
      });
    return () => { active = false; };
  }, []);

  function persistOperation(operation: PersistedAirdropOperation): boolean {
    try {
      window.localStorage.setItem(
        airdropOperationStorageKey(operation.sender),
        serializeAirdropOperation(operation),
      );
      return true;
    } catch (error) {
      console.warn("Could not persist the KuboFun airdrop recovery state:", error);
      return false;
    }
  }

  useEffect(() => {
    const sender = account?.address?.toLowerCase();
    if (!sender || tokenLoading) return;

    setPreview(null);
    setPreviewSender("");
    setStatuses({});
    setTokenBalance(null);
    setStrkBalance(null);
    setTransactionHash("");
    setPendingHash("");
    setPendingAddresses([]);
    setPendingFeeIncluded(false);
    setServiceFeePaid(false);

    const key = airdropOperationStorageKey(sender);
    try {
      const raw = window.localStorage.getItem(key);
      const restored = raw ? restoreAirdropOperation(raw, sender) : null;
      if (restored) {
        setPreview(restored.recipients);
        setPreviewSender(restored.sender);
        setStatuses(restored.statuses);
        setTokenAddress(restored.tokenAddress);
        setTokens((current) =>
          current.some((token) => token.address.toLowerCase() === restored.tokenAddress.toLowerCase())
            ? current
            : [...current, restored.token],
        );
        setRecipientInput(restored.recipientInput);
        setFileName(restored.fileName);
        setGasReserve(restored.gasReserve);
        setTransactionHash(restored.transactionHash);
        setPendingHash(restored.pendingHash);
        setPendingAddresses(restored.pendingAddresses);
        setPendingFeeIncluded(restored.pendingFeeIncluded);
        setServiceFeePaid(restored.serviceFeePaid);
        setMessage(
          restored.pendingHash
            ? "Recovered this airdrop and its pending transaction. Check confirmation before sending another batch."
            : "Recovered your previous airdrop progress. Continue this distribution or create a new preview for a new fee.",
        );
      } else if (raw) {
        window.localStorage.removeItem(key);
        setMessage("A saved airdrop record could not be validated and was cleared. Review the recipients and create a fresh preview.");
      }
    } catch (error) {
      console.warn("Could not restore the KuboFun airdrop recovery state:", error);
      setMessage("Saved airdrop recovery data could not be read in this browser.");
    }
    setRestoredWallet(sender);
  }, [account?.address, tokenLoading]);

  function persistCurrentOperation(overrides: Partial<PersistedAirdropOperation> = {}): boolean {
    if (!account?.address || !preview || !selectedToken) return false;
    return persistOperation({
      version: 1,
      sender: account.address.toLowerCase(),
      tokenAddress: selectedToken.address,
      token: selectedToken,
      recipients: preview.map((recipient) => ({
        ...recipient,
        rawAmount: recipient.rawAmount.toString(),
      })),
      statuses,
      recipientInput,
      fileName,
      gasReserve,
      transactionHash,
      pendingHash,
      pendingAddresses,
      pendingFeeIncluded,
      serviceFeePaid,
      ...overrides,
    });
  }

  useEffect(() => {
    const sender = account?.address?.toLowerCase();
    if (!sender || restoredWallet !== sender) return;

    const key = airdropOperationStorageKey(sender);
    if (!preview) {
      try { window.localStorage.removeItem(key); } catch (error) {
        console.warn("Could not clear the completed KuboFun airdrop recovery record:", error);
      }
      return;
    }
    if (!selectedToken) return;

    persistOperation({
      version: 1,
      sender,
      tokenAddress: selectedToken.address,
      token: selectedToken,
      recipients: preview.map((recipient) => ({
        ...recipient,
        rawAmount: recipient.rawAmount.toString(),
      })),
      statuses,
      recipientInput,
      fileName,
      gasReserve,
      transactionHash,
      pendingHash,
      pendingAddresses,
      pendingFeeIncluded,
      serviceFeePaid,
    });
  }, [
    account?.address,
    restoredWallet,
    preview,
    selectedToken,
    statuses,
    recipientInput,
    fileName,
    gasReserve,
    transactionHash,
    pendingHash,
    pendingAddresses,
    pendingFeeIncluded,
    serviceFeePaid,
  ]);

  function clearPreview(nextMessage = "") {
    setPreview(null);
    setPreviewSender("");
    setStatuses({});
    setTokenBalance(null);
    setStrkBalance(null);
    setTransactionHash("");
    setPendingHash("");
    setPendingAddresses([]);
    setPendingFeeIncluded(false);
    setServiceFeePaid(false);
    setMessage(nextMessage);
  }

  function updateRecipientInput(value: string) {
    setRecipientInput(value);
    setFileName("");
    clearPreview();
  }

  async function importCsv(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const contents = await file.text();
      setRecipientInput(contents);
      setFileName(file.name);
      clearPreview(`Imported ${file.name}. Create a preview to validate the recipients.`);
    } catch {
      setMessage("Could not read that CSV file. Try another file.");
    } finally {
      event.target.value = "";
    }
  }

  async function createPreview() {
    setBusy(true);
    clearPreview();
    try {
      if (!account?.address) throw new Error("Connect your Starknet wallet first.");
      if (!selectedToken) throw new Error("Choose a token to distribute.");
      const recipients = parseAirdropRecipients(recipientInput, selectedToken.decimals, account.address);
      const total = recipients.reduce((sum, recipient) => sum + recipient.rawAmount, 0n);
      const [available, availableStrk] = await Promise.all([
        readChildTokenBalance(account.address, selectedToken.address),
        selectedToken.address.toLowerCase() === STRK_TOKEN_ADDRESS.toLowerCase()
          ? Promise.resolve(null)
          : readChildTokenBalance(account.address, STRK_TOKEN_ADDRESS),
      ]);
      if (total > available) {
        throw new Error(`Insufficient ${selectedToken.symbol} balance. Required: ${formatTokenAmount(total, selectedToken.decimals)}; available: ${formatTokenAmount(available, selectedToken.decimals)}.`);
      }
      const reserve = parseTokenAmount(gasReserve, 18);
      const currentStrk = availableStrk ?? available;
      const fee = calculateAirdropServiceFee(recipients.length);
      if (selectedToken.address.toLowerCase() === STRK_TOKEN_ADDRESS.toLowerCase()) {
        if (available - total < reserve + fee) throw new Error(`Your STRK balance must cover the airdrop, ${formatTokenAmount(fee, 18)} STRK service fee, and gas reserve.`);
      } else if (currentStrk < reserve + fee) {
        throw new Error(`Your STRK balance must cover the ${formatTokenAmount(fee, 18)} STRK service fee and gas reserve.`);
      }
      setPreview(recipients);
      setPreviewSender(account.address);
      setStatuses(Object.fromEntries(recipients.map((recipient) => [recipient.address.toLowerCase(), "pending" as const])));
      setTokenBalance(available);
      setStrkBalance(currentStrk);
      setMessage(`Preview ready: ${recipients.length} recipients across ${Math.ceil(recipients.length / MAX_BATCH_RECIPIENTS)} transaction batch(es). Service fee: ${formatTokenAmount(fee, 18)} STRK. No tokens have been sent.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not prepare the airdrop preview.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmPendingTransaction() {
    if (!pendingHash || !pendingAddresses.length) return;
    setBusy(true);
    setMessage("Checking the submitted transaction on Starknet…");
    try {
      await waitForSuccessfulTransaction(provider, pendingHash);
      const confirmedStatuses = { ...statuses };
      for (const address of pendingAddresses) confirmedStatuses[address.toLowerCase()] = "confirmed";
      const nextServiceFeePaid = serviceFeePaid || pendingFeeIncluded;
      persistCurrentOperation({
        statuses: confirmedStatuses,
        transactionHash: pendingHash,
        pendingHash: "",
        pendingAddresses: [],
        pendingFeeIncluded: false,
        serviceFeePaid: nextServiceFeePaid,
      });
      setStatuses(confirmedStatuses);
      setMessage("Transaction confirmed. The recipients in this batch have received their tokens.");
      setPendingHash("");
      setPendingAddresses([]);
      setServiceFeePaid(nextServiceFeePaid);
      setPendingFeeIncluded(false);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Transaction confirmation is not available yet.";
      if (/reverted on starknet/i.test(reason)) {
        const failedStatuses = { ...statuses };
        for (const address of pendingAddresses) failedStatuses[address.toLowerCase()] = "failed";
        persistCurrentOperation({
          statuses: failedStatuses,
          pendingHash: "",
          pendingAddresses: [],
          pendingFeeIncluded: false,
        });
        setStatuses(failedStatuses);
        setPendingHash("");
        setPendingAddresses([]);
        setPendingFeeIncluded(false);
        setMessage(reason);
      } else {
        setMessage(`The transaction was submitted but confirmation is still unavailable. Do not resend this batch yet. ${reason}`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function executeNextBatch() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (!wallet || !account?.address) throw new Error("Connect your Starknet wallet before sending.");
      if (!preview || !selectedToken) throw new Error("Create and review the airdrop preview first.");
      if (previewSender.toLowerCase() !== account.address.toLowerCase()) {
        throw new Error("The connected wallet changed after this preview. Recreate the preview with the wallet you intend to send from.");
      }
      if (pendingHash) throw new Error("The previous transaction is still awaiting confirmation. Check it before sending another batch.");

      const firstUnfinished = preview.findIndex((recipient) => {
        const status = statuses[recipient.address.toLowerCase()];
        return status !== "confirmed";
      });
      if (firstUnfinished < 0) throw new Error("All recipients have already been confirmed.");
      const batch = preview.slice(firstUnfinished, firstUnfinished + MAX_BATCH_RECIPIENTS);
      if (batch.some((recipient) => statuses[recipient.address.toLowerCase()] === "submitted")) {
        throw new Error("A submitted transaction still needs confirmation. Check its status before continuing.");
      }
      const batchTotal = batch.reduce((sum, recipient) => sum + recipient.rawAmount, 0n);
      const currentBalance = await readChildTokenBalance(account.address, selectedToken.address);
      if (batchTotal > currentBalance) {
        throw new Error(`The available ${selectedToken.symbol} balance changed. Refresh the preview before continuing.`);
      }
      const reserve = parseTokenAmount(gasReserve, 18);
      const includeServiceFee = firstUnfinished === 0 && !serviceFeePaid;
      const feeDue = includeServiceFee ? calculateAirdropServiceFee(preview.length) : 0n;
      const currentStrk = selectedToken.address.toLowerCase() === STRK_TOKEN_ADDRESS.toLowerCase()
        ? currentBalance
        : await readChildTokenBalance(account.address, STRK_TOKEN_ADDRESS);
      if (selectedToken.address.toLowerCase() === STRK_TOKEN_ADDRESS.toLowerCase()) {
        if (currentBalance - batchTotal < reserve + feeDue) throw new Error(`The current STRK balance must cover this batch, ${formatTokenAmount(feeDue, 18)} STRK service fee, and gas reserve.`);
      } else if (currentStrk < reserve + feeDue) {
        throw new Error(`The current STRK balance must cover the ${formatTokenAmount(feeDue, 18)} STRK service fee and gas reserve.`);
      }

      const calls = batch.map((recipient) =>
        buildErc20TransferCall(selectedToken.address, recipient.address, recipient.rawAmount),
      );
      if (includeServiceFee) calls.push(buildErc20TransferCall(STRK_TOKEN_ADDRESS, AIRDROP_FEE_TREASURY, feeDue));
      const hash = await submitWalletTransaction(wallet as WalletWithStarknetFeatures, calls);
      const addresses = batch.map((recipient) => recipient.address);
      const submittedStatuses = { ...statuses };
      for (const address of addresses) submittedStatuses[address.toLowerCase()] = "submitted";
      const savedBeforeWaiting = persistOperation({
        version: 1,
        sender: account.address.toLowerCase(),
        tokenAddress: selectedToken.address,
        token: selectedToken,
        recipients: preview.map((recipient) => ({ ...recipient, rawAmount: recipient.rawAmount.toString() })),
        statuses: submittedStatuses,
        recipientInput,
        fileName,
        gasReserve,
        transactionHash: hash,
        pendingHash: hash,
        pendingAddresses: addresses,
        pendingFeeIncluded: includeServiceFee,
        serviceFeePaid,
      });
      setTransactionHash(hash);
      setPendingHash(hash);
      setPendingAddresses(addresses);
      setPendingFeeIncluded(includeServiceFee);
      setStatuses(submittedStatuses);
      setMessage(savedBeforeWaiting ? "Transaction submitted. Waiting for Starknet confirmation…" : "Transaction submitted, but browser recovery storage is unavailable. Keep this tab open until confirmation is recorded.");

      try {
        await waitForSuccessfulTransaction(provider, hash);
        const confirmedStatuses = { ...submittedStatuses };
        for (const address of addresses) confirmedStatuses[address.toLowerCase()] = "confirmed";
        const nextServiceFeePaid = serviceFeePaid || includeServiceFee;
        persistCurrentOperation({
          statuses: confirmedStatuses,
          transactionHash: hash,
          pendingHash: "",
          pendingAddresses: [],
          pendingFeeIncluded: false,
          serviceFeePaid: nextServiceFeePaid,
        });
        setStatuses(confirmedStatuses);
        setPendingHash("");
        setPendingAddresses([]);
        setServiceFeePaid(nextServiceFeePaid);
        setPendingFeeIncluded(false);
        setMessage(`Batch confirmed: ${addresses.length} recipient transfer(s) completed${includeServiceFee ? `; ${formatTokenAmount(feeDue, 18)} STRK service fee paid` : ""}.`);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Transaction confirmation is not available yet.";
        if (/reverted on starknet/i.test(reason)) {
          const failedStatuses = { ...submittedStatuses };
          for (const address of addresses) failedStatuses[address.toLowerCase()] = "failed";
          persistCurrentOperation({
            statuses: failedStatuses,
            transactionHash: hash,
            pendingHash: "",
            pendingAddresses: [],
            pendingFeeIncluded: false,
          });
          setStatuses(failedStatuses);
          setPendingHash("");
          setPendingAddresses([]);
          setPendingFeeIncluded(false);
          setMessage(reason);
        } else {
          setMessage(`Transaction submitted, but confirmation is still unavailable. Do not resend this batch yet. ${reason}`);
        }
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not submit the next airdrop batch.");
    } finally {
      setBusy(false);
    }
  }

  const nextBatchNumber = preview
    ? Math.min(batchCount, Math.floor(confirmedCount / MAX_BATCH_RECIPIENTS) + 1)
    : 0;
  const unfinishedCount = (preview?.length ?? 0) - confirmedCount;

  return (
    <div className="kubofun-airdrop-page mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-7">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#C7A45A]">KuboFun tools</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">Airdrop / Multi-send</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
          Send ERC-20 tokens from your connected Starknet wallet to multiple recipients. Import a CSV, review every transfer, then sign each batch in your wallet.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
        <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-bold text-white">1. Configure distribution</h2>
            <span className="rounded-full border border-[#C7A45A]/25 bg-[#C7A45A]/[0.07] px-3 py-1 text-[10px] font-semibold text-[#E5C77E]">Starknet Mainnet</span>
          </div>

          <div className="mt-5">
            <TokenSelect
              tokens={tokens}
              value={tokenAddress}
              onChange={(value) => { setTokenAddress(value); clearPreview(); }}
              label="Token to send"
              disabled={tokenLoading || busy || Boolean(pendingHash)}
              placeholder={tokenLoading ? "Loading tokens…" : "Choose a token"}
            />
            {tokenError && <p className="mt-2 text-xs text-red-300">{tokenError}</p>}
            {selectedToken && <p className="mt-2 break-all font-mono text-[10px] text-slate-500">{selectedToken.address} · {selectedToken.decimals} decimals</p>}
          </div>

          <div className="mt-4">
            <label className="mb-2 block text-xs font-semibold text-slate-400" htmlFor="airdrop-gas-reserve">Minimum STRK gas reserve</label>
            <input
              id="airdrop-gas-reserve"
              value={gasReserve}
              onChange={(event) => { setGasReserve(event.target.value); clearPreview(); }}
              disabled={busy || Boolean(pendingHash)}
              inputMode="decimal"
              className="w-full rounded-xl border border-white/10 bg-[#0B1525] px-3 py-3 text-sm text-white outline-none focus:border-[#C7A45A]/60"
            />
            <p className="mt-1 text-[11px] text-slate-500">Kept aside in STRK for network fees. This is your chosen reserve, not a fee estimate.</p>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <label className="text-xs font-semibold text-slate-400" htmlFor="airdrop-csv">2. Add recipients (CSV)</label>
            <label className="cursor-pointer rounded-lg border border-[#C7A45A]/30 px-3 py-2 text-xs font-semibold text-[#E5C77E] transition hover:bg-[#C7A45A]/10">
              Import CSV
              <input id="airdrop-csv" type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => void importCsv(event)} disabled={busy || Boolean(pendingHash)} />
            </label>
          </div>
          {fileName && <p className="mt-2 text-[11px] text-[#D6B66C]">Imported: {fileName}</p>}
          <textarea
            value={recipientInput}
            onChange={(event) => updateRecipientInput(event.target.value)}
            disabled={busy || Boolean(pendingHash)}
            rows={11}
            spellCheck={false}
            placeholder={"address,amount\n0x123...,25\n0x456...,10"}
            className="mt-3 w-full resize-y rounded-xl border border-white/10 bg-[#0B1525] p-3 font-mono text-xs leading-6 text-white outline-none placeholder:text-slate-600 focus:border-[#C7A45A]/60"
          />
          <p className="mt-2 text-[11px] leading-5 text-slate-500">One recipient per line: <span className="font-mono text-slate-300">address,amount</span>. A header row is optional. Duplicate addresses and transfers to your connected wallet are rejected.</p>

          <button
            type="button"
            onClick={() => void createPreview()}
            disabled={busy || tokenLoading || !selectedToken || !account?.address || Boolean(pendingHash)}
            className="mt-5 w-full rounded-xl bg-[#C7A45A] px-4 py-3.5 text-sm font-extrabold text-[#101A2A] transition hover:bg-[#D6B66C] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Please wait…" : "Validate & create preview"}
          </button>
          {!account?.address && <p className="mt-3 text-center text-xs text-amber-200">Connect a Starknet wallet to prepare an airdrop.</p>}
        </section>

        <section className="rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
          <h2 className="text-base font-bold text-white">Distribution summary</h2>
          {preview ? (
            <>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-white/[0.07] bg-[#0B1525] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Recipients</p>
                  <p className="mt-1 text-2xl font-extrabold text-white tabular-nums">{preview.length}</p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#0B1525] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Total amount</p>
                  <p className="mt-1 break-all text-lg font-extrabold text-[#E5C77E]">{formatTokenAmount(totalAmount, selectedToken?.decimals ?? 18)} {selectedToken?.symbol}</p>
                </div>
                <div className="rounded-xl border border-[#C7A45A]/20 bg-[#C7A45A]/[0.05] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">KuboFun service fee</p>
                  <p className="mt-1 text-lg font-extrabold text-[#E5C77E]">{formatTokenAmount(serviceFee, 18)} STRK</p>
                  <p className="text-[10px] text-slate-500">10 STRK + 0.2 STRK per recipient · once per airdrop</p>
                  <p className="mt-1 text-[10px] text-slate-500">{serviceFeePaid ? "Paid" : "Included with the first batch"}</p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#0B1525] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Transactions</p>
                  <p className="mt-1 text-2xl font-extrabold text-white tabular-nums">{batchCount}</p>
                  <p className="text-[10px] text-slate-500">Up to {MAX_BATCH_RECIPIENTS} transfers each</p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-[#0B1525] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">Progress</p>
                  <p className="mt-1 text-2xl font-extrabold text-white tabular-nums">{confirmedCount}/{preview.length}</p>
                  <p className="text-[10px] text-slate-500">{unfinishedCount} remaining</p>
                </div>
              </div>
              <div className="mt-4 space-y-2 text-xs text-slate-400">
                <p>Available {selectedToken?.symbol}: <span className="font-semibold text-white">{tokenBalance === null ? "—" : formatTokenAmount(tokenBalance, selectedToken?.decimals ?? 18)}</span></p>
                {strkBalance !== null && <p>Available STRK: <span className="font-semibold text-white">{formatTokenAmount(strkBalance, 18)} STRK</span></p>}
                <p>Service fee: <span className="font-semibold text-[#E5C77E]">{formatTokenAmount(serviceFee, 18)} STRK</span> {serviceFeePaid ? "(paid for this airdrop)" : "(due for this airdrop)"}</p>
                <p className="break-all text-[10px]">Fee recipient: <span className="font-mono text-slate-500">{shortenAddress(AIRDROP_FEE_TREASURY)}</span></p>
                {account?.address && <p className="break-all">Sender: <span className="font-mono text-slate-300">{shortenAddress(account.address)}</span></p>}
              </div>
              <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-[#C7A45A] transition-all" style={{ width: `${preview.length ? (confirmedCount / preview.length) * 100 : 0}%` }} />
              </div>
              {isComplete ? (
                <p className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-xs text-emerald-200">All recipient transfers in this airdrop are confirmed.</p>
              ) : pendingHash ? (
                <button type="button" onClick={() => void confirmPendingTransaction()} disabled={busy} className="mt-5 w-full rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-4 py-3 text-sm font-bold text-amber-200 disabled:opacity-50">
                  {busy ? "Checking…" : "Check transaction confirmation"}
                </button>
              ) : (
                <button type="button" onClick={() => void executeNextBatch()} disabled={busy || !wallet || unfinishedCount === 0} className="mt-5 w-full rounded-xl bg-[#C7A45A] px-4 py-3 text-sm font-extrabold text-[#101A2A] hover:bg-[#D6B66C] disabled:opacity-50">
                  {busy ? "Processing…" : `Send batch ${nextBatchNumber} of ${batchCount}`}
                </button>
              )}
              {transactionHash && <a href={`https://voyager.online/tx/${transactionHash}`} target="_blank" rel="noreferrer" className="mt-3 block break-all text-center text-[11px] font-semibold text-[#E5C77E] hover:underline">View latest transaction on Voyager ↗</a>}
            </>
          ) : (
            <div className="mt-5 rounded-xl border border-dashed border-white/10 bg-[#0B1525]/60 p-6 text-center">
              <p className="text-sm font-semibold text-slate-300">No preview yet</p>
              <p className="mt-2 text-xs leading-5 text-slate-500">Choose a token and add recipient addresses with amounts. Your balance and every row will be checked before any transaction is requested.</p>
            </div>
          )}
          {message && <p role="status" className="mt-4 rounded-xl border border-white/10 bg-[#0B1525] p-3 text-xs leading-5 text-slate-300">{message}</p>}
        </section>
      </div>

      {preview && (
        <section className="mt-5 overflow-hidden rounded-2xl border border-white/[0.09] bg-[#111D30]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] p-5">
            <div>
              <h2 className="font-bold text-white">3. Review recipients</h2>
              <p className="mt-1 text-xs text-slate-500">Each batch requires a separate wallet signature. A batch is marked confirmed only after Starknet confirms it.</p>
            </div>
            <span className="text-xs font-semibold text-[#D6B66C]">{confirmedCount} / {preview.length} confirmed</span>
          </div>
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="sticky top-0 bg-[#0B1525] text-[10px] uppercase tracking-wider text-slate-500">
                <tr><th className="px-4 py-3">#</th><th className="px-4 py-3">Recipient</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody>
                {preview.map((recipient, index) => {
                  const status = statuses[recipient.address.toLowerCase()] ?? "pending";
                  return (
                    <tr key={recipient.address} className="border-t border-white/[0.06]">
                      <td className="px-4 py-3 text-slate-500">{index + 1}</td>
                      <td className="px-4 py-3 font-mono text-slate-300">{shortenAddress(recipient.address)}</td>
                      <td className="px-4 py-3 font-semibold text-white">{recipient.amount} {selectedToken?.symbol}</td>
                      <td className="px-4 py-3">
                        <span className={status === "confirmed" ? "text-emerald-300" : status === "failed" ? "text-red-300" : status === "submitted" ? "text-amber-200" : "text-slate-500"}>{statusLabel(status)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
