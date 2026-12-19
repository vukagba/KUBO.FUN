
"use client";

import { useEffect, useState } from "react";
import { CallData, RpcProvider, uint256 } from "starknet";
import type { Call } from "@starknet-io/types-js";
import { useWallet } from "./WalletProvider";
import WalletConnect from "./WalletConnect";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import {
  calculateBuyQuote,
  calculateSellQuote,
  applySlippage,
} from "@/lib/starknet/curve";

const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const BUY_GAS_RESERVE = 10n ** 16n; // 0.01 STRK

function parseAmount(value: string, decimals: number): bigint {
  if (!/^\d+(\.\d*)?$/.test(value)) {
    throw new Error("Enter a valid amount.");
  }

  const [whole, fraction = ""] = value.split(".");

  if (fraction.length > decimals) {
    throw new Error("Too many decimal places.");
  }

  return (
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0")
  );
}

function formatAmount(value: bigint, decimals: number): string {
  const whole = value / 10n ** BigInt(decimals);
  const fraction = (value % 10n ** BigInt(decimals))
    .toString()
    .padStart(decimals, "0")
    .slice(0, 6)
    .replace(/0+$/, "");

  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function formatExactAmount(value: bigint, decimals: number): string {
  const whole = value / 10n ** BigInt(decimals);
  const fraction = (value % 10n ** BigInt(decimals))
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");

  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function formatRelativeTime(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "Time unavailable";
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} mins ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hrs ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;
  return new Date(timestamp * 1000).toLocaleDateString();
}

function readU256(low: string, high: string): bigint {
  return BigInt(low) + (BigInt(high) << 128n);
}

function parseSlippageBps(value: string): bigint {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) {
    throw new Error("Enter slippage between 0.01% and 49%, using up to 2 decimal places.");
  }
  const [whole, fraction = ""] = value.split(".");
  const bps = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (bps < 1n || bps > 4900n) {
    throw new Error("Slippage must be greater than 0% and no more than 49%.");
  }
  return bps;
}


