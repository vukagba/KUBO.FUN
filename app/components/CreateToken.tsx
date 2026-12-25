"use client";

import { useEffect, useRef, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { CallData, byteArray, uint256, walletV6, type TypedData } from "starknet";
import type { Call } from "@starknet-io/types-js";
import { useWallet } from "./WalletProvider";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";
import { isKuboQuoteAssetEnabled } from "@/lib/kubo/launch-config";

const NETWORK_CONFIG = KUBO_CHAIN_CONFIG.mainnet;
const NETWORK_LABEL = "Starknet Mainnet";
const EXPLORER = "https://voyager.online";
const FACTORY = process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS?.trim() || "";
const DIRECT_EKUBO_READY = process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_READY === "true";
const STRK = NETWORK_CONFIG.strk;
const LAUNCH_FEE = 50n * 10n ** 18n;
const FIXED_SUPPLY = "1,000,000,000";
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"];

type ImageFile = {
  file: File;
  preview: string;
};

const inputClass =
  "mt-2 w-full rounded-xl border border-white/15 bg-[#17263A] px-4 py-3 text-sm text-[#F4F0E6] outline-none transition placeholder:text-slate-400 focus:border-[#D8B66C] focus:ring-2 focus:ring-[#D8B66C]/20";

const labelClass = "block text-sm text-slate-200";

function createLaunchSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(31));
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value === 0n ? "0x1" : `0x${value.toString(16)}`;
}

function ImagePicker({
  title,
  description,
  image,
  onChange,
}: {
  title: string;
  description: string;
  image: ImageFile | null;
  onChange: (file: File | null) => void;
}) {
  return (
    <label className="group block cursor-pointer rounded-xl border border-dashed border-[#D8B66C]/40 bg-white/5 p-3 transition hover:border-[#D8B66C] hover:bg-white/5">
      <span className="block text-sm text-slate-100">{title}</span>
      <span className="mt-1 block text-xs text-slate-400">{description}</span>
      {image ? (
        <img
          src={image.preview}
          alt={`${title} preview`}
          className="mt-3 h-16 w-16 rounded-xl border border-white/15 object-cover"
        />
      ) : (
        <span className="mt-3 flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-xl border border-white/15 bg-[#17263A] text-xs text-slate-400 transition group-hover:border-[#D8B66C]/40">
          <span className="text-lg text-[#F4F0E6]">+</span>
          Choose image
        </span>
      )}
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(event) => {
          onChange(event.target.files?.[0] ?? null);
          event.target.value = "";
        }}
      />
    </label>
  );
}

