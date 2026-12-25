"use client";

import { useMemo, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { useRouter } from "next/navigation";
import { walletV6, type TypedData } from "starknet";
import { useWallet } from "./WalletProvider";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";

type Props = { mode?: "login" | "link"; nextPath?: string };

function decodeChainId(value?: string) {
  if (!value) return "";
  const encoded = value.split(":").pop() || "";
  if (!/^0x[0-9a-f]+$/i.test(encoded)) return "";
  try {
    let hex = BigInt(encoded).toString(16);
    if (hex.length % 2) hex = "0" + hex;
    let result = "";
    for (let i = 0; i < hex.length; i += 2) result += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    return result;
  } catch { return ""; }
}

function shortAddress(value: string) {
  return value.length > 14 ? value.slice(0, 8) + "..." + value.slice(-6) : value;
}

function safeNextPath(value: string | null) {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/portfolio";
}

export default function WalletSignIn({ mode = "login", nextPath }: Props) {
  const router = useRouter();
  const { wallets, wallet, account, connecting, connectWallet, refreshWallets } = useWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [connectingWallet, setConnectingWallet] = useState<string | null>(null);
  const chainId = useMemo(() => decodeChainId(account?.chains?.[0]), [account]);

  async function connect(selected: WalletWithStarknetFeatures) {
    setError("");
    setMessage("");
    setConnectingWallet(selected.name);
    try { await connectWallet(selected); }
    catch (cause) { setError(friendlyMessage(cause, "Unable to connect this wallet.")); }
    finally { setConnectingWallet(null); }
  }

  async function signIn() {
    if (!wallet || !account) {
      setError("Connect a Starknet wallet first.");
      return;
    }
    if (chainId !== "SN_MAIN") {
      setError("Switch your wallet network to Starknet Mainnet, then try again.");
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");
    try {
      const challengeResponse = await fetch("/api/auth/wallet/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: account.address, chainId }),
      });
      const challenge = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challenge.error || "Unable to start wallet sign-in.");

      setMessage("Approve the Starknet sign-in message in your wallet. This is not a transaction and does not spend funds.");
      // The discovery package and starknet expose structurally equivalent wallet types
      // from different wallet-standard package versions. Cast only at this SDK boundary.
      const signature = await walletV6.signMessage(
        wallet as unknown as Parameters<typeof walletV6.signMessage>[0],
        challenge.typedData as TypedData,
      );

      const verifyResponse = await fetch("/api/auth/wallet/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: account.address, chainId, nonce: challenge.nonce, signature }),
      });
      const result = await verifyResponse.json();
      if (!verifyResponse.ok) throw new Error(result.error || "Wallet ownership could not be verified.");

      if (result.linked) {
        setMessage("Wallet verified and linked to your KuboFun account. You can now use it to sign in.");
        router.refresh();
        return;
      }

      const supabase = createBrowserSupabaseClient();
      const { error: sessionError } = await supabase.auth.verifyOtp({
        token_hash: result.tokenHash,
        type: "magiclink",
      });
      if (sessionError) throw sessionError;

      router.replace(safeNextPath(nextPath ?? new URLSearchParams(window.location.search).get("next")));
      router.refresh();
    } catch (cause) {
      setError(friendlyMessage(cause, "Wallet sign-in failed. Please try again."));
      setMessage("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {wallet && account ? (
        <div className="rounded-xl border border-white/10 bg-[#17263A]/[0.04] p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#F4F0E6]">{wallet.name}</p>
              <p className="mt-1 truncate font-mono text-[11px] text-slate-400">{shortAddress(account.address)}</p>
            </div>
            <span className={"shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold " + (chainId === "SN_MAIN" ? "bg-[#17263A]/10 text-slate-200" : "bg-amber-400/10 text-[#E5C982]")}>
              {chainId === "SN_MAIN" ? "Mainnet" : chainId || "Wrong network"}
            </span>
          </div>
          <button type="button" onClick={signIn} disabled={busy || connecting || chainId !== "SN_MAIN"} className="stark-primary-cta mt-3 flex h-11 w-full items-center justify-center rounded-xl px-4 text-sm disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? "Verifying wallet..." : mode === "link" ? "Verify and link wallet" : "Sign in with wallet"}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <button type="button" onClick={refreshWallets} className="h-11 w-full rounded-xl border border-white/15 px-4 text-sm font-semibold text-[#F4F0E6] transition hover:bg-[#17263A]/10">
            Refresh wallet list
          </button>
          {wallets.length > 0 ? wallets.map((item) => (
            <button key={item.name + ":" + item.features["starknet:walletApi"].id} type="button" onClick={() => void connect(item)} disabled={connecting || busy} className="flex h-11 w-full items-center justify-between rounded-xl border border-white/10 px-4 text-left text-sm font-medium text-[#F4F0E6] transition hover:border-[#D6B66C]/50 hover:bg-[#17263A]/5 disabled:opacity-50">
              <span>{item.name}</span>
              <span className="text-xs text-slate-400">{connectingWallet === item.name ? "Connecting..." : "Connect"}</span>
            </button>
          )) : (
            <p className="rounded-xl border border-dashed border-white/15 p-3 text-xs leading-5 text-slate-400">
              No compatible Starknet wallet detected. Install or unlock Ready, Braavos, or another Starknet wallet, then refresh this list.
            </p>
          )}
          <a href="https://www.starknet.io/wallets/" target="_blank" rel="noreferrer" className="block text-center text-xs text-slate-400 underline-offset-4 hover:text-[#E5C982] hover:underline">Find a Starknet wallet â†—</a>
        </div>
      )}
      {message && <p role="status" className="rounded-xl border border-white/10 bg-[#17263A]/[0.04] p-3 text-xs leading-5 text-slate-200">{message}</p>}
      {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-xs leading-5 text-red-300">{error}</p>}
    </div>
  );
}

