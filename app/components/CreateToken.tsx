"use client";

import { useEffect, useRef, useState } from "react";
import { CallData, byteArray, uint256 } from "starknet";
import type { Call } from "@starknet-io/types-js";
import { useWallet } from "./WalletProvider";
import { submitWalletTransaction } from "@/lib/starknet/wallet-transactions";

const FACTORY = process.env.NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS?.trim() || "";
const KUBO_DIRECT_EKUBO_READY = false;
const CREATOR_FIRST_BUY_ENABLED = process.env.NEXT_PUBLIC_CREATOR_FIRST_BUY_ENABLED === "true";
const MAX_FIRST_BUY = 10n ** 38n;
const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const LAUNCH_FEE = 50n * 10n ** 18n;
const TOKEN_DECIMALS = 10n ** 18n;
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"];

function parseStrkAmount(value: string): bigint | null {
  const normalized = value.trim();
  if (!/^\d+(\.\d{0,18})?$/.test(normalized)) return null;

  const [whole, fraction = ""] = normalized.split(".");
  try {
    return BigInt(whole) * TOKEN_DECIMALS +
      BigInt((fraction + "0".repeat(18)).slice(0, 18));
  } catch {
    return null;
  }
}

function formatStrkAmount(amount: bigint): string {
  const whole = amount / TOKEN_DECIMALS;
  const fraction = (amount % TOKEN_DECIMALS)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

type ImageFile = {
  file: File;
  preview: string;
};

const inputClass =
  "mt-2 w-full rounded-xl border border-white/15 bg-[#17263A] px-4 py-3 text-sm text-[#F4F0E6] outline-none transition placeholder:text-slate-400 focus:border-[#D8B66C] focus:ring-2 focus:ring-[#D8B66C]/20";

const labelClass = "block text-sm text-slate-200";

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
  const { wallet, wallets, connectWallet, refreshWallets } = useWallet();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [supply, setSupply] = useState("1000000000");
  const [fee, setFee] = useState("1");
  const [firstBuyStrk, setFirstBuyStrk] = useState("0");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");

  const [logo, setLogo] = useState<ImageFile | null>(null);
  const [imageError, setImageError] = useState("");

  const previewUrls = useRef<string[]>([]);
  useEffect(() => {
    const syncCreateToken = () => {
      setOpen(window.location.hash === "#create-token");
    };

    syncCreateToken();
    window.addEventListener("hashchange", syncCreateToken);

    return () => {
      window.removeEventListener("hashchange", syncCreateToken);
    };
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

  function validateImage(file: File): string | null {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      return "Only PNG, JPG and WebP images are accepted.";
    }

    if (file.size === 0 || file.size > MAX_IMAGE_SIZE) {
      return "Each image must be between 1 byte and 8 MB.";
    }

    return null;
  }

  function chooseImage(
    file: File | null,
    setter: (image: ImageFile | null) => void,
  ) {
    setImageError("");

    if (!file) return;

    const validationError = validateImage(file);

    if (validationError) {
      setImageError(validationError);
      return;
    }

    setter(createImage(file));
  }



  async function uploadImage(image: ImageFile, folder: string): Promise<string> {
    const form = new FormData();
    form.append("file", image.file);
    form.append("folder", folder);

    const response = await fetch("/api/upload", {
      method: "POST",
      body: form,
    });
    const data = await response.json();

    if (!response.ok || !data.url) {
      throw new Error(data.error || `Could not upload ${folder} image.`);
    }

    return data.url;
  }

  async function saveLaunchImages(tokenAddress: string) {
    if (!logo) return;

    const logoUrl = await uploadImage(logo, "logos");

    const response = await fetch("/api/launchpad/metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tokenAddress,
        logoUrl,
      }),
    });

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.error || "Logo uploaded, but metadata could not be saved.");
    }
  }

  async function findLaunchedToken(transactionHash: string): Promise<string> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const response = await fetch("/api/launches", { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        const launch = data.launches?.find(
          (item: { transactionHash?: string; token: string }) =>
            item.transactionHash?.toLowerCase() === transactionHash.toLowerCase()
        );

        if (launch?.token) return launch.token;
      }

      await new Promise((resolve) => setTimeout(resolve, 3000));
    }

    throw new Error(
      "Your launch was submitted, but its Factory event is not indexed yet. Your images have not been saved. You can retry after the launch appears in Discover."
    );
  }

  async function launchToken() {
    setError("");
    setTxHash("");

    if (!KUBO_DIRECT_EKUBO_READY || !FACTORY) {
      setError("Kubo's direct-Ekubo factory is not ready. The legacy bonding-curve factory has been disabled; no transaction was sent.");
      return;
    }

    if (!wallet) {
      if (wallets.length === 0) {
        refreshWallets();
        setError("No Starknet wallet detected. Please make sure your wallet extension is installed and unlocked, then click Launch Token again.");
        return;
      }

      try {
        setError("");
        await connectWallet(wallets[0]);
        setError("Wallet connected. Click Launch Token again to submit your token launch.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not open your Starknet wallet.");
      }
      return;
    }

    if (!name.trim() || !symbol.trim()) {
      setError("Enter a token name and symbol.");
      return;
    }

    if (name.length > 31 || symbol.length > 10) {
      setError("Name must be 31 characters or fewer and symbol 10 or fewer.");
      return;
    }

    if (!/^[a-zA-Z0-9 ]+$/.test(name) || !/^[a-zA-Z0-9]+$/.test(symbol)) {
      setError("Use letters and numbers for the name and symbol.");
      return;
    }

    if (!/^[1-9]\d*$/.test(supply)) {
      setError("Enter a valid whole-token supply.");
      return;
    }

    const totalSupply = BigInt(supply) * TOKEN_DECIMALS;

    if (totalSupply > (1n << 128n) - 1n) {
      setError("Token supply is too large.");
      return;
    }

    const feePercent = BigInt(fee);

    if (feePercent < 1n || feePercent > 10n) {
      setError("Swap fee must be between 1% and 10%.");
      return;
    }

    const firstBuyAmount = parseStrkAmount(firstBuyStrk);

    if (firstBuyAmount === null) {
      setError("Enter a valid STRK amount with no more than 18 decimal places.");
      return;
    }

    if (firstBuyAmount > MAX_FIRST_BUY) {
      setError("Creator First Buy amount exceeds the contract limit.");
      return;
    }

    if (firstBuyAmount > 0n && !CREATOR_FIRST_BUY_ENABLED) {
      setError("Creator First Buy will be available after the updated launch contract is deployed. You can still launch normally with 0 STRK.");
      return;
    }

    const totalApproval = LAUNCH_FEE + firstBuyAmount;

    setLoading(true);

    try {
      const approval = CallData.compile([
        FACTORY,
        uint256.bnToUint256(totalApproval),
      ]);

      const launchArguments = [
        byteArray.byteArrayFromString(name.trim()),
        byteArray.byteArrayFromString(symbol.trim()),
        uint256.bnToUint256(totalSupply),
        uint256.bnToUint256(feePercent),
      ];

      if (CREATOR_FIRST_BUY_ENABLED) {
        launchArguments.push(uint256.bnToUint256(firstBuyAmount));
      }

      const launchCalldata = CallData.compile(launchArguments);

      const calls: Call[] = [
        {
          contract_address: STRK,
          entry_point: "approve",
          calldata: approval,
        },
        {
          contract_address: FACTORY,
          entry_point: "launch_token",
          calldata: launchCalldata,
        },
      ];

      const hash = await submitWalletTransaction(wallet, calls);
      setTxHash(hash);

      if (logo) {
        try {
          const tokenAddress = await findLaunchedToken(hash);
          await saveLaunchImages(tokenAddress);
        } catch (mediaError) {
          setError(
            mediaError instanceof Error
              ? `Launch submitted successfully. Image saving needs attention: ${mediaError.message}`
              : "Launch submitted successfully, but image saving failed."
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Token launch failed.");
    } finally {
      setLoading(false);
    }
  }

  function openCreateToken() {
    setOpen(true);
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#create-token`,
    );
  }

  function closeCreateToken() {
    setOpen(false);

    if (window.location.hash === "#create-token") {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }

  const selectedSupply = (value: string) => setSupply(value);

  return (
    <>
      <button
        id="open-create-token-modal"
        type="button"
        onClick={openCreateToken}
        className="stark-primary-cta rounded-xl px-6 py-3 text-sm transition"
      >
        <span className="mr-2 text-[#F4F0E6]">+</span>
        Create a token
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[75] md:left-[48px] flex items-center justify-center overflow-y-auto bg-[#07111F]/90 p-3 backdrop-blur-sm sm:p-6"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !loading) {
              closeCreateToken();
            }
          }}
        >
          <div className="my-auto flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#D8B66C]/40 bg-[#142238] shadow-[0_24px_90px_rgba(0,0,0,0.18)]">
            <div className="flex items-center justify-between border-b border-white/15 px-5 py-5 sm:px-7">
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#D8B66C]">
                  Starknet · Mainnet
                </p>
                <h2 className="mt-1 text-xl font-normal tracking-tight text-[#F4F0E6]">
                  Create your token
                </h2>
              </div>

              <button
                type="button"
                onClick={() => !loading && setOpen(false)}
                disabled={loading}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-xl text-slate-400 transition hover:border-[#D8B66C] hover:text-[#F4F0E6] disabled:opacity-40"
                aria-label="Close"
              >
                ×
              </button>
            </div>

            {txHash ? (
              <div className="space-y-5 overflow-y-auto p-6 sm:p-8">
                <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#D8B66C]/40 bg-white/5 text-xl text-[#D8B66C]">
                  ✓
                </div>

                <div>
                  <h3 className="text-lg font-normal text-[#F4F0E6]">
                    Transaction submitted
                  </h3>
                  <p className="mt-2 text-sm text-slate-400">
                    Your launch transaction has been submitted to Starknet.
                    Wait for confirmation before sharing your token.
                  </p>
                </div>

                <a
                  href={`https://voyager.online/tx/${txHash}`}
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
            ) : (
              <div className="space-y-7 overflow-y-auto px-5 py-6 sm:px-7">
                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">
                      01
                    </span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">
                      Token identity
                    </h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>

                  <label className={labelClass}>
                    Token name
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={31}
                      placeholder="My Token"
                      className={inputClass}
                    />
                    <span className="mt-1 block text-right text-[11px] text-slate-400">
                      {name.length}/31
                    </span>
                  </label>

                  <label className={labelClass}>
                    Token symbol
                    <input
                      value={symbol}
                      onChange={(e) => setSymbol(e.target.value)}
                      maxLength={10}
                      placeholder="MTK"
                      className={inputClass}
                    />
                    <span className="mt-1 block text-xs text-slate-400">
                      Up to 10 letters or numbers.
                    </span>
                  </label>

                  <div>
                    <ImagePicker
                      title="Token logo"
                      description="PNG, JPG or WebP · Up to 8 MB"
                      image={logo}
                      onChange={(file) => chooseImage(file, setLogo)}
                    />
                  </div>

                  {imageError && (
                    <p className="text-sm text-red-600">{imageError}</p>
                  )}

                  <p className="text-xs leading-5 text-[#8b7650]">
                    Images are uploaded and saved to your token profile after launch confirmation.
                  </p>
                </section>

                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">
                      02
                    </span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">
                      Market
                    </h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>

                  <div>
                    <label className={labelClass}>
                      Total token supply
                      <input
                        value={supply}
                        onChange={(e) => setSupply(e.target.value)}
                        inputMode="numeric"
                        placeholder="1000000000"
                        className={inputClass}
                      />
                    </label>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {[
                        { label: "1B", value: "1000000000" },
                      ].map((preset) => (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => selectedSupply(preset.value)}
                          className={`rounded-lg border px-4 py-2 text-xs transition ${
                            supply === preset.value
                              ? "border-[#D8B66C] bg-[#22344A] text-[#F4F0E6]"
                              : "border-white/15 bg-[#17263A] text-slate-400 hover:border-[#D8B66C]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <p className="mt-2 text-xs text-slate-400">
                      Whole tokens. 18 decimals are applied automatically.
                    </p>
                  </div>

                  <label className={labelClass}>
                    Buy and sell fee
                    <select
                      value={fee}
                      onChange={(e) => setFee(e.target.value)}
                      className={inputClass}
                    >
                      {Array.from({ length: 10 }, (_, i) => (
                        <option key={i + 1} value={String(i + 1)}>
                          {i + 1}%
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm text-slate-100">Creator First Buy</p>
                        <p className="mt-1 text-xs text-slate-400">
                          Optional. Choose how much STRK you want to buy at launch.
                        </p>
                      </div>
                      <span className="rounded-full border border-white/15 px-3 py-1 text-[11px] text-slate-400">
                        Optional
                      </span>
                    </div>

                    <label className={`${labelClass} mt-3`}>
                      First buy amount
                      <div className="relative">
                        <input
                          value={firstBuyStrk}
                          onChange={(e) => setFirstBuyStrk(e.target.value)}
                          inputMode="decimal"
                          placeholder="0"
                          className={`${inputClass} pr-16`}
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                          STRK
                        </span>
                      </div>
                    </label>

                    {!CREATOR_FIRST_BUY_ENABLED && (
                      <p className="mt-2 text-xs leading-5 text-slate-400">
                        The option is being prepared. First Buy transactions will activate after the updated launch contract is deployed. Leaving this at zero keeps normal launches available.
                      </p>
                    )}
                  </div>
                </section>

                <section className="space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-xs tracking-[0.18em] text-[#D8B66C]">
                      03
                    </span>
                    <h3 className="text-base font-normal text-[#F4F0E6]">
                      Review launch
                    </h3>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-white/15 bg-white/5">
                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Network</span>
                      <span className="text-slate-100">Starknet Mainnet</span>
                    </div>

                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Launch pair</span>
                      <span className="text-slate-100">Token / STRK</span>
                    </div>

                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Total supply</span>
                      <span className="text-slate-100">
                        {Number(supply || 0).toLocaleString("en-US")}
                      </span>
                    </div>

                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Launch fee</span>
                      <span className="text-slate-100">50 STRK</span>
                    </div>

                    <div className="flex items-center justify-between border-b border-white/15 px-4 py-3 text-sm">
                      <span className="text-slate-400">Creator First Buy</span>
                      <span className="text-slate-100">
                        {parseStrkAmount(firstBuyStrk) === null
                          ? "Invalid amount"
                          : `${formatStrkAmount(parseStrkAmount(firstBuyStrk)!)} STRK`}
                      </span>
                    </div>

                    <div className="flex items-center justify-between px-4 py-3 text-sm">
                      <span className="text-slate-400">Total STRK required</span>
                      <span className="font-medium text-[#F4F0E6]">
                        {parseStrkAmount(firstBuyStrk) === null
                          ? "—"
                          : `${formatStrkAmount(LAUNCH_FEE + parseStrkAmount(firstBuyStrk)!)} STRK`}
                      </span>
                    </div>
                  </div>
                </section>

                {error && (
                  <p className="break-words rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                    {error}
                  </p>
                )}

                <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm leading-5 text-amber-100">
                  Direct Ekubo launch contracts are being implemented. The old bonding-curve factory is disabled, so launching is temporarily unavailable and no transaction can be submitted.
                </p>

                <button
                  type="button"
                  onClick={launchToken}
                  disabled={true}
                  className="stark-primary-cta w-full cursor-not-allowed rounded-xl py-4 text-sm opacity-50 transition"
                >
                  Direct Ekubo launch coming soon
                </button>

                <p className="pb-1 text-center text-xs leading-5 text-slate-400">
                  The form will be re-enabled after the new factory, pool initialization, and custody verification are complete.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
