"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Call } from "@starknet-io/types-js";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import { useWallet } from "./WalletProvider";

const RPC_URL =
  process.env.STARKNET_RPC_URL ??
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

function toRawAmount(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid reward amount: ${value}`);
  }
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) {
    throw new Error(`Reward amount has more than ${decimals} decimal places.`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

function parseAllocations(text: string, decimals: number) {
  const seen = new Set<string>();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [account, amount, ...extra] = line.split(/[\s,;]+/);
      if (extra.length || !account || !/^0x[0-9a-fA-F]+$/.test(account) || !amount) {
        throw new Error(`Invalid row: ${line}. Use address, amount.`);
      }
      const normalized = `0x${BigInt(account).toString(16)}`;
      if (seen.has(normalized)) throw new Error(`Duplicate holder address: ${account}`);
      seen.add(normalized);
      const rawAmount = toRawAmount(amount, decimals);
      if (rawAmount <= 0n || rawAmount > (1n << 128n) - 1n) {
        throw new Error(`Reward amount is outside the supported u128 range: ${line}`);
      }
      return { account: normalized, rawAmount };
    });
}

export default function HolderRewardsManager({
  creator,
  positionId,
  launchTokenAddress,
  launchTokenSymbol,
  quoteSymbol,
}: {
  creator: string;
  positionId: string;
  launchTokenAddress: string;
  launchTokenSymbol: string;
  quoteSymbol: "STRK" | "USDC";
}) {
  const { wallet, account } = useWallet();
  const factoryAddress = process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS ?? "";
  const network = process.env.NEXT_PUBLIC_STARKNET_NETWORK === "sepolia"
    ? KUBO_CHAIN_CONFIG.sepolia
    : KUBO_CHAIN_CONFIG.mainnet;
  const quoteTokenAddress = quoteSymbol === "STRK" ? network.strk : network.usdc;
  const quoteDecimals = quoteSymbol === "STRK" ? 18 : 6;
  const [distributor, setDistributor] = useState("");
  const [holderRewardsEnabled, setHolderRewardsEnabled] = useState(false);
  const [rewardAsset, setRewardAsset] = useState<"launch" | "quote">("launch");
  const [allocationsText, setAllocationsText] = useState("");
  const [undistributed, setUndistributed] = useState(0n);
  const [epoch, setEpoch] = useState(0);
  const [epochFunded, setEpochFunded] = useState(0n);
  const [epochAllocated, setEpochAllocated] = useState(0n);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const isCreator = Boolean(account?.address && sameAddress(account.address, creator));
  const rewardToken = rewardAsset === "launch" ? launchTokenAddress : quoteTokenAddress;
  const rewardDecimals = rewardAsset === "launch" ? 18 : quoteDecimals;
  const remaining = undistributed > 0n ? undistributed : epochFunded - epochAllocated;

  const parsed = useMemo(() => {
    try {
      return { rows: parseAllocations(allocationsText, rewardDecimals), error: "" };
    } catch (error) {
      return { rows: [], error: error instanceof Error ? error.message : "Invalid allocations." };
    }
  }, [allocationsText, rewardDecimals]);

  const totalToAllocate = parsed.rows.reduce((sum, row) => sum + row.rawAmount, 0n);
  const isValidTotal = parsed.rows.length > 0 && totalToAllocate > 0n && totalToAllocate <= remaining;

  const loadDistributorState = useCallback(async () => {
    if (!factoryAddress || !positionId) return;
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const result = await provider.callContract({
      contractAddress: factoryAddress,
      entrypoint: "get_rewards_distributor",
      calldata: [positionId],
    });
    const allocation = await provider.callContract({
      contractAddress: factoryAddress,
      entrypoint: "get_creator_fee_allocation",
      calldata: [positionId],
    });
    setHolderRewardsEnabled(Number(allocation[1] ?? "0") > 0);
    const address = result[0] ?? "";
    if (!address || BigInt(address) === 0n) throw new Error("Kubo rewards distributor is not configured.");
    setDistributor(address);

    const [pendingData, epochData] = await Promise.all([
      provider.callContract({
        contractAddress: address,
        entrypoint: "get_undistributed",
        calldata: [rewardToken],
      }),
      provider.callContract({
        contractAddress: address,
        entrypoint: "get_current_epoch",
        calldata: [rewardToken],
      }),
    ]);
    const pending = BigInt(pendingData[0] ?? "0");
    const currentEpoch = Number(epochData[0] ?? "0");
    setUndistributed(pending);
    setEpoch(currentEpoch);

    if (currentEpoch > 0) {
      const [fundedData, allocatedData] = await Promise.all([
        provider.callContract({
          contractAddress: address,
          entrypoint: "get_epoch_funded",
          calldata: [rewardToken, String(currentEpoch)],
        }),
        provider.callContract({
          contractAddress: address,
          entrypoint: "get_epoch_allocated",
          calldata: [rewardToken, String(currentEpoch)],
        }),
      ]);
      setEpochFunded(BigInt(fundedData[0] ?? "0"));
      setEpochAllocated(BigInt(allocatedData[0] ?? "0"));
    } else {
      setEpochFunded(0n);
      setEpochAllocated(0n);
    }
  }, [factoryAddress, positionId, rewardToken]);

  useEffect(() => {
    if (!isCreator || !factoryAddress) return;
    let active = true;
    setLoading(true);
    const refresh = () => void loadDistributorState();
    window.addEventListener("kubo-fee-allocation-updated", refresh);
    void loadDistributorState()
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : "Could not load holder reward status.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.removeEventListener("kubo-fee-allocation-updated", refresh);
    };
  }, [isCreator, factoryAddress, loadDistributorState]);

  async function submitDistribution() {
    if (!wallet || !account?.address) {
      setMessage("Connect the creator wallet to distribute holder rewards.");
      return;
    }
    if (!distributor) {
      setMessage("Rewards distributor is not available.");
      return;
    }
    if (parsed.error) {
      setMessage(parsed.error);
      return;
    }
    if (!isValidTotal) {
      setMessage("The allocation total must be greater than zero and no more than the available reward balance.");
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      const provider = new RpcProvider({ nodeUrl: RPC_URL });
      const [pendingData, epochData] = await Promise.all([
        provider.callContract({
          contractAddress: distributor,
          entrypoint: "get_undistributed",
          calldata: [rewardToken],
        }),
        provider.callContract({
          contractAddress: distributor,
          entrypoint: "get_current_epoch",
          calldata: [rewardToken],
        }),
      ]);
      const pending = BigInt(pendingData[0] ?? "0");
      const currentEpoch = Number(epochData[0] ?? "0");
      const startNewEpoch = pending > 0n;
      let targetEpoch = currentEpoch;
      let available = 0n;

      if (startNewEpoch) {
        if (currentEpoch > 0) {
          const [fundedData, allocatedData] = await Promise.all([
            provider.callContract({
              contractAddress: distributor,
              entrypoint: "get_epoch_funded",
              calldata: [rewardToken, String(currentEpoch)],
            }),
            provider.callContract({
              contractAddress: distributor,
              entrypoint: "get_epoch_allocated",
              calldata: [rewardToken, String(currentEpoch)],
            }),
          ]);
          if (BigInt(fundedData[0] ?? "0") !== BigInt(allocatedData[0] ?? "0")) {
            throw new Error("Finish allocating the previous reward epoch before starting another.");
          }
        }
        targetEpoch = currentEpoch + 1;
        available = pending;
      } else if (currentEpoch === 0) {
        throw new Error("There are no collected holder rewards to distribute yet.");
      } else {
        const [fundedData, allocatedData] = await Promise.all([
          provider.callContract({
            contractAddress: distributor,
            entrypoint: "get_epoch_funded",
            calldata: [rewardToken, String(currentEpoch)],
          }),
          provider.callContract({
            contractAddress: distributor,
            entrypoint: "get_epoch_allocated",
            calldata: [rewardToken, String(currentEpoch)],
          }),
        ]);
        available = BigInt(fundedData[0] ?? "0") - BigInt(allocatedData[0] ?? "0");
      }
      if (totalToAllocate > available) {
        throw new Error("The holder allocation total exceeds the available reward balance.");
      }

      const calls: Call[] = [];
      if (startNewEpoch) {
        calls.push({
          contract_address: distributor,
          entry_point: "start_distribution",
          calldata: [rewardToken],
        });
      }
      for (const row of parsed.rows) {
        calls.push({
          contract_address: distributor,
          entry_point: "set_claimable",
          calldata: [rewardToken, String(targetEpoch), row.account, row.rawAmount.toString()],
        });
      }

      const txHash = await submitWalletTransaction(wallet, calls);
      await provider.waitForTransaction(txHash);
      setMessage(`Holder distribution confirmed: ${txHash}`);
      setAllocationsText("");
      window.dispatchEvent(new Event("kubo-holder-rewards-updated"));
      await loadDistributorState();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not submit holder distribution.");
    } finally {
      setSaving(false);
    }
  }

  if (!isCreator || (!holderRewardsEnabled && undistributed === 0n && epochFunded === 0n)) return null;

  return (
    <section className="mt-4 rounded-2xl border border-white/10 bg-[#101A2A] p-5">
      <h3 className="text-base font-semibold text-[#F4F0E6]">Holder rewards</h3>
      <p className="mt-1 text-xs leading-5 text-slate-400">
        Paste verified holder allocations from a token-holder snapshot. One line per wallet: address, amount.
        Amounts use the selected token's display decimals.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="text-xs text-slate-400" htmlFor="kubo-reward-asset">Reward asset</label>
        <select
          id="kubo-reward-asset"
          value={rewardAsset}
          onChange={(event) => setRewardAsset(event.target.value as "launch" | "quote")}
          className="rounded-lg border border-white/10 bg-[#17263A] px-3 py-2 text-sm text-[#F4F0E6]"
        >
          <option value="launch">{launchTokenSymbol}</option>
          <option value="quote">{quoteSymbol}</option>
        </select>
        <span className="text-xs text-slate-400">
          {loading ? "Loading rewards…" : `Pending: ${undistributed.toString()} raw units · Active epoch: ${epoch}`}
        </span>
      </div>

      <textarea
        value={allocationsText}
        onChange={(event) => setAllocationsText(event.target.value)}
        rows={5}
        placeholder={`0xHolderAddress, 125.5\n0xAnotherHolder, 50`}
        className="mt-3 w-full rounded-xl border border-white/10 bg-[#17263A] p-3 font-mono text-xs text-[#F4F0E6] outline-none focus:border-[#D8B65C]"
      />

      {parsed.error && <p className="mt-2 text-xs text-amber-300">{parsed.error}</p>}
      {!parsed.error && parsed.rows.length > 0 && (
        <p className="mt-2 text-xs text-slate-400">
          {parsed.rows.length} wallets · {totalToAllocate.toString()} raw units allocated · {remaining.toString()} raw units available
        </p>
      )}

      <button
        type="button"
        onClick={() => void submitDistribution()}
        disabled={!wallet || saving || loading || !isValidTotal}
        className="mt-3 rounded-lg bg-[#D8B65C] px-4 py-2.5 text-sm font-semibold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? "Submitting…" : "Create holder distribution"}
      </button>
      {message && <p className="mt-3 break-all text-xs text-slate-300">{message}</p>}
    </section>
  );
}
