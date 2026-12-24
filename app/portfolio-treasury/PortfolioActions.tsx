"use client";

import PortfolioActivity from "./PortfolioActivity";

import { useEffect, useMemo, useState } from "react";
import type { Call } from "@starknet-io/types-js";
import type { WalletWithStarknetFeatures } from
  "@starknet-io/get-starknet-wallet-standard/features";
import { RpcProvider } from "starknet";
import { useWallet } from "../components/WalletProvider";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import {
  createWalletCall,
  depositCall,
  recoverCall,
  managerCall,
  getPortfolioManagerAddress,
} from "@/lib/portfolio-treasury/client";
import {
  readChildTokenBalance,
  type ChildWallet,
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
  logo_url?: string | null;
  logoUrl?: string | null;
};

type Props = {
  section: string;
  tokens: Token[];
  wallets: ChildWallet[];
  preferredWalletId?: string;
  onConfirmed: () => void;
};

type Quote = {
  quote_timestamp?: number;
  total_calculated: string;
  splits: Array<{
    amount_specified: string;
    amount_calculated: string;
    route: Array<{
      pool_key: {
        token0: string;
        token1: string;
        fee: string;
        tick_spacing: number | string;
        extension: string;
      };
      sqrt_ratio_limit: string;
      skip_ahead: number | string;
    }>;
  }>;
};

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;
const MAX_U128 = (1n << 128n) - 1n;
const MAX_U256 = 1n << 256n;

function normalizeAddress(value: string): string {
  if (!/^0x[0-9a-f]{1,64}$/i.test(value)) {
    throw new Error("Ekubo returned an invalid address.");
  }
  return "0x" + BigInt(value).toString(16);
}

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

function splitU256(value: bigint): [string, string] {
  if (value < 0n || value >= MAX_U256) {
    throw new Error("Amount is outside the supported u256 range.");
  }
  return [
    (value & MAX_U128).toString(),
    (value >> 128n).toString(),
  ];
}

function encodeRoutes(
  quote: Quote,
  tokenIn: string,
  tokenOut: string,
  expectedInput: bigint,
): string[] {
  if (!Array.isArray(quote.splits) || quote.splits.length === 0) {
    throw new Error("Ekubo returned no executable route.");
  }

  const inputAddress = normalizeAddress(tokenIn);
  const outputAddress = normalizeAddress(tokenOut);
  const calldata = [String(quote.splits.length)];
  let inputTotal = 0n;
  let outputTotal = 0n;

  for (const split of quote.splits) {
    const specified = BigInt(split.amount_specified);
    const calculated = BigInt(split.amount_calculated);

    if (
      specified <= 0n || specified > MAX_U128 ||
      calculated <= 0n ||
      !Array.isArray(split.route) || split.route.length === 0
    ) {
      throw new Error("Ekubo returned an invalid route split.");
    }

    inputTotal += specified;
    outputTotal += calculated;
    calldata.push(String(split.route.length));

    let current = inputAddress;

    for (const node of split.route) {
      const key = node.pool_key;
      const token0 = normalizeAddress(key.token0);
      const token1 = normalizeAddress(key.token1);

      if (BigInt(token0) >= BigInt(token1)) {
        throw new Error("Ekubo pool token ordering is invalid.");
      }

      const next = current === token0
        ? token1
        : current === token1
          ? token0
          : "";

      if (!next) {
        throw new Error("The quoted route does not connect to the input token.");
      }

      const fee = BigInt(key.fee);
      const spacing = BigInt(key.tick_spacing);
      const skip = BigInt(node.skip_ahead);
      const sqrt = BigInt(node.sqrt_ratio_limit);

      if (
        fee < 0n || fee > MAX_U128 ||
        spacing <= 0n || spacing > MAX_U128 ||
        skip < 0n || skip > MAX_U128 ||
        sqrt < 0n || sqrt >= MAX_U256
      ) {
        throw new Error("Ekubo returned invalid pool parameters.");
      }

      const [sqrtLow, sqrtHigh] = splitU256(sqrt);
      calldata.push(
        token0,
        token1,
        fee.toString(),
        spacing.toString(),
        normalizeAddress(key.extension),
        sqrtLow,
        sqrtHigh,
        skip.toString(),
      );
      current = next;
    }

    if (current !== outputAddress) {
      throw new Error("The quoted route does not reach the selected output token.");
    }

    // Swap.token_amount = { token, amount: { mag, sign } }
    calldata.push(inputAddress, specified.toString(), "0");
  }

  if (inputTotal !== expectedInput) {
    throw new Error("The quote input does not match the amount after the service fee.");
  }
  if (outputTotal !== BigInt(quote.total_calculated)) {
    throw new Error("Ekubo's route output totals do not match its quote.");
  }

  return calldata;
}

