"use client";

import { useCallback, useEffect, useState } from "react";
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

function formatRawAmount(value: bigint, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export default function HolderRewardsClaim({
  positionId,
  launchTokenAddress,
  launchTokenSymbol,
  quoteSymbol,
}: {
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

  const [asset, setAsset] = useState<"launch" | "quote">("launch");
  const [distributor, setDistributor] = useState("");
  const [claimable, setClaimable] = useState(0n);
  const [loading, setLoading] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [message, setMessage] = useState("");

  const rewardToken = asset === "launch" ? launchTokenAddress : quoteTokenAddress;
  const rewardSymbol = asset === "launch" ? launchTokenSymbol : quoteSymbol;
  const rewardDecimals = asset === "launch" ? 18 : quoteDecimals;

  const loadClaimable = useCallback(async () => {
    if (!factoryAddress || !account?.address) {
      setClaimable(0n);
      return;
    }
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const distributorResult = await provider.callContract({
      contractAddress: factoryAddress,
      entrypoint: "get_rewards_distributor",
      calldata: [positionId],
    });
    const address = distributorResult[0] ?? "";
    if (!address || BigInt(address) === 0n) {
      setDistributor("");
      setClaimable(0n);
      return;
    }
    setDistributor(address);
    const result = await provider.callContract({
      contractAddress: address,
      entrypoint: "get_claimable_total",
      calldata: [rewardToken, account.address],
    });
    setClaimable(BigInt(result[0] ?? "0"));
  }, [factoryAddress, account?.address, positionId, rewardToken]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const refresh = () => void loadClaimable();
    window.addEventListener("kubo-holder-rewards-updated", refresh);
    void loadClaimable()
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : "Could not load holder rewards.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.removeEventListener("kubo-holder-rewards-updated", refresh);
    };
  }, [loadClaimable]);

  async function claimRewards() {
    if (!wallet || !account?.address) {
      setMessage("Connect your wallet to claim holder rewards.");
      return;
    }
    if (!distributor || claimable === 0n) {
      setMessage("There are no holder rewards available for this asset.");
      return;
    }
    setClaiming(true);
    setMessage("");
    try {
      const transactionHash = await submitWalletTransaction(wallet, [{
        contract_address: distributor,
        entry_point: "claim_all",
        calldata: [rewardToken],
      }]);
      await new RpcProvider({ nodeUrl: RPC_URL }).waitForTransaction(transactionHash);
      setMessage(`Rewards claimed: ${transactionHash}`);
      await loadClaimable();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not claim holder rewards.");
    } finally {
      setClaiming(false);
    }
  }

  return (
    <section className="mt-4 rounded-2xl border border-white/10 bg-[#101A2A] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#F4F0E6]">Holder rewards</h3>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            Claim any available distributions for this token. Claims from older epochs remain available.
          </p>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-300">On-chain claims</span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="kubo-claim-asset" className="text-xs text-slate-400">Reward asset</label>
        <select
          id="kubo-claim-asset"
          value={asset}
          onChange={(event) => setAsset(event.target.value as "launch" | "quote")}
          className="rounded-lg border border-white/10 bg-[#17263A] px-3 py-2 text-sm text-[#F4F0E6]"
        >
          <option value="launch">{launchTokenSymbol}</option>
          <option value="quote">{quoteSymbol}</option>
        </select>
        <span className="text-sm font-semibold text-[#F4F0E6]">
          {loading ? "Checking…" : `${formatRawAmount(claimable, rewardDecimals)} ${rewardSymbol}`}
        </span>
        <button
          type="button"
          onClick={() => void claimRewards()}
          disabled={!wallet || loading || claiming || claimable === 0n}
          className="rounded-lg bg-[#D8B65C] px-4 py-2.5 text-sm font-semibold text-[#101A2A] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {claiming ? "Claiming…" : "Claim rewards"}
        </button>
      </div>

      {message && <p className="mt-3 break-all text-xs text-slate-300">{message}</p>}
      {!wallet && <div className="mt-3"><WalletConnect /></div>}
    </section>
  );
}