export default function CreateToken() {
  const { wallet, wallets, account, connectWallet, refreshWallets } = useWallet();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [xUrl, setXUrl] = useState("");
  const [telegramUrl, setTelegramUrl] = useState("");
  const [quoteAsset, setQuoteAsset] = useState<"STRK" | "USDC">("STRK");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");
  const [launchedTokenAddress, setLaunchedTokenAddress] = useState("");
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryTokenAddress, setRecoveryTokenAddress] = useState("");
  const [recoveryTransactionHash, setRecoveryTransactionHash] = useState("");
  const [logo, setLogo] = useState<ImageFile | null>(null);
  const [imageError, setImageError] = useState("");
  const previewUrls = useRef<string[]>([]);

  useEffect(() => {
    const syncCreateToken = () => setOpen(window.location.hash === "#create-token");
    syncCreateToken();
    window.addEventListener("hashchange", syncCreateToken);
    return () => window.removeEventListener("hashchange", syncCreateToken);
  }, []);

  useEffect(() => {
    return () => {
      previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrls.current = [];
    };
  }, []);

  function createImage(file: File): ImageFile {
    const preview = URL.createObjectURL(file);
    previewUrls.current.push(preview);
    return { file, preview };
  }

  function chooseImage(file: File | null) {
    setImageError("");
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setImageError("Only PNG, JPG and WebP images are accepted.");
      return;
    }
    if (file.size === 0 || file.size > MAX_IMAGE_SIZE) {
      setImageError("The image must be between 1 byte and 8 MB.");
      return;
    }
    setLogo(createImage(file));
  }

  async function saveLaunchMetadata(tokenAddress: string, transactionHash: string) {
    if (!wallet || !account) {
      throw new Error("Reconnect your Starknet wallet to sign the initial token profile.");
    }

    const activeChain = account.chains?.[0]?.toLowerCase();
    if (activeChain !== "starknet:0x534e5f4d41494e") {
      throw new Error("Switch your wallet to Starknet Mainnet before signing the token profile.");
    }

    const challengeResponse = await fetch("/api/launchpad/metadata/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: account.address,
        chainId: "SN_MAIN",
        tokenAddress,
        transactionHash,
      }),
      cache: "no-store",
    });

    const challenge = await challengeResponse.json();

    if (!challengeResponse.ok || !challenge.typedData || !challenge.nonce) {
      throw new Error(
        challenge.error || "Could not prepare the creator profile signature.",
      );
    }

    const signature = await walletV6.signMessage(
      wallet as unknown as Parameters<typeof walletV6.signMessage>[0],
      challenge.typedData as TypedData,
    );

    const form = new FormData();
    form.append("mode", "creator");
    form.append("address", account.address);
    form.append("tokenAddress", tokenAddress);
    form.append("transactionHash", transactionHash);
    form.append("nonce", challenge.nonce);
    form.append("signature", JSON.stringify(signature));
    form.append("description", description.trim());
    form.append("websiteUrl", websiteUrl.trim());
    form.append("xUrl", xUrl.trim());
    form.append("telegramUrl", telegramUrl.trim());

    if (logo) {
      form.append("file", logo.file);
    }

    const response = await fetch("/api/launchpad/metadata", {
      method: "POST",
      body: form,
      cache: "no-store",
    });

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.error || "Token profile details could not be saved.");
    }
  }

  async function findLaunchedToken(transactionHash: string): Promise<string> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const response = await fetch("/api/launches", { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        const launch = data.launches?.find(
          (item: { transactionHash?: string; token: string }) =>
            item.transactionHash?.toLowerCase() === transactionHash.toLowerCase(),
        );
        if (launch?.token) return launch.token;
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    throw new Error(
      "The launch was submitted, but its factory event is not indexed yet. The logo has not been saved.",
    );
  }

  async function launchToken() {
    setError("");
    setTxHash("");
    setLaunchedTokenAddress("");
    setProfileSaved(false);
    setProfileSaving(false);

    if (!DIRECT_EKUBO_READY || !FACTORY) {
      setError("The direct-Ekubo factory has not passed compilation, security review and Mainnet readiness checks. No transaction was sent.");
      return;
    }

    if (!wallet) {
      if (wallets.length === 0) {
        refreshWallets();
        setError("No Starknet wallet detected. Install and unlock your wallet, then try again.");
        return;
      }
      try {
        await connectWallet(wallets[0]);
        setError("Wallet connected. Click Launch Token again to continue.");
      } catch (err) {
        setError(friendlyMessage(err, "Could not open your Starknet wallet."));
      }
      return;
    }

    if (!isKuboQuoteAssetEnabled(quoteAsset)) {
      setError(`${quoteAsset} launches are paused until their Mainnet price and route are verified. Choose native USDC for now.`);
      return;
    }

    if (!name.trim() || !symbol.trim()) {
      setError("Enter a token name and symbol.");
      return;
    }
    if (name.trim().length > 31 || symbol.trim().length > 10) {
      setError("Name must be 31 characters or fewer and symbol 10 or fewer.");
      return;
    }
    if (!/^[a-zA-Z0-9 ]+$/.test(name.trim()) || !/^[a-zA-Z0-9]+$/.test(symbol.trim())) {
      setError("Use letters and numbers for the name and symbol.");
      return;
    }

    const quoteAddress = quoteAsset === "STRK" ? NETWORK_CONFIG.strk : NETWORK_CONFIG.usdc;
    setLoading(true);

    try {
      const approval = CallData.compile([
        FACTORY,
        uint256.bnToUint256(LAUNCH_FEE),
      ]);
      const launchCalldata = CallData.compile([
        byteArray.byteArrayFromString(name.trim()),
        byteArray.byteArrayFromString(symbol.trim()),
        quoteAddress,
        createLaunchSalt(),
      ]);

      const calls: Call[] = [
        {
          contract_address: STRK,
          entry_point: "approve",
          calldata: approval,
        },
        {
          contract_address: FACTORY,
          entry_point: "launch",
          calldata: launchCalldata,
        },
      ];

      const hash = await submitWalletTransaction(wallet, calls);
      setTxHash(hash);

      try {
        const tokenAddress = await findLaunchedToken(hash);
        setLaunchedTokenAddress(tokenAddress);
        if (logo || description.trim() || websiteUrl.trim() || xUrl.trim() || telegramUrl.trim()) {
          setProfileSaving(true);
          try {
            await saveLaunchMetadata(tokenAddress, hash);
            setProfileSaved(true);
          } catch (profileError) {
            setError(profileError instanceof Error
              ? `Launch verified. Token profile saving needs attention: ${profileError.message}`
              : "Launch verified, but token profile saving failed.");
          } finally { setProfileSaving(false); }
        }
      } catch (indexError) {
        setError(indexError instanceof Error
          ? `Launch transaction submitted. Factory indexing needs attention: ${indexError.message}`
          : "Launch transaction submitted, but factory indexing needs attention.");
      }
    } catch (err) {
      setError(friendlyMessage(err, "Token launch failed.", true));
    } finally {
      setLoading(false);
    }
  }

  async function recoverExistingTokenProfile() {
    if (profileSaving) return;
    setError("");

    if (!/^0x[0-9a-fA-F]{1,64}$/.test(recoveryTokenAddress.trim())) {
      setError("Enter the existing token contract address.");
      return;
    }
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(recoveryTransactionHash.trim())) {
      setError("Enter the original launch transaction hash.");
      return;
    }
    if (!(logo || description.trim() || websiteUrl.trim() || xUrl.trim() || telegramUrl.trim())) {
      setError("Add at least one profile detail or a token logo before saving.");
      return;
    }

    if (!wallet || !account) {
      if (wallets.length === 0) {
        refreshWallets();
        setError("No Starknet wallet detected. Install and unlock your wallet, then try again.");
        return;
      }
      try {
        await connectWallet(wallets[0]);
        setError("Wallet connected. Click Save profile again to sign the request.");
      } catch (connectError) {
        setError(connectError instanceof Error ? connectError.message : "Could not connect your Starknet wallet.");
      }
      return;
    }

    setProfileSaving(true);
    try {
      await saveLaunchMetadata(recoveryTokenAddress.trim(), recoveryTransactionHash.trim());
      setProfileSaved(true);
      setError("");
    } catch (recoveryError) {
      setError(recoveryError instanceof Error ? recoveryError.message : "The existing token profile could not be saved.");
    } finally {
      setProfileSaving(false);
    }
  }

  async function retrySaveLaunchMetadata() {
    if (!launchedTokenAddress || !txHash || profileSaving) return;

    setProfileSaving(true);
    setError("");

    try {
      await saveLaunchMetadata(launchedTokenAddress, txHash);
      setProfileSaved(true);
      setError("");
    } catch (retryError) {
      setError(
        retryError instanceof Error
          ? `Launch is confirmed, but profile saving still needs attention: ${retryError.message}`
          : "The profile could not be saved. You can retry without launching another token.",
      );
    } finally {
      setProfileSaving(false);
    }
  }

  function openCreateToken() {
    setOpen(true);
    if (window.location.hash !== "#create-token") {
      window.location.hash = "create-token";
    }
  }

  function closeCreateToken() {
    setOpen(false);
    if (window.location.hash === "#create-token") {
      window.location.hash = "";
    }
  }

  return (
    <>
      <button
        id="open-create-token-modal"
        type="button"
        onClick={openCreateToken}
        className="kubo-primary-cta rounded-xl px-6 py-3 text-sm transition"
      >
        <span className="mr-2 text-[#F4F0E6]">+</span>
        Create a token
      </button>

      {open && (
        <div
          className="kubofun-create-modal-backdrop fixed inset-0 z-[75] flex items-center justify-center overflow-y-auto bg-[#07111F]/90 p-3 backdrop-blur-sm sm:p-6"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !loading) closeCreateToken();
          }}
        >
          <div className="kubofun-create-modal my-auto flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#D8B66C]/40 bg-[#142238] shadow-[0_24px_90px_rgba(0,0,0,0.18)]">
            <div className="flex items-center justify-between border-b border-white/15 px-5 py-5 sm:px-7">
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#D8B66C]">
                  {NETWORK_LABEL}
                </p>
                <h2 className="mt-1 text-xl font-normal tracking-tight text-[#F4F0E6]">
                  Create your token
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !loading && closeCreateToken()}
                disabled={loading}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-xl text-slate-400 transition hover:border-[#D8B66C] hover:text-[#F4F0E6] disabled:opacity-40"
                aria-label="Close"
              >
                ×
              </button>
            </div>

            {txHash && !recoveryMode ? (
              <div className="space-y-5 overflow-y-auto p-6 sm:p-8">
                <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#D8B66C]/40 bg-white/5 text-xl text-[#D8B66C]">
                  ✓
                </div>
                <div>
                  <h3 className="text-lg font-normal text-[#F4F0E6]">Transaction submitted</h3>
                  <p className="mt-2 text-sm text-slate-400">
                    Your launch transaction was submitted to {NETWORK_LABEL}. Wait for confirmation before sharing your token.
                  </p>
                </div>
                {error && <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-200">{error}</p>}
                {profileSaved && <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm text-emerald-200">Token profile saved and verified.</p>}
                {launchedTokenAddress && !profileSaved && (logo || description.trim() || websiteUrl.trim() || xUrl.trim() || telegramUrl.trim()) && (
                  <button type="button" onClick={retrySaveLaunchMetadata} disabled={profileSaving} className="w-full rounded-xl border border-[#D8B66C] bg-white/5 py-3 text-sm text-[#E5C47D] transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50">
                    {profileSaving ? "Saving and verifying profile…" : "Retry profile save"}
                  </button>
                )}
                <a
                  href={`${EXPLORER}/tx/${txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="block break-all rounded-xl border border-white/15 bg-white/5 p-4 text-sm text-[#E5C47D] underline decoration-[#d8c79f] underline-offset-4"
                >
                  View transaction on Voyager
                </a>
                <button
                  type="button"
                  onClick={() => {
                    closeCreateToken();
                    setTxHash("");
                  }}
                  className="w-full rounded-xl border border-[#D8B66C] bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16] py-3 text-sm text-[#101A2A] transition hover:bg-[#E6C982]"
                >
                  Close
                </button>
              </div>
            ) : recoveryMode ? (
              <div className="space-y-5 overflow-y-auto px-5 py-6 sm:px-7">
                <div>
                  <h3 className="text-lg font-normal text-[#F4F0E6]">Recover an existing token profile</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-400">
                    Save the missing profile for a token that is already launched. The original Mainnet launch will be checked. Your creator wallet will only sign a message. This does not launch a token or spend funds.
                  </p>
                </div>

                {profileSaved ? (
                  <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm text-emerald-200">
                    Token profile saved and verified.
                  </p>
                ) : (
                  <>
                    <label className={labelClass}>
                      Existing token address
                      <input value={recoveryTokenAddress} onChange={(event) => setRecoveryTokenAddress(event.target.value)} className={inputClass} spellCheck={false} />
                    </label>
                    <label className={labelClass}>
                      Original launch transaction hash
                      <input value={recoveryTransactionHash} onChange={(event) => setRecoveryTransactionHash(event.target.value)} className={inputClass} spellCheck={false} />
                    </label>
                    <label className={labelClass}>
                      Description
                      <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} rows={3} placeholder="Describe your token" className={inputClass} />
                    </label>
                    <label className={labelClass}>
                      Website URL
                      <input type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} maxLength={200} placeholder="https://example.com" className={inputClass} />
                    </label>
                    <label className={labelClass}>
                      X URL
                      <input type="url" value={xUrl} onChange={(event) => setXUrl(event.target.value)} maxLength={200} placeholder="https://x.com/yourproject" className={inputClass} />
                    </label>
                    <label className={labelClass}>
                      Telegram URL
                      <input type="url" value={telegramUrl} onChange={(event) => setTelegramUrl(event.target.value)} maxLength={200} placeholder="https://t.me/yourproject" className={inputClass} />
                    </label>
                    <ImagePicker
                      title="Token logo"
                      description="PNG, JPG or WebP · Up to 8 MB"
                      image={logo}
                      onChange={chooseImage}
                    />
                    {imageError && <p className="text-sm text-red-600">{imageError}</p>}
                    <p className="text-xs leading-5 text-slate-400">
                      This only saves the first profile. It cannot overwrite an existing profile.
                    </p>
                  </>
                )}

                {error && <p className="break-words rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

                {!profileSaved && (
                  <button type="button" onClick={recoverExistingTokenProfile} disabled={profileSaving} className="kubo-primary-cta w-full rounded-xl py-4 text-sm transition disabled:cursor-not-allowed disabled:opacity-50">
                    {profileSaving ? "Verifying launch and saving profile…" : "Save existing token profile"}
                  </button>
                )}

                <button type="button" onClick={() => { setRecoveryMode(false); setProfileSaved(false); setError(""); }} className="w-full rounded-xl border border-white/15 py-3 text-sm text-slate-300 hover:border-[#D8B66C]">
                  Back to token launch
                </button>
              </div>
            ) : (
            ) : (
              <div className="space-y-7 overflow-y-auto px-5 py-6 sm:px-7">
                <button type="button" onClick={() => { setRecoveryMode(true); setError(""); setProfileSaved(false); }} className="w-full rounded-xl border border-[#D8B66C]/50 bg-white/5 px-4 py-3 text-left text-sm text-[#E5C47D] transition hover:bg-white/10">Already launched a token? <span className="font-medium">Recover its missing profile →</span></button>
                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">01</span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">Token identity</h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>

                  <label className={labelClass}>
                    Token name
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      maxLength={31}
                      placeholder="My Token"
                      className={inputClass}
                    />
                    <span className="mt-1 block text-right text-[11px] text-slate-400">{name.length}/31</span>
                  </label>

                  <label className={labelClass}>
                    Token symbol
                    <input
                      value={symbol}
                      onChange={(event) => setSymbol(event.target.value)}
                      maxLength={10}
                      placeholder="MTK"
                      className={inputClass}
                    />
                    <span className="mt-1 block text-xs text-slate-400">Up to 10 letters or numbers.</span>
                  </label>

                  <label className={labelClass}>
                    Description
                    <textarea
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      maxLength={500}
                      rows={3}
                      placeholder="Describe your token"
                      className={inputClass}
                    />
                    <span className="mt-1 block text-right text-[11px] text-slate-400">{description.length}/500</span>
                  </label>

                  <label className={labelClass}>
                    Website URL
                    <input
                      type="url"
                      value={websiteUrl}
                      onChange={(event) => setWebsiteUrl(event.target.value)}
                      maxLength={200}
                      placeholder="https://example.com"
                      className={inputClass}
                    />
                  </label>

                  <label className={labelClass}>
                    X URL
                    <input
                      type="url"
                      value={xUrl}
                      onChange={(event) => setXUrl(event.target.value)}
                      maxLength={200}
                      placeholder="https://x.com/yourproject"
                      className={inputClass}
                    />
                  </label>

                  <label className={labelClass}>
                    Telegram URL
                    <input
                      type="url"
                      value={telegramUrl}
                      onChange={(event) => setTelegramUrl(event.target.value)}
                      maxLength={200}
                      placeholder="https://t.me/yourproject"
                      className={inputClass}
                    />
                  </label>

                  <ImagePicker
                    title="Token logo"
                    description="PNG, JPG or WebP · Up to 8 MB"
                    image={logo}
                    onChange={chooseImage}
                  />
                  {imageError && <p className="text-sm text-red-600">{imageError}</p>}
                  <p className="text-xs leading-5 text-slate-400">
                    The logo is saved to your token profile after the launch event is indexed.
                  </p>
                </section>

                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">02</span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">Fee split</h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>

                  <div className="rounded-2xl border border-[#D8B66C]/30 bg-[#0D1929] p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-[#F4F0E6]">Fixed trading fee</p>
                        <p className="mt-1 text-xs leading-5 text-slate-400">
                          Every swap pays a 1% pool fee. This is fixed by the current KuboFun contract.
                        </p>
                      </div>
                      <span className="rounded-full border border-[#D8B66C]/40 px-3 py-1 text-sm font-semibold text-[#E5C47D]">
                        1%
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <p className="text-lg font-semibold text-[#F4F0E6]">20%</p>
                        <p className="mt-1 text-[11px] text-slate-400">Ekubo</p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <p className="text-lg font-semibold text-[#F4F0E6]">40%</p>
                        <p className="mt-1 text-[11px] text-slate-400">KuboFun treasury</p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <p className="text-lg font-semibold text-[#F4F0E6]">40%</p>
                        <p className="mt-1 text-[11px] text-slate-400">Creator side</p>
                      </div>
                    </div>

                    <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                      <p className="text-xs font-medium text-slate-200">Creator-side split</p>
                      <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                        <div>
                          <p className="text-base font-semibold text-[#F4F0E6]">100%</p>
                          <p className="text-[11px] text-slate-400">Creator wallet</p>
                        </div>
                        <div>
                          <p className="text-base font-semibold text-[#F4F0E6]">0%</p>
                          <p className="text-[11px] text-slate-400">Holders</p>
                        </div>
                        <div>
                          <p className="text-base font-semibold text-[#F4F0E6]">0%</p>
                          <p className="text-[11px] text-slate-400">Burn / buyback</p>
                        </div>
                      </div>
                      <p className="mt-3 text-xs leading-5 text-slate-400">
                        These are the current default settings. After launch, the token creator can change this split from the token page. Holder rewards need the creator to assign holder amounts.
                      </p>
                    </div>

                    <div className="mt-4 rounded-xl bg-[#D8B66C]/10 p-3">
                      <p className="text-xs font-medium text-[#E5C47D]">Fee example</p>
                      <p className="mt-1 text-xs leading-5 text-slate-300">
                        On a 1,000 STRK trade, a 1% fee is 10 STRK: 2 STRK to Ekubo, 4 STRK to the KuboFun treasury and 4 STRK to the creator side. With the default split, the creator wallet receives all 4 STRK.
                      </p>
                    </div>
                  </div>
                </section>

                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">03</span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">Launch settings</h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>

                  <div>
                  <div className="space-y-3">
                    <p className={labelClass}>Choose your launch pair</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <button
                        type="button"
                        onClick={() => setQuoteAsset("STRK")}
                        disabled={!isKuboQuoteAssetEnabled("STRK")}
                        aria-pressed={quoteAsset === "STRK"}
                        className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition ${
                          quoteAsset === "STRK"
                            ? "border-[#D8B66C] bg-[#D8B66C]/10 ring-1 ring-[#D8B66C]/40"
                            : "border-white/15 bg-white/[0.03] hover:border-white/30"
                        } disabled:cursor-not-allowed disabled:opacity-40`}
                      >
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1">
                          <img src="/tokens/strk.png" alt="STRK logo" className="h-full w-full rounded-full object-contain" />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium text-[#F4F0E6]">STRK</span>
                          <span className="mt-1 block text-xs text-slate-400">Starknet</span>
                        </span>
                        {quoteAsset === "STRK" && <span className="ml-auto text-[#E5C47D]">✓</span>}
                      </button>

                      <button
                        type="button"
                        onClick={() => setQuoteAsset("USDC")}
                        disabled={!isKuboQuoteAssetEnabled("USDC")}
                        aria-pressed={quoteAsset === "USDC"}
                        className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition ${
                          quoteAsset === "USDC"
                            ? "border-[#D8B66C] bg-[#D8B66C]/10 ring-1 ring-[#D8B66C]/40"
                            : "border-white/15 bg-white/[0.03] hover:border-white/30"
                        } disabled:cursor-not-allowed disabled:opacity-40`}
                      >
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1">
                          <img src="/tokens/usdc.png" alt="USDC logo" className="h-full w-full rounded-full object-contain" />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium text-[#F4F0E6]">USDC</span>
                          <span className="mt-1 block text-xs text-slate-400">Native USDC</span>
                        </span>
                        {quoteAsset === "USDC" && <span className="ml-auto text-[#E5C47D]">✓</span>}
                      </button>

                      <div
                        aria-disabled="true"
                        className="flex cursor-not-allowed items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4 opacity-50"
                      >
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1">
                          <img src="/tokens/sol.png" alt="Solana logo" className="h-full w-full rounded-full object-contain" />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium text-[#F4F0E6]">SOL</span>
                          <span className="mt-1 block text-xs text-slate-400">Coming soon</span>
                        </span>
                      </div>
                    </div>
                  </div>
                    <p className="mt-2 text-xs text-slate-400">
                      STRK and native USDC launches use fixed quote-denominated opening values. The optional USD oracle never gates launches. SOL remains disabled until its Starknet token and Ekubo route are verified.
                    </p>
                    <p className="mt-2 text-xs leading-5 text-slate-300">
                      STRK launch valuation: 50,000 STRK. USDC launch valuation: 2,300 USDC, using the 19 Dec 2026 reference rate of $0.046 per STRK.
                    </p>
                  </div>

                  <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                    <p className="text-sm text-slate-100">Fixed launch configuration</p>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <p className="text-xs text-slate-400">Total supply</p>
                        <p className="mt-1 text-[#F4F0E6]">1,000,000,000</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Opening market cap</p>
                        <p className="mt-1 text-[#F4F0E6]">{quoteAsset === "STRK" ? "50,000 STRK" : "2,300 USDC"}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Opening token price</p>
                        <p className="mt-1 text-[#F4F0E6]">{quoteAsset === "STRK" ? "0.00005 STRK" : "0.0000023 USDC"}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Quote capital at launch</p>
                        <p className="mt-1 text-[#F4F0E6]">$0</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Initial token allocation</p>
                        <p className="mt-1 text-[#F4F0E6]">100% target · 95% minimum</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Ekubo pool fee</p>
                        <p className="mt-1 text-[#F4F0E6]">1% · 40/40/20</p>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs leading-5 text-slate-400">
                    KuboFun and the creator deposit no STRK or USDC. The token-only concentrated position starts at the selected fixed quote-asset valuation; buyers bring the quote asset when they trade.
                  </p>
                  <p className="text-xs leading-5 text-slate-400">
                    Creator first buy is not available yet.
                  </p>
                </section>

                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">04</span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">Review launch</h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>
                  <div className="overflow-hidden rounded-2xl border border-white/15 bg-white/5">
                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Network</span>
                      <span className="text-slate-100">{NETWORK_LABEL}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Launch pair</span>
                      <span className="text-slate-100">Token / {quoteAsset}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Total supply</span>
                      <span className="text-slate-100">{FIXED_SUPPLY}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Launch fee</span>
                      <span className="text-slate-100">50 STRK</span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-sm">
                      <span className="text-slate-400">Creator / KuboFun / Ekubo</span>
                      <span className="text-slate-100">40% / 40% / 20%</span>
                    </div>
                  </div>
                </section>

                {error && (
                  <p className="break-words rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                    {error}
                  </p>
                )}

                {!DIRECT_EKUBO_READY || !FACTORY ? (
                  <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm leading-5 text-amber-100">
                    Launching stays disabled until the factory is compiled, independently reviewed and explicitly approved for Mainnet. No transaction will be sent yet.
                  </p>
                ) : null}

                <button
                  type="button"
                  onClick={launchToken}
                  disabled={loading || !DIRECT_EKUBO_READY || !FACTORY}
                  className="kubo-primary-cta w-full rounded-xl py-4 text-sm transition disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? "Submitting launch…" : DIRECT_EKUBO_READY && FACTORY ? "Launch token · 50 STRK" : "Direct Ekubo launch coming soon"}
                </button>

                <p className="pb-1 text-center text-xs leading-5 text-slate-400">
                  The 50 STRK creation fee is separate from liquidity. No quote-token deposit is required from you or KuboFun.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
