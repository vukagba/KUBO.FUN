"use client";

import { useEffect, useState } from "react";
import { RpcProvider } from "starknet";
import { useWallet } from "./WalletProvider";
import WalletConnect from "./WalletConnect";

const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const STRK = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

function readU256(data: string[]) {
  return BigInt(data[0] ?? "0") + (BigInt(data[1] ?? "0") << 128n);
}

function formatBalance(value: bigint, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export default function ExternalTokenTrade({
  tokenAddress,
  tokenSymbol,
  tokenName,
  tokenDecimals,
}: {
  tokenAddress: string;
  tokenSymbol: string;
  tokenName: string;
  tokenDecimals: number;
}) {
  const { wallet, account } = useWallet();
  const [balances, setBalances] = useState<{ strk: bigint; token: bigint } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!account?.address) {
      setBalances(null);
      return;
    }
    let active = true;
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const refresh = async () => {
      setLoading(true);
      try {
        const [strkData, tokenData] = await Promise.all([
          provider.callContract({ contractAddress: STRK, entrypoint: "balance_of", calldata: [account.address] }),
          provider.callContract({ contractAddress: tokenAddress, entrypoint: "balance_of", calldata: [account.address] }),
        ]);
        if (active) setBalances({ strk: readU256(strkData), token: readU256(tokenData) });
      } catch {
        if (active) setBalances(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [account?.address, tokenAddress]);

  const query = `tokenSymbol=${encodeURIComponent(tokenSymbol)}&tokenName=${encodeURIComponent(tokenName)}&tokenDecimals=${tokenDecimals}`;
  const buyHref = `/swap?tokenOut=${encodeURIComponent(tokenAddress)}&${query}`;
  const sellHref = `/swap?tokenIn=${encodeURIComponent(tokenAddress)}&${query}`;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-[#1B2B40] p-3 text-xs">
        <div>
          <p className="text-slate-400">Buy balance · STRK</p>
          <p className="mt-1 font-semibold text-[#F4F0E6]">{loading ? "Loading…" : balances ? formatBalance(balances.strk, 18) : account?.address ? "Unavailable" : "Connect wallet"}</p>
        </div>
        <div>
          <p className="text-slate-400">Sell balance · {tokenSymbol}</p>
          <p className="mt-1 font-semibold text-[#F4F0E6]">{loading ? "Loading…" : balances ? formatBalance(balances.token, tokenDecimals) : account?.address ? "Unavailable" : "Connect wallet"}</p>
        </div>
      </div>
      {!wallet ? <WalletConnect /> : (
        <div className="grid grid-cols-2 gap-2">
          <a href={buyHref} className="stark-primary-cta rounded-lg px-3 py-3 text-center text-sm">Buy {tokenSymbol}</a>
          <a href={sellHref} className="rounded-lg border border-white/15 bg-[#17263A] px-3 py-3 text-center text-sm font-semibold text-[#F4F0E6] hover:border-[#D8B66C]">Sell {tokenSymbol}</a>
        </div>
      )}
      <p className="text-[11px] leading-5 text-slate-400">Trades are routed through Ekubo on Starknet Mainnet. Balances refresh automatically while your wallet is connected.</p>
    </div>
  );
}
