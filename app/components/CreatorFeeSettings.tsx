"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import { useWallet } from "./WalletProvider";
import WalletConnect from "./WalletConnect";

const RPC_URL =
  process.env.NEXT_PUBLIC_STARKNET_RPC_URL ??
  (process.env.NEXT_PUBLIC_STARKNET_NETWORK === "sepolia"
    ? "https://api.zan.top/public/starknet-sepolia/rpc/v0_10"
    : "https://api.zan.top/public/starknet-mainnet/rpc/v0_10");

function sameAddress(left: string, right: string) {
  try {
    return BigInt(left) === BigInt(right);
  } catch {
    return left.toLowerCase() === right.toLowerCase();
  }
}

export default function CreatorFeeSettings({
  creator,
  positionId,
  launchTokenAddress,
  quoteSymbol,
}: {
  creator: string;
  positionId: string;
  launchTokenAddress: string;
  quoteSymbol: "STRK" | "USDC";
}) {
  const { wallet, account } = useWallet();
  const factoryAddress = process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ?? "";
  const network = process.env.NEXT_PUBLIC_STARKNET_NETWORK === "sepolia"
    ? KUBO_CHAIN_CONFIG.sepolia
    : KUBO_CHAIN_CONFIG.mainnet;
  const quoteTokenAddress = quoteSymbol === "STRK" ? network.strk : network.usdc;

  const [creatorWallet, setCreatorWallet] = useState(100);
  const [holders, setHolders] = useState(0);
  const [burn, setBurn] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [buyingBack, setBuyingBack] = useState(false);
  const [message, setMessage] = useState("");
  const [pendingBuyback, setPendingBuyback] = useState(0n);

  const isCreator = Boolean(account?.address && sameAddress(account.address, creator));
  const total = creatorWallet + holders + burn;
  const creatorWalletBps = Math.round(creatorWallet * 100);
  const holderRewardsBps = Math.round(holders * 100);
  const burnBps = Math.round(burn * 100);
  const totalBps = creatorWalletBps + holderRewardsBps + burnBps;
  const valid = [creatorWallet, holders, burn].every(
    (value) => Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-8 && value >= 0 && value <= 100,
  ) && totalBps === 10_000;

  const loadPendingBuyback = useCallback(async () => {
    if (!factoryAddress) return;
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const routerResult = await provider.callContract({
      contractAddress: factoryAddress,
      entrypoint: "get_buyback_burner",
      calldata: [],
    });
    const routerAddress = routerResult[0] ?? "";
    if (!routerAddress || BigInt(routerAddress) === 0n) {
      setPendingBuyback(0n);
      return;
    }
    const pendingResult = await provider.callContract({
      contractAddress: routerAddress,
      entrypoint: "get_pending_buyback",
      calldata: [quoteTokenAddress, launchTokenAddress],
    });
    setPendingBuyback(BigInt(pendingResult[0] ?? "0"));
  }, [factoryAddress, quoteTokenAddress, launchTokenAddress]);

  useEffect(() => {
    if (!factoryAddress || !positionId || !isCreator) return;
    let active = true;
    const provider = new RpcProvider({ nodeUrl: RPC_URL });

    async function loadSettings() {
      setLoading(true);
      try {
        const result = await provider.callContract({
          contractAddress: factoryAddress,
          entrypoint: "get_creator_fee_allocation",
          calldata: [positionId],
        });
        if (!active) return;
        setCreatorWallet(Number(result[0] ?? "10000") / 100);
        setHolders(Number(result[1] ?? "0") / 100);
        setBurn(Number(result[2] ?? "0") / 100);
        await loadPendingBuyback();
      } catch (error) {
        if (active) {
          setMessage(error instanceof Error ? error.message : "Could not load creator fee settings.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSettings();
    return () => {
      active = false;
    };
  }, [factoryAddress, positionId, isCreator, loadPendingBuyback]);

  const summary = useMemo(
    () => `Creator wallet ${creatorWallet.toFixed(2)}% · Holders ${holders.toFixed(2)}% · Burn/buyback ${burn.toFixed(2)}%`,
    [creatorWallet, holders, burn],
  );

  async function saveSettings() {
    if (!wallet || !account?.address) {
      setMessage("Connect the creator wallet to update fee allocation.");
      return;
    }
    if (!factoryAddress) {
      setMessage("Kubo factory address is not configured.");
      return;
    }
    if (!valid) {
      setMessage("The three creator allocations must total exactly 100%.");
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      const transactionHash = await submitWalletTransaction(wallet, [{
        contract_address: factoryAddress,
        entry_point: "set_creator_fee_allocation",
        calldata: [
          positionId,
          String(creatorWalletBps),
          String(holderRewardsBps),
          String(burnBps),
        ],
      }]);
      await new RpcProvider({ nodeUrl: RPC_URL }).waitForTransaction(transactionHash);
      setMessage(`Fee allocation confirmed: ${transactionHash}`);
      window.dispatchEvent(new Event("kubo-fee-allocation-updated"));
      await loadPendingBuyback();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not submit fee allocation.");
    } finally {
      setSaving(false);
    }
  }

  async function collectFees() {
    if (!wallet || !account?.address || !factoryAddress) {
      setMessage("Connect the creator wallet to collect LP fees.");
      return;
    }
    setCollecting(true);
    setMessage("");
    try {
      const transactionHash = await submitWalletTransaction(wallet, [{
        contract_address: factoryAddress,
        entry_point: "collect_position_fees",
        calldata: [positionId],
      }]);
      await new RpcProvider({ nodeUrl: RPC_URL }).waitForTransaction(transactionHash);
      setMessage(`LP fee collection confirmed: ${transactionHash}`);
      window.dispatchEvent(new Event("kubo-fee-allocation-updated"));
      await loadPendingBuyback();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not collect LP fees.");
    } finally {
      setCollecting(false);
    }
  }

  async function executeBuyback() {
    if (!wallet || !account?.address || !factoryAddress) {
      setMessage("Connect the creator wallet to execute the pending buyback.");
      return;
    }
    setBuyingBack(true);
    setMessage("");
    try {
      const transactionHash = await submitWalletTransaction(wallet, [{
        contract_address: factoryAddress,
        entry_point: "execute_buyback",
        calldata: [positionId],
      }]);
      await new RpcProvider({ nodeUrl: RPC_URL }).waitForTransaction(transactionHash);
      setMessage(`Buyback-and-burn confirmed: ${transactionHash}`);
      await loadPendingBuyback();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not execute the pending buyback.");
    } finally {
      setBuyingBack(false);
    }
  }

  if (!isCreator) return null;

  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-[#101A2A] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#F4F0E6]">Creator fee allocation</h3>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            Ekubo takes its 20% protocol share first. Kubo treasury always receives 50% of the remaining LP fees.
            You control the other 50%.
          </p>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-300">Creator-only</span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="rounded-xl border border-white/10 p-3">
          <span className="block text-xs text-slate-400">Creator wallet (%)</span>
          <input type="number" min="0" max="100" step="0.01" value={creatorWallet}
            onChange={(event) => setCreatorWallet(Number(event.target.value))}
            className="mt-2 w-full bg-transparent text-xl font-semibold text-[#F4F0E6] outline-none" />
        </label>
        <label className="rounded-xl border border-white/10 p-3">
          <span className="block text-xs text-slate-400">Holder rewards (%)</span>
          <input type="number" min="0" max="100" step="0.01" value={holders}
            onChange={(event) => setHolders(Number(event.target.value))}
            className="mt-2 w-full bg-transparent text-xl font-semibold text-[#F4F0E6] outline-none" />
        </label>
        <label className="rounded-xl border border-white/10 p-3">
          <span className="block text-xs text-slate-400">Burn / buyback (%)</span>
          <input type="number" min="0" max="100" step="0.01" value={burn}
            onChange={(event) => setBurn(Number(event.target.value))}
            className="mt-2 w-full bg-transparent text-xl font-semibold text-[#F4F0E6] outline-none" />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className={valid ? "text-slate-300" : "text-amber-300"}>
          Total: {total.toFixed(2)}% {valid ? "· Valid allocation" : "· Must equal 100%"}
        </span>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void saveSettings()}
            disabled={!valid || saving || collecting || loading || !wallet}
            className="rounded-lg bg-[#D8B65C] px-4 py-2.5 text-sm font-semibold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-50">
            {saving ? "Submitting…" : "Save fee allocation"}
          </button>
          <button type="button" onClick={() => void collectFees()}
            disabled={collecting || saving || loading || !wallet}
            className="rounded-lg border border-white/15 px-4 py-2.5 text-sm font-semibold text-[#F4F0E6] disabled:cursor-not-allowed disabled:opacity-50">
            {collecting ? "Collecting…" : "Collect LP fees"}
          </button>
          <button type="button" onClick={() => void executeBuyback()}
            disabled={buyingBack || collecting || saving || loading || !wallet}
            className="rounded-lg border border-white/15 px-4 py-2.5 text-sm font-semibold text-[#F4F0E6] disabled:cursor-not-allowed disabled:opacity-50">
            {buyingBack ? "Buying back…" : "Execute pending buyback"}
          </button>
        </div>
      </div>

      <p className="mt-3 text-xs text-slate-400">
        Pending quote-asset buyback: {pendingBuyback.toString()} raw units. Buybacks are queued during fee collection and executed separately.
      </p>
      {holders > 0 && (
        <p className="mt-3 text-xs leading-5 text-slate-400">
          Holder rewards are funded automatically into your token's rewards distributor when fees are collected.
          You will then create a holder snapshot and assign claim amounts in a distribution epoch.
        </p>
      )}
      {burn > 0 && (
        <p className="mt-2 text-xs leading-5 text-slate-400">
          Launched-token fees are burned directly. Quote-asset fees are queued, swapped for this token with a 5% minimum-output guard, then burned.
        </p>
      )}
      {message && <p className="mt-3 break-all text-xs text-slate-300">{message}</p>}
      {!wallet && <div className="mt-3"><WalletConnect /></div>}
      <p className="mt-3 text-[11px] text-slate-500">{summary}</p>
    </section>
  );
}
