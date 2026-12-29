"use client";

import { useCallback, useEffect, useState } from "react";
import { rpcFetch, friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { RpcProvider } from "starknet";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { submitWalletTransaction, waitForSuccessfulTransaction } from "@/lib/starknet/wallet-transactions";
import { useWallet } from "./WalletProvider";
import WalletConnect from "./WalletConnect";

const RPC_URL = KUBO_CHAIN_CONFIG.mainnet.rpcUrl;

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
  const network = KUBO_CHAIN_CONFIG.mainnet;
  const quoteTokenAddress = quoteSymbol === "STRK" ? network.strk : network.usdc;
  const quoteDecimals = quoteSymbol === "STRK" ? 18 : 6;

  const [distributor, setDistributor] = useState("");
  const [claimableToken, setClaimableToken] = useState(0n);
  const [claimableQuote, setClaimableQuote] = useState(0n);
  const [loading, setLoading] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [message, setMessage] = useState("");

  const loadClaimable = useCallback(async () => {
    if (!factoryAddress || !account?.address) {
      setDistributor("");
      setClaimableToken(0n);
      setClaimableQuote(0n);
      return;
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch });
    const distributorResult = await provider.callContract({
      contractAddress: factoryAddress,
      entrypoint: "get_rewards_distributor",
      calldata: [positionId],
    });
    const distributorAddress = distributorResult[0] ?? "";

    if (!distributorAddress || BigInt(distributorAddress) === 0n) {
      setDistributor("");
      setClaimableToken(0n);
      setClaimableQuote(0n);
      return;
    }

    setDistributor(distributorAddress);
    const [tokenResult, quoteResult] = await Promise.all([
      provider.callContract({
        contractAddress: distributorAddress,
        entrypoint: "get_claimable_total",
        calldata: [launchTokenAddress, account.address],
      }),
      provider.callContract({
        contractAddress: distributorAddress,
        entrypoint: "get_claimable_total",
        calldata: [quoteTokenAddress, account.address],
      }),
    ]);

    setClaimableToken(BigInt(tokenResult[0] ?? "0"));
    setClaimableQuote(BigInt(quoteResult[0] ?? "0"));
  }, [factoryAddress, account?.address, positionId, launchTokenAddress, quoteTokenAddress]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const refresh = () => {
      void loadClaimable().catch((error) => {
        if (active) setMessage(friendlyMessage(error, "Could not load holder rewards."));
      });
    };

    window.addEventListener("kubo-holder-rewards-updated", refresh);
    void loadClaimable()
      .catch((error) => {
        if (active) setMessage(friendlyMessage(error, "Could not load holder rewards."));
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
      setMessage("Connect your wallet to claim rewards.");
      return;
    }

    if (!distributor || (claimableToken === 0n && claimableQuote === 0n)) return;

    setClaiming(true);
    setMessage("");
    try {
      const calls = [
        ...(claimableToken > 0n ? [{
          contract_address: distributor,
          entry_point: "claim_next_batch",
          calldata: [launchTokenAddress, "50"],
        }] : []),
        ...(claimableQuote > 0n ? [{
          contract_address: distributor,
          entry_point: "claim_next_batch",
          calldata: [quoteTokenAddress, "50"],
        }] : []),
      ];

      const transactionHash = await submitWalletTransaction(wallet, calls);
      await waitForSuccessfulTransaction(
        new RpcProvider({ nodeUrl: RPC_URL, baseFetch: rpcFetch }),
        transactionHash,
      );
      setMessage("Rewards claimed successfully.");
      await loadClaimable();
    } catch (error) {
      setMessage(friendlyMessage(error, "Could not claim holder rewards.", true));
    } finally {
      setClaiming(false);
    }
  }

  const hasRewards = claimableToken > 0n || claimableQuote > 0n;

  return (
    <section className="kubofun-holder-rewards mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#101A2A] px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h3 className="text-sm font-semibold text-[#F4F0E6]">Claimable rewards</h3>
        <p className="text-sm text-[#F4F0E6]">
          <span className="text-slate-400">{launchTokenSymbol}</span>{" "}
          <strong>{loading ? "…" : formatRawAmount(claimableToken, 18)}</strong>
        </p>
        <p className="text-sm text-[#F4F0E6]">
          <span className="text-slate-400">{quoteSymbol}</span>{" "}
          <strong>{loading ? "…" : formatRawAmount(claimableQuote, quoteDecimals)}</strong>
        </p>
      </div>

      {wallet ? (
        <button
          type="button"
          onClick={() => void claimRewards()}
          disabled={loading || claiming || !hasRewards}
          className="rounded-lg bg-[#D8B65C] px-4 py-2 text-sm font-semibold text-[#101A2A] transition hover:bg-[#E5C77E] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {claiming ? "Claiming…" : "Claim rewards"}
        </button>
      ) : (
        <WalletConnect />
      )}

      {message && (
        <p role="status" className="w-full text-xs text-slate-400">{message}</p>
      )}
    </section>
  );
}