function formatExactAmount(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function formatAmount(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString()
    .padStart(decimals, "0")
    .slice(0, 6)
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}


function TokenPicker({ label, tokens, value, onChange, excludeAddress = "" }: {
  label: string; tokens: Token[]; value: string; onChange: (value: string) => void; excludeAddress?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = tokens.find((token) => token.address.toLowerCase() === value.toLowerCase());
  const choices = tokens.filter((token) => token.address.toLowerCase() !== excludeAddress.toLowerCase());
  return (
    <div className="relative text-xs font-semibold text-slate-400">
      {label}
      <button type="button" className={fieldClass} onClick={() => setOpen((current) => !current)} aria-expanded={open}>
        <span className="flex min-w-0 items-center gap-3 text-left">
          <span className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#17263A] text-[10px] font-bold text-[#E5C77E]">
            {selected?.symbol.slice(0, 3) || "?"}
            {(selected?.logo_url || selected?.logoUrl) && <img src={selected.logo_url || selected.logoUrl || ""} alt="" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
          </span>
          <span className="min-w-0 flex-1"><span className="block truncate text-sm text-white">{selected ? selected.symbol + " · " + selected.name : "Choose token"}</span><span className="block truncate font-mono text-[10px] text-slate-500">{selected?.address || "Select a token"}</span></span>
          <span className="text-slate-500">▾</span>
        </span>
      </button>
      {open && <div className="absolute z-40 mt-2 max-h-72 w-full overflow-y-auto rounded-xl border border-white/10 bg-[#101A2A] p-1 shadow-2xl">
        {choices.map((token) => <button type="button" key={token.address} onClick={() => { onChange(token.address); setOpen(false); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/[0.07]">
          <span className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#17263A] text-[10px] font-bold text-[#E5C77E]">{token.symbol.slice(0, 3)}{(token.logo_url || token.logoUrl) && <img src={token.logo_url || token.logoUrl || ""} alt="" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}</span>
          <span className="min-w-0"><span className="block truncate text-sm font-semibold text-white">{token.symbol} · {token.name}</span><span className="block truncate font-mono text-[10px] text-slate-500">{token.address}</span></span>
        </button>)}
      </div>}
    </div>
  );
}

export default function PortfolioActions({ section, tokens, wallets, preferredWalletId, onConfirmed }: Props) {
  const { wallet, account } = useWallet();
  const isAdmin = account?.address?.toLowerCase() === "0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066";
  const maxBatchWallets = isAdmin ? 10 : Math.min(10, Math.max(0, 100 - wallets.length));
  const [walletId, setWalletId] = useState("");
  const [tokenAddress, setTokenAddress] = useState("");
  const [outputAddress, setOutputAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [walletQuantity, setWalletQuantity] = useState("1");
  const [tradeWalletIds, setTradeWalletIds] = useState<string[]>([]);
  const [actionWalletIds, setActionWalletIds] = useState<string[]>([]);
  const [actionAmounts, setActionAmounts] = useState<Record<string, string>>({});
  const [tradeAmounts, setTradeAmounts] = useState<Record<string, string>>({});
  const [preparedBatch, setPreparedBatch] = useState<{
    calls: Call[];
    rows: Array<{ walletId: string; input: string; expectedOutput: string; minimumOutput: string }>;
    totalInput: string;
    inputSymbol: string;
    outputSymbol: string;
    expiresAt: number;
  } | null>(null);

  useEffect(() => {
    const kubo = tokens.find((item) => item.symbol.toUpperCase() === "KUBO");
    const strk = tokens.find((item) => item.symbol.toUpperCase() === "STRK");
    if (kubo && !tokenAddress) setTokenAddress(kubo.address);
    if (strk && !outputAddress) setOutputAddress(strk.address);
  }, [tokens, tokenAddress, outputAddress]);

  useEffect(() => {
    if (preferredWalletId && wallets.some((item) => String(item.id) === preferredWalletId)) {
      setWalletId(preferredWalletId);
      setTradeWalletIds((current) => current.length ? current : [preferredWalletId]);
      setPreparedBatch(null);
    }
  }, [preferredWalletId, wallets]);

  const selectedWallet = useMemo(
    () => wallets.find((item) => String(item.id) === walletId) ?? null,
    [wallets, walletId],
  );

  const selectedToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === tokenAddress.toLowerCase()) ?? null,
    [tokens, tokenAddress],
  );

  const outputToken = useMemo(
    () => tokens.find((item) => item.address.toLowerCase() === outputAddress.toLowerCase()) ?? null,
    [tokens, outputAddress],
  );

  function tokenOptionLabel(token: Token) {
    const duplicate = tokens.filter((item) =>
      item.symbol.toLowerCase() === token.symbol.toLowerCase() &&
      item.name.toLowerCase() === token.name.toLowerCase()
    ).length > 1;
    const short = token.address.length > 16
      ? `${token.address.slice(0, 8)}…${token.address.slice(-6)}`
      : token.address;
    return duplicate
      ? `${token.symbol} — ${token.name} (${short})`
      : `${token.symbol} — ${token.name}`;
  }

  async function submit(calls: Call[]) {
    if (!wallet || !account?.address) {
      throw new Error("Connect your Starknet wallet first.");
    }
    const hash = await submitWalletTransaction(
      wallet as WalletWithStarknetFeatures,
      calls,
    );
    setTransactionHash(hash);
    setMessage("Transaction submitted. Waiting for Mainnet confirmation.");

    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    await waitForSuccessfulTransaction(provider, hash);
    onConfirmed();
    setMessage("Transaction confirmed on Starknet Mainnet.");
    return hash;
  }

  async function createWallet() {
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    try {
      const quantity = Number(walletQuantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxBatchWallets) {
        throw new Error(`Choose between 1 and ${maxBatchWallets} wallets for this batch.`);
      }
      const calls = Array.from({ length: quantity }, () => createWalletCall());
      await submit(calls);
      setMessage(`${quantity} child wallet${quantity === 1 ? "" : "s"} created successfully in one transaction. Your wallet list has been refreshed.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Wallet creation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function deposit() {
    setBusy(true); setMessage(""); setTransactionHash("");
    try {
      if (!selectedToken) throw new Error("Choose a token.");
      const selectedWallets = actionWalletIds.map((id) => wallets.find((item) => String(item.id) === id)).filter((item): item is ChildWallet => Boolean(item));
      if (!selectedWallets.length || selectedWallets.length > 10) throw new Error("Select between 1 and 10 child wallets.");
      const decimals = Math.max(0, Math.min(selectedToken.decimals ?? 18, 36));
      const rows = selectedWallets.map((child) => {
        const raw = parseAmount(actionAmounts[String(child.id)] ?? "", decimals);
        if (raw <= 0n || raw > MAX_U128) throw new Error(`Wallet ${child.id}: deposit amount must fit within u128.`);
        return { child, raw };
      });
      const total = rows.reduce((sum, row) => sum + row.raw, 0n);
      const balance = await readChildTokenBalance(account!.address, selectedToken.address);
      if (total > balance) throw new Error(`Main wallet has insufficient ${selectedToken.symbol} for this batch.`);
      const manager = getPortfolioManagerAddress();
      if (!manager) throw new Error("Portfolio Manager address is not configured.");
      const [low, high] = splitU256(total);
      const calls: Call[] = [{ contract_address: selectedToken.address, entry_point: "approve", calldata: [manager, low, high] }, ...rows.map(({ child, raw }) => depositCall(child.id, selectedToken.address, raw))];
      await submit(calls);
      setMessage(`Batch deposit confirmed: ${rows.length} wallets funded with ${formatExactAmount(total, decimals)} ${selectedToken.symbol} in one approval.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Batch deposit failed."); }
    finally { setBusy(false); }
  }

  async function withdraw() {
    setBusy(true); setMessage(""); setTransactionHash("");
    try {
      if (!selectedToken) throw new Error("Choose a token.");
      const selectedWallets = actionWalletIds.map((id) => wallets.find((item) => String(item.id) === id)).filter((item): item is ChildWallet => Boolean(item));
      if (!selectedWallets.length || selectedWallets.length > 10) throw new Error("Select between 1 and 10 child wallets.");
      const decimals = Math.max(0, Math.min(selectedToken.decimals ?? 18, 36));
      const rows = await Promise.all(selectedWallets.map(async (child) => {
        const raw = parseAmount(actionAmounts[String(child.id)] ?? "", decimals);
        if (raw <= 0n || raw > MAX_U128) throw new Error(`Wallet ${child.id}: withdrawal amount must fit within u128.`);
        const balance = await readChildTokenBalance(child.address, selectedToken.address);
        if (raw > balance) throw new Error(`Wallet ${child.id}: insufficient ${selectedToken.symbol} balance.`);
        return { child, raw };
      }));
      const total = rows.reduce((sum, row) => sum + row.raw, 0n);
      await submit(rows.map(({ child, raw }) => recoverCall(child.id, selectedToken.address, raw)));
      setMessage(`Batch withdrawal confirmed: ${rows.length} wallets returned ${formatExactAmount(total, decimals)} ${selectedToken.symbol} to your main wallet.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Batch withdrawal failed."); }
    finally { setBusy(false); }
  }

  async function trade() {
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    try {
      if (!selectedToken || !outputToken) {
        throw new Error("Choose an input token and output token.");
      }
      if (selectedToken.address.toLowerCase() === outputToken.address.toLowerCase()) {
        throw new Error("Choose two different tokens.");
      }
      const selectedWallets = tradeWalletIds
        .map((id) => wallets.find((item) => String(item.id) === id))
        .filter((item): item is ChildWallet => Boolean(item));
      if (selectedWallets.length < 1 || selectedWallets.length > 10) {
        throw new Error("Select between 1 and 10 child wallets.");
      }

      if (!/^\\d{1,2}(\\.\\d{1,2})?$/.test(slippage)) {
        throw new Error("Enter slippage between 0.01% and 49%.");
      }
      const [whole, fraction = ""] = slippage.split(".");
      const slippageBps = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
      if (slippageBps < 1n || slippageBps > 4900n) {
        throw new Error("Slippage must be between 0.01% and 49%.");
      }

      const decimals = Math.max(0, Math.min(selectedToken.decimals ?? 18, 36));
      const prepared = await Promise.all(selectedWallets.map(async (child) => {
        const amountText = (tradeAmounts[String(child.id)] ?? "").trim();
        if (!amountText) throw new Error(`Enter a buy amount for Wallet ${child.id}.`);
        const grossInput = parseAmount(amountText, decimals);
        if (grossInput <= 0n || grossInput > MAX_U128) {
          throw new Error(`Wallet ${child.id}: buy amount must fit within u128.`);
        }
        const fee = grossInput * 50n / 10000n;
        if (fee <= 0n || fee >= grossInput) {
          throw new Error(`Wallet ${child.id}: amount is too small to cover the 0.5% service fee.`);
        }
        const balance = await readChildTokenBalance(child.address, selectedToken.address);
        if (grossInput > balance) {
          throw new Error(`Wallet ${child.id}: insufficient ${selectedToken.symbol} balance.`);
        }
        return { child, grossInput, netInput: grossInput - fee };
      }));

      const quoted = await Promise.all(prepared.map(async ({ child, grossInput, netInput }) => {
        const params = new URLSearchParams({
          tokenIn: selectedToken.address,
          tokenOut: outputToken.address,
          amount: netInput.toString(),
        });
        const response = await fetch(`/api/ekubo/quote?${params.toString()}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok || !data?.success || !data?.quote) {
          throw new Error(data?.error || `Ekubo could not quote Wallet ${child.id}.`);
        }
        const quote = data.quote as Quote;
        const nowSeconds = Math.floor(Date.now() / 1000);
        if (
          !Number.isSafeInteger(quote.quote_timestamp) ||
          !quote.quote_timestamp ||
          quote.quote_timestamp < nowSeconds - 30 ||
          quote.quote_timestamp > nowSeconds + 5
        ) {
          throw new Error(`Wallet ${child.id}: quote is stale or has no valid timestamp. Try again.`);
        }
        const output = BigInt(quote.total_calculated);
        const minimumOutput = output * (10000n - slippageBps) / 10000n;
        if (minimumOutput <= 0n || minimumOutput > MAX_U128) {
          throw new Error(`Wallet ${child.id}: minimum output is outside the supported range.`);
        }
        const routes = encodeRoutes(quote, selectedToken.address, outputToken.address, netInput);
        const call = managerCall("execute_trade", [
          String(child.id),
          selectedToken.address,
          outputToken.address,
          grossInput.toString(),
          minimumOutput.toString(),
          String(quote.quote_timestamp + 30),
          ...routes,
        ]);
        return { call, expectedOutput: output, minimumOutput, quoteTimestamp: quote.quote_timestamp };
      }));

      const totalInput = prepared.reduce((sum, item) => sum + item.grossInput, 0n);
      setPreparedBatch({
        calls: quoted.map((item) => item.call),
        rows: prepared.map((item, index) => ({
          walletId: String(item.child.id),
          input: formatExactAmount(item.grossInput, decimals),
          expectedOutput: formatExactAmount(quoted[index].expectedOutput, Math.max(0, Math.min(outputToken.decimals ?? 18, 36))),
          minimumOutput: formatExactAmount(quoted[index].minimumOutput, Math.max(0, Math.min(outputToken.decimals ?? 18, 36))),
        })),
        totalInput: formatExactAmount(totalInput, decimals),
        inputSymbol: selectedToken.symbol,
        outputSymbol: outputToken.symbol,
        expiresAt: Math.min(...quoted.map((item) => item.quoteTimestamp + 30)),
      });
      setMessage("Quotes are ready. Review each wallet amount and minimum output, then confirm the single batch transaction.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Batch Buy failed.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmBatchTrade() {
    if (!preparedBatch) return;
    setBusy(true);
    setMessage("");
    setTransactionHash("");
    try {
      if (Math.floor(Date.now() / 1000) >= preparedBatch.expiresAt) {
        setPreparedBatch(null);
        throw new Error("These Ekubo quotes have expired. Get a fresh batch quote before confirming.");
      }
      await submit(preparedBatch.calls);
      setMessage(`Batch Buy confirmed: ${preparedBatch.rows.length} wallets bought ${preparedBatch.outputSymbol}. Total input: ${preparedBatch.totalInput} ${preparedBatch.inputSymbol}. Each wallet paid its own 0.5% service fee.`);
      setPreparedBatch(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Batch Buy confirmation failed.");
    } finally {
      setBusy(false);
    }
  }

  const fieldClass = "mt-2 w-full rounded-xl border border-white/10 bg-[#0B1525] px-3 py-3 text-sm text-white outline-none focus:border-[#C7A45A]/60";
  const buttonClass = "rounded-xl bg-[#C7A45A] px-5 py-3 text-sm font-bold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-40";

  if (!account?.address) return null;

  return (
    <section className="mt-5 rounded-2xl border border-white/[0.09] bg-[#111D30] p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold">
            {section === "Overview" ? "Create a child wallet" : `${section} assets`}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {section === "Overview"
              ? "Create an isolated wallet controlled by your connected account."
              : "Transactions require your connected Starknet wallet signature."}
          </p>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1.5 text-[10px] text-slate-400">
          Starknet Mainnet
        </span>
      </div>

      {section === "Overview" && (
        <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,220px)_1fr] sm:items-end">
          <label className="text-xs font-semibold text-slate-400">
            Number of wallets
            <input
              className={fieldClass}
              type="number"
              inputMode="numeric"
              min="1"
              max={maxBatchWallets}
              step="1"
              value={walletQuantity}
              onChange={(event) => setWalletQuantity(event.target.value)}
              disabled={busy || maxBatchWallets < 1}
            />
            <span className="mt-2 block text-[11px] font-normal text-slate-500">
              {isAdmin ? "Admin account · no overall wallet cap" : `${Math.max(0, 100 - wallets.length)} wallet slots remaining`} · up to 10 per batch
            </span>
          </label>
          <div>
            <button className={buttonClass} disabled={busy || wallets.length >= 100} onClick={createWallet}>
              {busy ? "Creating wallets…" : `Create ${Math.max(1, Number(walletQuantity) || 1)} child wallet${Number(walletQuantity) === 1 ? "" : "s"}`}
            </button>
            <p className="mt-3 text-xs leading-5 text-slate-500">
              Choose a quantity. All wallets will be created in one on-chain transaction and one wallet approval.
            </p>
          </div>
        </div>
      )}

      {["Deposit", "Withdraw", "Trade"].includes(section) && (
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {section !== "Trade" && (
            <div className="sm:col-span-2 rounded-xl border border-[#C7A45A]/20 bg-[#0B1525] p-4">
              <div className="mb-3 flex items-center justify-between gap-2"><p className="text-sm font-bold text-white">Select wallets for Batch {section}</p><span className="text-xs text-[#D6B66C]">{actionWalletIds.length}/10 selected</span></div>
              <div className="grid gap-3 sm:grid-cols-2">
                {wallets.map((item) => { const id=String(item.id); const checked=actionWalletIds.includes(id); return <div key={id} className="rounded-lg border border-white/10 p-3">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-white"><input type="checkbox" checked={checked} disabled={busy || (!checked && actionWalletIds.length>=10)} onChange={(event)=>{setActionWalletIds((current)=>event.target.checked?(current.length<10?[...current,id]:current):current.filter((value)=>value!==id));}} className="h-4 w-4 accent-[#C7A45A]"/>Wallet {item.id}<span className="ml-auto text-[10px] font-normal text-slate-500">{item.address.slice(0,7)}…{item.address.slice(-5)}</span></label>
                  {checked && <label className="mt-3 block text-xs font-semibold text-slate-400">Amount ({selectedToken?.symbol ?? "token"})<input className={fieldClass} inputMode="decimal" placeholder="0.0" value={actionAmounts[id] ?? ""} disabled={busy} onChange={(event)=>setActionAmounts((current)=>({...current,[id]:event.target.value}))}/></label>}
                </div>;})}
              </div>
              <p className="mt-3 text-[11px] text-slate-500">One connected-wallet approval for up to 10 selected child wallets per batch.</p>
            </div>
          )}

          {section === "Trade" && (
            <div className="sm:col-span-2 rounded-xl border border-[#C7A45A]/20 bg-[#0B1525] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-white">Select wallets for Batch Buy</p>
                  <p className="mt-1 text-xs text-slate-400">Choose up to 10 wallets and enter a separate buy amount for each.</p>
                </div>
                <span className="text-xs font-semibold text-[#D6B66C]">{tradeWalletIds.length}/10 selected</span>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {wallets.map((item) => {
                  const id = String(item.id);
                  const checked = tradeWalletIds.includes(id);
                  return (
                    <div key={id} className="rounded-lg border border-white/10 p-3">
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-white">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy || (!checked && tradeWalletIds.length >= 10)}
                          onChange={(event) => {
                            setTradeWalletIds((current) => event.target.checked
                              ? current.length < 10 ? [...current, id] : current
                              : current.filter((value) => value !== id));
                            setPreparedBatch(null);
                          }}
                          className="h-4 w-4 accent-[#C7A45A]"
                        />
                        Wallet {item.id}
                        <span className="ml-auto text-[10px] font-normal text-slate-500">{item.address.slice(0, 7)}…{item.address.slice(-5)}</span>
                      </label>
                      {checked && (
                        <label className="mt-3 block text-xs font-semibold text-slate-400">
                          Buy amount ({selectedToken?.symbol ?? "input token"})
                          <input
                            className={fieldClass}
                            inputMode="decimal"
                            placeholder="0.0"
                            value={tradeAmounts[id] ?? ""}
                            disabled={busy}
                            onChange={(event) => { setTradeAmounts((current) => ({ ...current, [id]: event.target.value })); setPreparedBatch(null); }}
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <TokenPicker label={section === "Trade" ? "Input token" : "Token"} tokens={tokens} value={tokenAddress} onChange={(value)=>{setTokenAddress(value);setPreparedBatch(null);}} />

          {section === "Trade" && (
            <div className="sm:col-span-2 grid gap-3 sm:grid-cols-2">
              {[{ label: "Input token", token: selectedToken }, { label: "Output token", token: outputToken }].map(({ label, token }) => (
                <div key={label} className="flex min-w-0 items-center gap-3 rounded-xl border border-[#C7A45A]/20 bg-[#0B1525] p-3">
                  <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-[#17263A] text-xs font-bold text-[#E5C77E]">
                    <span>{token?.symbol.slice(0, 3) || "—"}</span>
                    {(token?.logo_url || token?.logoUrl) && <img src={token.logo_url || token.logoUrl || ""} alt={`${token.symbol} logo`} loading="lazy" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
                    <p className="truncate text-sm font-bold text-white">{token ? `${token.symbol} · ${token.name}` : "Choose a token"}</p>
                    {token && <p className="truncate font-mono text-[10px] text-slate-500">{token.address}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {section === "Trade" && (
            <TokenPicker label="Output token" tokens={tokens} value={outputAddress} excludeAddress={tokenAddress} onChange={(value)=>{setOutputAddress(value);setPreparedBatch(null);}} />
          )}



          {section === "Trade" && (
            <label className="text-xs font-semibold text-slate-400">
              Slippage tolerance (%)
              <input className={fieldClass} inputMode="decimal" value={slippage} onChange={(event) => { setSlippage(event.target.value); setPreparedBatch(null); }} />
            </label>
          )}

          {section === "Trade" && preparedBatch && (
            <div className="sm:col-span-2 rounded-xl border border-[#C7A45A]/30 bg-[#0B1525] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-white">Batch Buy review</p>
                <span className="text-xs text-[#D6B66C]">{preparedBatch.rows.length} wallet trades · one approval</span>
              </div>
              <div className="mt-3 space-y-2">
                {preparedBatch.rows.map((row) => (
                  <div key={row.walletId} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2 text-xs">
                    <span className="font-semibold text-white">Wallet {row.walletId}</span>
                    <span className="text-slate-300">{row.input} {preparedBatch.inputSymbol}</span>
                    <span className="text-right text-slate-400">Est. {row.expectedOutput} {preparedBatch.outputSymbol}<span className="block text-[10px]">Min. {row.minimumOutput}</span></span>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between text-sm font-bold">
                <span className="text-slate-300">Total input</span>
                <span className="text-[#E5C77E]">{preparedBatch.totalInput} {preparedBatch.inputSymbol}</span>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-slate-500">Quotes are time-limited. If they expire, request a fresh review before confirming.</p>
            </div>
          )}
          <div className="sm:col-span-2">
            <button
              className={buttonClass}
              disabled={busy || !wallets.length || !tokens.length || (section === "Trade" && tradeWalletIds.length === 0)}
              onClick={section === "Deposit" ? deposit : section === "Withdraw" ? withdraw : preparedBatch ? confirmBatchTrade : trade}
            >
              {busy ? "Preparing transaction..." : section === "Deposit" ? "Review and deposit batch" : section === "Withdraw" ? "Review and withdraw batch" : preparedBatch ? "Confirm Batch Buy (one approval)" : "Get batch quote"}
            </button>
          </div>
        </div>
      )}

      {section === "Activity" && (
        <PortfolioActivity owner={account?.address ?? ""} />
      )}

      {message && (
        <div className="mt-5 rounded-xl border border-white/10 bg-[#0B1525] p-4">
          <p className="text-sm leading-6 text-slate-200">{message}</p>
          {transactionHash && (
            <a
              className="mt-2 inline-block break-all text-xs font-semibold text-[#D6B66C] underline"
              href={`https://voyager.online/tx/${transactionHash}`}
              target="_blank"
              rel="noreferrer"
            >
              View transaction on Voyager
            </a>
          )}
        </div>
      )}
    </section>
  );
}