export default function BondingCurveTrade({
  saleAddress,
  tokenAddress,
  tokenSymbol,
  tokenDecimals,
  launchBlock,
}: {
  saleAddress: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  launchBlock?: number | null;
}) {
  const { wallet, account } = useWallet();

  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("");
  const [selectedPercentage, setSelectedPercentage] = useState<string | null>(null);
  const [slippageMode, setSlippageMode] = useState<"0.5" | "1" | "5" | "custom">("1");
  const [customSlippage, setCustomSlippage] = useState("1");

  const [reserves, setReserves] = useState<{
    token: bigint;
    strk: bigint;
    realStrk: bigint;
  } | null>(null);

  const [fees, setFees] = useState<{
    buy: bigint;
    sell: bigint;
  } | null>(null);

  const [walletBalances, setWalletBalances] = useState<{
    strk: bigint;
    token: bigint;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");
  const [trades, setTrades] = useState<any[]>([]);
  const [tradesLoading, setTradesLoading] = useState(true);

  async function refreshTrades() {
    try {
      const startBlockParam = launchBlock == null ? "" : "&startBlock=" + encodeURIComponent(String(launchBlock));
      const response = await fetch(
        `/api/trades?sale=${encodeURIComponent(saleAddress)}${startBlockParam}`,
        { cache: "no-store" }
      );

      const result = await response.json();

      if (response.ok && result.success) {
        setTrades(result.trades ?? []);
      }
    } catch (error) {
      console.error("Could not refresh trade history:", error);
    } finally {
      setTradesLoading(false);
    }
  }

  async function refreshCurve() {
    setLoading(true);

    try {
      const provider = new RpcProvider({ nodeUrl: RPC_URL });

      const [reserveData, feeData] = await Promise.all([
        provider.callContract({
          contractAddress: saleAddress,
          entrypoint: "get_reserves",
          calldata: [],
        }),
        provider.callContract({
          contractAddress: saleAddress,
          entrypoint: "get_fees",
          calldata: [],
        }),
      ]);

      setReserves({
        token: readU256(reserveData[0], reserveData[1]),
        strk: readU256(reserveData[2], reserveData[3]),
        realStrk: readU256(reserveData[4], reserveData[5]),
      });

      setFees({
        buy: readU256(feeData[0], feeData[1]),
        sell: readU256(feeData[2], feeData[3]),
      });
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "Could not read curve state."
      );
    } finally {
      setLoading(false);
    }
  }

  async function refreshWalletBalances() {
    if (!account?.address) {
      setWalletBalances(null);
      return;
    }

    setBalanceLoading(true);

    try {
      const provider = new RpcProvider({ nodeUrl: RPC_URL });

      const [strkData, tokenData] = await Promise.all([
        provider.callContract({
          contractAddress: STRK,
          entrypoint: "balance_of",
          calldata: [account.address],
        }),
        provider.callContract({
          contractAddress: tokenAddress,
          entrypoint: "balance_of",
          calldata: [account.address],
        }),
      ]);

      setWalletBalances({
        strk: readU256(strkData[0], strkData[1]),
        token: readU256(tokenData[0], tokenData[1]),
      });
    } catch (err) {
      console.error("Could not refresh wallet balances:", err);
    } finally {
      setBalanceLoading(false);
    }
  }

  useEffect(() => {
    void refreshCurve();
    void refreshTrades();

    const interval = window.setInterval(() => {
      void refreshTrades();
      void refreshCurve();
    }, 30000);

    return () => window.clearInterval(interval);
  }, [saleAddress, launchBlock]);

  useEffect(() => {
    void refreshWalletBalances();

    if (!account?.address) return;

    const interval = window.setInterval(() => {
      void refreshWalletBalances();
    }, 15000);

    return () => window.clearInterval(interval);
  }, [account?.address, tokenAddress]);

  const availableBuyBalance = walletBalances
    ? walletBalances.strk > BUY_GAS_RESERVE
      ? walletBalances.strk - BUY_GAS_RESERVE
      : 0n
    : 0n;

  const availableSellBalance = walletBalances?.token ?? 0n;

  function selectPercentage(percentage: number | "max") {
    if (!walletBalances) return;

    const available =
      side === "buy" ? availableBuyBalance : availableSellBalance;

    const selectedAmount =
      percentage === "max"
        ? available
        : (available * BigInt(percentage)) / 100n;

    setAmount(
      selectedAmount > 0n
        ? formatExactAmount(
            selectedAmount,
            side === "buy" ? 18 : tokenDecimals
          )
        : ""
    );

    setSelectedPercentage(String(percentage));
    setMessage("");
  }

  function changeSide(nextSide: "buy" | "sell") {
    setSide(nextSide);
    setAmount("");
    setSelectedPercentage(null);
    setMessage("");
    setTxHash("");
  }

  const activeSlippage = slippageMode === "custom" ? customSlippage : slippageMode;
  let slippageError = "";
  let slippageBps = 100n;
  try {
    slippageBps = parseSlippageBps(activeSlippage);
  } catch (err) {
    slippageError = err instanceof Error ? err.message : "Invalid slippage.";
  }

  let quoteText = "";
  let quoteAmount = 0n;
  let inputAmount = 0n;
  let quoteError = "";

  try {
    if (amount && reserves && fees) {
      if (side === "buy") {
        inputAmount = parseAmount(amount, 18);

        const quote = calculateBuyQuote(
          reserves.strk,
          reserves.token,
          inputAmount,
          fees.buy
        );

        quoteAmount = quote.tokensOut;
        quoteText = `${formatAmount(quoteAmount, tokenDecimals)} ${tokenSymbol}`;
      } else {
        inputAmount = parseAmount(amount, tokenDecimals);

        const quote = calculateSellQuote(
          reserves.strk,
          reserves.token,
          inputAmount,
          fees.sell
        );

        if (reserves.realStrk < quote.netOutput) {
          throw new Error(
            reserves.realStrk === 0n
              ? "No real STRK liquidity is available for sells yet. Buys must fund the curve first."
              : "Insufficient real STRK liquidity. Available: " + formatAmount(reserves.realStrk, 18) + " STRK."
          );
        }

        quoteAmount = quote.netOutput;
        quoteText = `${formatAmount(quoteAmount, 18)} STRK`;
      }
    }
  } catch (err) {
    quoteError =
      err instanceof Error ? err.message : "Unable to calculate quote.";
  }

  async function executeTrade() {
    setMessage("");
    setTxHash("");

    if (!wallet) {
      setMessage("Connect your Starknet wallet first.");
      return;
    }

    if (slippageError) {
      setMessage(slippageError);
      return;
    }

    if (!reserves || !fees || inputAmount <= 0n || quoteAmount <= 0n) {
      setMessage(quoteError || "Enter a valid trade amount.");
      return;
    }

    if (
      side === "buy" &&
      walletBalances &&
      inputAmount > walletBalances.strk
    ) {
      setMessage("Insufficient STRK balance.");
      return;
    }

    if (
      side === "sell" &&
      walletBalances &&
      inputAmount > walletBalances.token
    ) {
      setMessage(`Insufficient ${tokenSymbol} balance.`);
      return;
    }

    if (side === "sell" && reserves.realStrk < quoteAmount) {
      setMessage(
        "The curve does not currently have enough STRK liquidity for this sale."
      );
      return;
    }

    setBusy(true);

    try {
      const minimumOutput = applySlippage(quoteAmount, slippageBps);
      const approvalToken = side === "buy" ? STRK : tokenAddress;

      const approval = CallData.compile([
        saleAddress,
        uint256.bnToUint256(inputAmount),
      ]);

      const tradeCalldata = CallData.compile([
        uint256.bnToUint256(inputAmount),
        uint256.bnToUint256(minimumOutput),
      ]);

      const calls: Call[] = [
        {
          contract_address: approvalToken,
          entry_point: "approve",
          calldata: approval,
        },
        {
          contract_address: saleAddress,
          entry_point: side,
          calldata: tradeCalldata,
        },
      ];

      const hash = await submitWalletTransaction(wallet, calls);

      setTxHash(hash);
      setMessage(
        "Transaction submitted. Your trade will appear after confirmation."
      );

      window.setTimeout(() => {
        void refreshCurve();
        void refreshTrades();
        void refreshWalletBalances();
      }, 5000);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Trade failed.");
    } finally {
      setBusy(false);
    }
  }

  const percentageOptions: Array<{
    label: string;
    value: number | "max";
  }> = [
    { label: "25%", value: 25 },
    { label: "50%", value: 50 },
    { label: "75%", value: 75 },
    { label: "MAX", value: "max" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => changeSide("buy")}
          className={`rounded-lg py-3 text-sm font-bold ${
            side === "buy"
              ? "bg-[#D8B66C] text-[#101A2A]"
              : "bg-[#22344A] text-[#F4F0E6]"
          }`}
        >
          Buy {tokenSymbol}
        </button>

        <button
          onClick={() => changeSide("sell")}
          className={`rounded-lg py-3 text-sm font-bold ${
            side === "sell"
              ? "bg-[#D8B66C] text-[#101A2A]"
              : "bg-[#22344A] text-[#F4F0E6]"
          }`}
        >
          Sell {tokenSymbol}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-[#1B2B40] p-3 text-xs">
        <div>
          <p className="text-slate-400">Buy balance</p>
          <p className="mt-1 font-semibold text-[#F4F0E6]">{balanceLoading ? "Loading…" : walletBalances ? `${formatAmount(walletBalances.strk, 18)} STRK` : wallet ? "Unavailable" : "Connect wallet"}</p>
        </div>
        <div>
          <p className="text-slate-400">Sell balance</p>
          <p className="mt-1 font-semibold text-[#F4F0E6]">{balanceLoading ? "Loading…" : walletBalances ? `${formatAmount(walletBalances.token, tokenDecimals)} ${tokenSymbol}` : wallet ? "Unavailable" : "Connect wallet"}</p>
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <label className="text-xs text-[#F4F0E6]">
            {side === "buy"
              ? "You pay (STRK)"
              : `You sell (${tokenSymbol})`}
          </label>

          <span className="text-right text-xs text-slate-400">
            Balance:{" "}
            {balanceLoading
              ? "Loading..."
              : walletBalances
                ? side === "buy"
                  ? `${formatAmount(walletBalances.strk, 18)} STRK`
                  : `${formatAmount(walletBalances.token, tokenDecimals)} ${tokenSymbol}`
                : "—"}
          </span>
        </div>

        <input
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            setSelectedPercentage(null);
          }}
          inputMode="decimal"
          placeholder="0.0"
          className="w-full rounded-xl border border-white/15 bg-[#17263A] px-4 py-4 text-lg text-[#F4F0E6] outline-none focus:border-[#171717]"
        />

        <div className="mt-3 grid grid-cols-4 gap-2">
          {percentageOptions.map((option) => {
            const key = String(option.value);
            const selected = selectedPercentage === key;

            return (
              <button
                key={option.label}
                type="button"
                onClick={() => selectPercentage(option.value)}
                disabled={!wallet || !walletBalances || balanceLoading}
                className={`rounded-lg border py-2.5 text-sm font-semibold transition ${
                  selected
                    ? "border-[#D8B66C] bg-[#D8B66C] text-[#101A2A]"
                    : "border-white/15 bg-[#17263A] text-[#F4F0E6] hover:border-[#D8B66C]"
                } disabled:cursor-not-allowed disabled:opacity-40`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#1B2B40] p-4">
        <div className="flex justify-between gap-3 text-xs text-[#F4F0E6]">
          <span>Estimated output</span>
          <span className="text-right font-semibold">
            {loading ? "Loading curve..." : quoteText || "—"}
          </span>
        </div>

        <div className="mt-3 border-t border-white/10 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#F4F0E6]">Slippage tolerance</span>
            <span className="text-[10px] text-slate-400">Maximum 49%</span>
          </div>
          <div className="mt-2 grid grid-cols-4 gap-2">
            {(["0.5", "1", "5", "custom"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setSlippageMode(value)}
                className={`rounded-lg border py-2 text-xs font-semibold transition ${slippageMode === value ? "border-[#D8B66C] bg-[#D8B66C] text-[#101A2A]" : "border-white/15 bg-[#17263A] text-[#F4F0E6] hover:border-[#D8B66C]"}`}
              >
                {value === "custom" ? "Custom" : `${value}%`}
              </button>
            ))}
          </div>
          {slippageMode === "custom" && (
            <div className="mt-2">
              <div className="relative">
                <input
                  value={customSlippage}
                  onChange={(event) => setCustomSlippage(event.target.value)}
                  inputMode="decimal"
                  placeholder="Enter 0.01–49"
                  aria-label="Custom slippage percentage"
                  aria-invalid={Boolean(slippageError)}
                  className={`w-full rounded-lg border bg-[#17263A] px-3 py-2 pr-8 text-sm text-[#F4F0E6] outline-none focus:border-[#171717] ${slippageError ? "border-red-500" : "border-white/15"}`}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
              </div>
              {slippageError && <p className="mt-1 text-[10px] text-red-600">{slippageError}</p>}
            </div>
          )}
          <div className="mt-3 flex justify-between gap-3 text-xs text-[#F4F0E6]">
            <span>Minimum received</span>
            <span className="text-right font-semibold">
              {quoteAmount > 0n && !slippageError
                ? side === "buy"
                  ? `${formatAmount(applySlippage(quoteAmount, slippageBps), tokenDecimals)} ${tokenSymbol}`
                  : `${formatAmount(applySlippage(quoteAmount, slippageBps), 18)} STRK`
                : "—"}
            </span>
          </div>
          <p className="mt-1 text-[10px] text-slate-400">
            {activeSlippage}% tolerance · Applies to both buys and sells.
          </p>
        </div>

        <div className="mt-2 flex justify-between text-xs text-[#F4F0E6]">
          <span>{side === "buy" ? "Buy fee" : "Sell fee"}</span>
          <span>
            {fees
              ? `${Number(side === "buy" ? fees.buy : fees.sell) / 100}%`
              : "—"}
          </span>
        </div>

        <div className="mt-2 flex justify-between text-xs text-[#F4F0E6]">
          <span>Real STRK reserve</span>
          <span>
            {reserves
              ? `${formatAmount(reserves.realStrk, 18)} STRK`
              : "—"}
          </span>
        </div>
      </div>

      {side === "sell" && reserves?.realStrk === 0n && (
        <p className="rounded-lg border border-white/15 bg-[#1B2B40] p-3 text-xs text-slate-200">
          The curve has no STRK available for sells yet. Buys must fund the
          curve first.
        </p>
      )}

      {quoteError && amount && (
        <p className="text-xs text-red-600">{quoteError}</p>
      )}

      {message && (
        <p className="break-all text-xs text-amber-700">{message}</p>
      )}

      {txHash && (
        <a
          href={`https://voyager.online/tx/${txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="block break-all text-xs text-blue-600 underline"
        >
          View transaction on Voyager
        </a>
      )}

      {!wallet ? (
        <WalletConnect />
      ) : (
        <button
          onClick={executeTrade}
          disabled={
            busy ||
            loading ||
            !amount ||
            !quoteText ||
            Boolean(quoteError) ||
            Boolean(slippageError)
          }
          className={`w-full rounded-xl px-4 py-4 font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${side === "buy" ? "stark-primary-cta" : "border border-white/15 bg-[#17263A] text-[#F4F0E6] hover:bg-[#1B2B40]"}`}
        >
          {busy
            ? "Waiting for wallet..."
            : side === "buy"
              ? "Buy token"
              : "Sell token"}
        </button>
      )}

      <button
        onClick={() => {
          void refreshCurve();
          void refreshWalletBalances();
        }}
        disabled={loading || busy}
        className="w-full text-xs text-slate-300 hover:text-[#F4F0E6]"
      >
        {loading ? "Refreshing..." : "Refresh curve data"}
      </button>

      <div className="border-t border-white/10 pt-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#F4F0E6]">
            Recent trades
          </h3>

          <button
            onClick={() => void refreshTrades()}
            disabled={tradesLoading}
            className="text-xs text-slate-300 hover:text-[#F4F0E6]"
          >
            {tradesLoading ? "Loading..." : "Refresh"}
          </button>
        </div>

        {trades.length === 0 ? (
          <p className="rounded-lg border border-white/10 bg-[#1B2B40] p-4 text-center text-xs text-slate-300">
            {tradesLoading
              ? "Loading on-chain trades..."
              : "No confirmed buys or sells yet."}
          </p>
        ) : (
          <div className="space-y-2">
            {trades.map((trade) => (
              <div
                key={trade.transactionHash}
                className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#17263A] p-3"
              >
                <div className="min-w-0">
                  <p
                    className={`text-xs font-bold ${
                      trade.type === "buy"
                        ? "text-[#F4F0E6]"
                        : "text-red-600"
                    }`}
                  >
                    {trade.type === "buy" ? "BUY" : "SELL"} {tokenSymbol}
                  </p>

                  <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
                    {trade.trader}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {formatRelativeTime(trade.blockTimestamp)}
                    {trade.strkUsdValue != null && Number.isFinite(trade.strkUsdValue)
                      ? ` · Est. ${trade.strkUsdValue.toFixed(4)}`
                      : ""}
                  </p>

                  <a
                    href={`https://voyager.online/tx/${trade.transactionHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-[10px] text-blue-600 underline"
                  >
                    View transaction
                  </a>
                </div>

                <div className="shrink-0 text-right">
                  <p className="text-xs font-semibold text-[#F4F0E6]">
                    {trade.type === "buy"
                      ? `${formatAmount(BigInt(trade.strkAmount), 18)} STRK`
                      : `${formatAmount(BigInt(trade.tokenAmount), tokenDecimals)} ${tokenSymbol}`}
                  </p>

                  <p className="mt-1 text-[10px] text-slate-400">
                    {trade.type === "buy"
                      ? `+${formatAmount(BigInt(trade.tokenAmount), tokenDecimals)} ${tokenSymbol}`
                      : `${formatAmount(BigInt(trade.strkAmount), 18)} STRK out`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
