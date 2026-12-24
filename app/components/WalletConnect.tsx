"use client";

import { useState } from "react";
import { useWallet } from "./WalletProvider";
import AuthControl from "./AuthControl";
import type { WalletWithStarknetFeatures } from "@starknet-io/get-starknet-wallet-standard/features";

const WALLET_DIRECTORY = [
  { name: "Ready", description: "Browser and mobile wallet", keys: ["ready", "argent", "argentx"] },
  { name: "Braavos", description: "Starknet browser and mobile wallet", keys: ["braavos"] },
  { name: "Xverse", description: "Bitcoin and Starknet wallet", keys: ["xverse"] },
  { name: "Ledger", description: "Hardware wallet via a compatible wallet app", keys: ["ledger"] },
  { name: "MetaMask Snaps", description: "Starknet through MetaMask Snap", keys: ["metamask"] },
  { name: "Bitget Wallet", description: "Multi-chain wallet", keys: ["bitget"] },
  { name: "Coin98", description: "Multi-chain wallet", keys: ["coin98"] },
  { name: "zKey", description: "Social-login Starknet wallet", keys: ["zkey"] },
  { name: "Cartridge Controller", description: "Gaming-focused Starknet wallet", keys: ["cartridge"] },
];

const WALLET_DIRECTORY_URL = "https://www.starknet.io/wallets/";

function shortenAddress(address: string) {
  return address.length > 14
    ? `${address.slice(0, 8)}...${address.slice(-6)}`
    : address;
}

function matchesDirectoryWallet(
  wallet: WalletWithStarknetFeatures,
  keys: string[],
) {
  const walletApi = wallet.features["starknet:walletApi"];
  const identity = `${wallet.name} ${walletApi.id}`.toLowerCase();
  return keys.some((key) => identity.includes(key));
}

