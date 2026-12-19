"use client";

import { useEffect, useState } from "react";
import { CallData, RpcProvider, uint256 } from "starknet";
import type { Call } from "@starknet-io/types-js";
import { useWallet } from "./WalletProvider";
import WalletConnect from "./WalletConnect";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import { calculateBuyQuote } from "@/lib/starknet/curve";

const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const GAS_RESERVE = 10n ** 16n;

type CurveState = {
  virtualStrkReserve: bigint;
  virtualTokenReserve: bigint;
  buyFeeBps: bigint;
};

function parseStrk(value: string): bigint {
  if (!/^\\d+(\\.\\d{0,18})?$/.test(value)) {
    throw new Error("Enter a valid STRK amount (up to 18 decimals).");
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 10n ** 18n + BigInt((fraction + "0".repeat(18)).slice(0, 18));
}

function readU256(low: string, high: string): bigint {
  return BigInt(low) + (BigInt(high) << 128n);
}

function formatToken(value: bigint, decimals: number) {
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, "0").slice(0, 5).replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString()}.${fraction}` : whole.toLocaleString();
}

export default function DiscoverQuickBuy({ tokenAddress, symbol }: { tokenAddress: string; symbol: string }) {
  const { wallet, account } = useWallet();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("1");
  const [sale, setSale] = useState("");
  const [decimals, setDecimals] = useState(18);
  const [curve, setCurve] = useState<CurveState | null>(null);
  const [quote, setQuote] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setSale("");
    setCurve(null);
    setQuote("");
    setMessage("");

    fetch(`/api/launchpad/token?address=${encodeURIComponent(tokenAddress)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data?.success || !data?.launch?.sale || !data?.curve) {
          throw new Error("Quick buy is only available for verified StarkLaunch factory launches.");
        }
        if (!active) return;
        setSale(String(data.launch.sale));
        setDecimals(Number(data.token?.decimals ?? 18));
        setCurve({
          virtualStrkReserve: BigInt(data.curve.virtualStrkReserveRaw),
          virtualTokenReserve: BigInt(data.curve.virtualTokenReserveRaw),
          buyFeeBps: BigInt(data.curve.buyFeeBps),
        });
      })
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : "Could not load this launch.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [open, tokenAddress]);

  useEffect(() => {
    if (!open || !curve || !amount) {
      setQuote("");
      return;
    }
    try {
      const result = calculateBuyQuote(
        curve.virtualStrkReserve,
        curve.virtualTokenReserve,
        parseStrk(amount),
        curve.buyFeeBps,
      );
      setQuote(`${formatToken(result.tokensOut, decimals)} ${symbol}`);
    } catch {
      setQuote("");
    }
  }, [open, curve, amount, decimals, symbol]);

  async function buy() {
    setMessage("");
    setTxHash("");
    if (!wallet || !account?.address) {
      setMessage("Connect your Starknet wallet first.");
      return;
    }
    if (!sale) {
      setMessage("Verified sale contract is not available.");
      return;
    }

    setBusy(true);
    try {
      const input = parseStrk(amount);
      if (input <= 0n) throw new Error("Enter an amount greater than zero.");

      // Re-read Factory membership, sale address and curve state immediately before signing.
      const response = await fetch(`/api/launchpad/token?address=${encodeURIComponent(tokenAddress)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data?.success || String(data.launch?.sale || "").toLowerCase() !== sale.toLowerCase()) {
        throw new Error("Could not verify the current sale contract.");
      }

      const provider = new RpcProvider({ nodeUrl: RPC_URL });
      const balanceData = await provider.callContract({
        contractAddress: STRK,
        entrypoint: "balance_of",
        calldata: [account.address],
      });
      const balance = readU256(balanceData[0], balanceData[1]);
      if (input + GAS_RESERVE > balance) {
        throw new Error("Insufficient STRK balance. Keep at least 0.01 STRK for network fees.");
      }

      const freshQuote = calculateBuyQuote(
        BigInt(data.curve.virtualStrkReserveRaw),
        BigInt(data.curve.virtualTokenReserveRaw),
        input,
        BigInt(data.curve.buyFeeBps),
      );
      // Quick Buy has no configurable slippage tolerance: require the quoted output exactly.
      const minimumOutput = freshQuote.tokensOut;
      const approval = CallData.compile([sale, uint256.bnToUint256(input)]);
      const buyData = CallData.compile([
        uint256.bnToUint256(input),
        uint256.bnToUint256(minimumOutput),
      ]);

      const calls: Call[] = [
        { contract_address: STRK, entry_point: "approve", calldata: approval },
        { contract_address: sale, entry_point: "buy", calldata: buyData },
      ];
      const hash = await submitWalletTransaction(wallet, calls);
      setTxHash(hash);
      setMessage("Buy submitted. Wait for the transaction to confirm.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Quick buy failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative inline-block text-left">
      <button type="button" onClick={() => { setOpen((value) => !value); setMessage(""); }} className="stark-primary-cta inline-flex h-8 items-center rounded-lg px-3 text-xs transition">
        Quick buy
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-[90] w-[min(320px,calc(100vw-110px))] rounded-xl border border-[#E2E2E2] bg-[#17263A] p-4 text-left shadow-xl">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-[#F4F0E6]">Buy {symbol}</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close quick buy" className="text-lg leading-none text-slate-400 hover:text-black">×</button>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Buy through this verified StarkLaunch bonding curve using STRK.</p>

          <div className="mt-3 grid grid-cols-3 gap-2">
            {["1", "5", "10"].map((value) => (
              <button key={value} type="button" onClick={() => setAmount(value)} className={`rounded-lg border py-2 text-xs font-semibold ${amount === value ? "border-[#D8B66C] bg-[#D8B66C] text-[#101A2A]" : "border-[#E2E2E2] text-[#D5DCE6] hover:border-[#777]"}`}>
                {value} STRK
              </button>
            ))}
          </div>
          <label className="mt-3 block text-[11px] font-semibold text-[#666]">Custom amount (STRK)</label>
          <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" className="mt-1 h-10 w-full rounded-lg border border-white/15 px-3 text-sm text-[#F4F0E6] outline-none focus:border-[#777]" />

          <div className="mt-3 rounded-lg bg-[#F7F7F7] p-3">
            <p className="text-[10px] uppercase tracking-wide text-slate-400">Estimated receive</p>
            <p className="mt-1 text-sm font-semibold text-[#222]">{loading ? "Loading launch…" : quote || "Enter a valid amount"}</p>
            <p className="mt-1 text-[10px] text-[#999]">Curve fee included.</p>
          </div>
          {message && <p className="mt-3 break-all text-xs text-[#8A3030]">{message}</p>}
          {txHash && <a className="mt-2 block break-all text-xs text-[#D5DCE6] underline" href={`https://voyager.online/tx/${txHash}`} target="_blank" rel="noreferrer">View transaction on Voyager</a>}
          {!wallet ? (
            <div className="mt-3"><WalletConnect /></div>
          ) : (
            <button type="button" onClick={buy} disabled={busy || loading || !sale || !quote || !amount} className="stark-primary-cta mt-3 h-10 w-full rounded-lg text-xs">
              {busy ? "Confirm in wallet…" : `Buy with ${amount || "0"} STRK`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