export default function WalletConnect({ cta = false }: { cta?: boolean }) {
  const {
    wallets,
    wallet,
    account,
    connecting,
    error,
    connectWallet,
    disconnectWallet,
    refreshWallets,
    clearError,
  } = useWallet();

  const [showWallets, setShowWallets] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [addressCopyState, setAddressCopyState] = useState<"idle" | "copied" | "error">("idle");

  async function copyWalletAddress() {
    if (!account?.address) return;
    try {
      await navigator.clipboard.writeText(account.address);
      setAddressCopyState("copied");
    } catch {
      setAddressCopyState("error");
    }
  }

  function openWalletSelector() {
    clearError();
    refreshWallets();
    setShowAccountMenu(false);
    // Always show the chooser. Never silently select the first discovered wallet:
    // the user must be able to choose the account/provider they intend to use.
    setShowWallets(true);
  }

  async function chooseWallet(selected: WalletWithStarknetFeatures) {
    try {
      await connectWallet(selected);
      setShowWallets(false);
      setShowAccountMenu(false);
    } catch {
      // The provider exposes the connection error.
    }
  }

  function chooseDirectoryWallet(keys: string[]) {
    const detected = wallets.find((item) =>
      matchesDirectoryWallet(item, keys),
    );

    if (detected) {
      void chooseWallet(detected);
    } else {
      window.open(WALLET_DIRECTORY_URL, "_blank", "noopener,noreferrer");
    }
  }

  return (
    <div className="kubofun-wallet-ui relative flex flex-col items-end gap-2">
      {cta && !(wallet && account) ? (
        <button type="button" onClick={() => { setShowAccountMenu(false); setShowWallets((open) => !open); }} className="kubo-primary-cta w-full rounded-xl px-4 py-4 text-sm font-semibold">
          {connecting ? "Connecting..." : "Connect wallet"}
        </button>
      ) : (
      <button
        type="button"
        onClick={() => {
          setShowWallets(false);
          setShowAccountMenu((open) => !open);
        }}
        aria-expanded={showAccountMenu}
        aria-haspopup="true"
        className="kubofun-wallet-trigger inline-flex h-10 max-w-[min(68vw,280px)] items-center gap-2 rounded-xl border border-[#A98743]/50 px-3 text-left text-xs transition hover:bg-[#C7A45A]/10"
      >
        {wallet && account ? (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#D6B66C]" />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{wallet.name} · {shortenAddress(account.address)}</span>
              <span className="block text-[10px] text-white/55">Wallet connected</span>
            </span>
          </>
        ) : (
          <span className="font-semibold">{connecting ? "Connecting..." : <><span className="sm:hidden">Wallet</span><span className="hidden sm:inline">Account &amp; wallet</span></>}</span>
        )}
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${showAccountMenu ? "rotate-180" : ""}`}>
          <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      )}

      {showAccountMenu && (
        <div className="kubofun-wallet-panel absolute right-0 top-12 z-[90] w-[min(88vw,280px)] overflow-hidden rounded-xl border border-[#A98743]/40 p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C5B88F]">Account & wallet</p>
            <button type="button" onClick={() => setShowAccountMenu(false)} aria-label="Close account menu" className="rounded-lg px-2 py-1 text-lg leading-none text-white/55 hover:bg-[#C7A45A]/10">×</button>
          </div>

          <AuthControl variant="dropdown" />

          <div className="my-3 border-t border-white/10" />

          {wallet && account ? (
            <>
              <div className="rounded-lg border border-white/10 bg-[#17263A]/[0.04] p-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">Wallet status</span>
                  <span className="rounded-full bg-[#C7A45A]/15 px-2 py-1 text-[10px] font-semibold text-[#F3E8D0]">Ready</span>
                </div>
                <p className="mt-1.5 text-xs font-semibold">{wallet.name}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate font-mono text-[11px] text-white/65" title={account.address}>{shortenAddress(account.address)}</p>
                  <button
                    type="button"
                    onClick={() => void copyWalletAddress()}
                    className="shrink-0 rounded-md border border-[#A98743]/40 px-2 py-1 text-[10px] font-semibold transition hover:bg-[#C7A45A]/10"
                    aria-label="Copy full wallet address"
                  >
                    {addressCopyState === "copied" ? "Copied" : "Copy address"}
                  </button>
                </div>
                {addressCopyState === "error" && (
                  <p className="mt-1 text-[10px] text-red-600" role="status">Could not copy. Please select the address manually.</p>
                )}
                <div className="mt-2 border-t border-white/10 pt-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-white/55">Network</p>
                  <p className="mt-1 truncate text-[11px] text-white/80" title={account.chains[0] ?? "Starknet"}>{account.chains[0] ?? "Starknet"}</p>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <a
                  href="/portfolio"
                  onClick={() => setShowAccountMenu(false)}
                  className="rounded-lg border border-[#A98743]/40 px-3 py-2.5 text-center text-xs font-semibold text-[#F3E8D0] transition hover:bg-[#C7A45A]/10"
                >
                  Portfolio
                </a>
                <a
                  href="/my-trades"
                  onClick={() => setShowAccountMenu(false)}
                  className="rounded-lg border border-[#A98743]/40 px-3 py-2.5 text-center text-xs font-semibold text-[#F3E8D0] transition hover:bg-[#C7A45A]/10"
                >
                  My Trades
                </a>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={openWalletSelector}
                  disabled={connecting}
                  className="rounded-lg border border-[#A98743]/40 px-2 py-2 text-[11px] font-semibold text-[#F3E8D0] transition hover:bg-[#C7A45A]/10 disabled:opacity-60"
                >
                  {connecting ? "Switching..." : "Switch wallet"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void disconnectWallet();
                    setShowAccountMenu(false);
                    setShowWallets(false);
                  }}
                  className="rounded-xl border border-[#A98743]/40 px-3 py-2.5 text-xs font-semibold text-white/65 transition hover:bg-[#C7A45A]/10"
                >
                  Disconnect
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={openWalletSelector}
              disabled={connecting}
              className="kubo-primary-cta w-full rounded-lg px-3 py-2.5 text-[11px] transition"
            >
              {connecting ? "Connecting..." : "Connect wallet"}
            </button>
          )}
        </div>
      )}

      {showWallets && (
        <div className="kubofun-wallet-panel kubofun-wallet-selector absolute right-0 top-12 z-[100] max-h-[min(75vh,560px)] w-[min(92vw,340px)] overflow-y-auto rounded-xl border border-[#A98743]/40 p-3 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#F3E8D0]">
              Choose a Starknet wallet
            </p>
            <button
              onClick={() => setShowWallets(false)}
              className="px-2 text-white/65 hover:text-[#F5F1E8]"
              aria-label="Close wallet selector"
            >
              ×
            </button>
          </div>

          <p className="mb-3 text-[11px] leading-5 text-[#F3E8D0]">
            Compatible installed wallets connect directly. Other options open
            the official Starknet wallet directory.
          </p>

          {wallets.length > 0 && (
            <div className="mb-3 space-y-1">
              <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#C5B88F]">
                Detected wallets — choose one
              </p>
              {wallets.map((detectedWallet, index) => {
                const isSelected = wallet?.features["starknet:walletApi"].id ===
                  detectedWallet.features["starknet:walletApi"].id;
                return (
                  <button
                    key={`${detectedWallet.name}-${detectedWallet.features["starknet:walletApi"].id}-${index}`}
                    type="button"
                    onClick={() => void chooseWallet(detectedWallet)}
                    disabled={connecting || isSelected}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#A98743]/40 bg-[#C7A45A]/[0.06] px-3 py-3 text-left transition hover:bg-[#C7A45A]/15 disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-[#F3E8D0]">
                        {detectedWallet.name}
                      </span>
                      <span className="block truncate text-[10px] text-white/55">
                        {detectedWallet.features["starknet:walletApi"].id}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] text-[#E4C47B]">
                      {isSelected ? "Connected" : "Select"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {WALLET_DIRECTORY.map((entry) => {
            const detected = wallets.find((item) =>
              matchesDirectoryWallet(item, entry.keys),
            );
            const selected = detected && wallet === detected;

            return (
              <button
                key={entry.name}
                onClick={() => chooseDirectoryWallet(entry.keys)}
                disabled={connecting || Boolean(selected)}
                className="mb-1 flex w-full items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-3 text-left transition hover:border-[#9CA3AF] hover:bg-[#C7A45A]/10 disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-[#F3E8D0]">{entry.name}</span>
                  <span className="block text-[10px] text-white/65">{entry.description}</span>
                </span>
                <span className="shrink-0 text-[10px] text-white/65">
                  {selected ? "Connected" : detected ? "Detected · Connect" : "View / install"}
                </span>
              </button>
            );
          })}

          <a
            href={WALLET_DIRECTORY_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-2 block rounded-lg px-3 py-2 text-center text-xs text-white/65 hover:text-[#E4C47B]"
          >
            Browse all Starknet wallets ↗
          </a>
        </div>
      )}

      {error && (
        <p className="max-w-72 text-right text-[11px] text-red-500">{error}</p>
      )}
    </div>
  );
}
