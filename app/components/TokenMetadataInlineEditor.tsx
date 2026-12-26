"use client";

import { useEffect, useState } from "react";
import { walletV6, type TypedData } from "starknet";
import { useWallet } from "@/app/components/WalletProvider";

type Profile = {
  logo_url?: string | null;
  description?: string | null;
  website_url?: string | null;
  x_url?: string | null;
  telegram_url?: string | null;
};

type FieldKey = "logo_url" | "description" | "website_url" | "x_url" | "telegram_url";
type Field = { key: FieldKey; label: string; formKey: string; multiline?: boolean; image?: boolean };

const fields: Field[] = [
  { key: "logo_url", label: "Token logo", formKey: "file", image: true },
  { key: "description", label: "Description", formKey: "description", multiline: true },
  { key: "website_url", label: "Website", formKey: "websiteUrl" },
  { key: "x_url", label: "X account", formKey: "xUrl" },
  { key: "telegram_url", label: "Telegram", formKey: "telegramUrl" },
];

export default function TokenMetadataInlineEditor({
  tokenAddress,
  profile,
  onSaved,
  creatorAddress,
  transactionHash,
}: {
  tokenAddress: string;
  profile: Profile;
  creatorAddress?: string;
  transactionHash?: string;
  onSaved: (next: Profile) => void;
}) {
  const { wallet, wallets, account, connectWallet, refreshWallets } = useWallet();
  const [canEdit, setCanEdit] = useState(false);
  const [savedProfile, setSavedProfile] = useState<Profile>(profile);
  const [connecting, setConnecting] = useState(false);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [value, setValue] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/launchpad/metadata?tokenAddress=${encodeURIComponent(tokenAddress)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (active) {
          setCanEdit(Boolean(data?.success && data?.canEdit));
          setSavedProfile(data?.metadata ?? {});
        }
      })
      .catch(() => {
        if (active) setCanEdit(false);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => { active = false; };
  }, [tokenAddress]);

  const isCreator = Boolean(
    account?.address && creatorAddress &&
    BigInt(account.address) === BigInt(creatorAddress)
  );

  function startEdit(field: Field) {
    setEditing(field.key);
    setValue(savedProfile[field.key] ?? "");
    setLogoFile(null);
    setMessage("");
  }

  async function save(field: Field) {
    setSaving(true);
    setMessage("");
    try {
      const form = new FormData();
      if (canEdit) {
        form.set("mode", "owner_update");
      } else {
        if (!isCreator || !wallet || !account || !transactionHash) {
          throw new Error("Connect the wallet that launched this token to fill its missing profile fields.");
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
        if (!challengeResponse.ok || !challenge?.typedData || !challenge?.nonce) {
          throw new Error(challenge?.error || "Could not verify the token creator.");
        }
        const signature = await walletV6.signMessage(
          wallet as unknown as Parameters<typeof walletV6.signMessage>[0],
          challenge.typedData as TypedData,
        );
        form.set("mode", "creator");
        form.set("address", account.address);
        form.set("transactionHash", transactionHash);
        form.set("nonce", challenge.nonce);
        form.set("signature", JSON.stringify(signature));
      }
      form.set("tokenAddress", tokenAddress);
      if (field.image) {
        if (!logoFile) throw new Error("Choose a PNG, JPG or WebP logo first.");
        form.set("file", logoFile);
      } else {
        form.set(field.formKey, value);
      }
      const response = await fetch("/api/launchpad/metadata", { method: "POST", body: form });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || "Could not save this token detail.");
      }
      const next = { ...savedProfile, [field.key]: field.image ? (result.logoUrl || savedProfile.logo_url || null) : (value.trim() || null) };
      setSavedProfile(next);
      onSaved(next);
      setEditing(null);
      setMessage(`${field.label} saved.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save this token detail.");
    } finally {
      setSaving(false);
    }
  }

  async function requestCreatorEdit(field: Field) {
    if (!account || !wallet) {
      if (wallets.length === 0) refreshWallets();
      const selected = wallets[0];
      if (!selected) {
        setMessage("No Starknet wallet detected. Install or unlock your creator wallet, then try again.");
        return;
      }
      setConnecting(true);
      try {
        await connectWallet(selected);
        setMessage("Wallet connected. Select Add again to continue.");
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not connect wallet.");
      } finally {
        setConnecting(false);
      }
      return;
    }
    if (!isCreator && !canEdit) {
      setMessage("Only the wallet that launched this token can fill its missing fields.");
      return;
    }
    startEdit(field);
  }

  return (
    <div className="mt-3 space-y-2">
      {fields.map((field) => {
        const current = savedProfile[field.key] ?? "";
        const isEditing = editing === field.key;
        return (
          <div key={field.key} className="flex flex-wrap items-start gap-2 text-sm">
            <span className="w-20 shrink-0 pt-1 text-xs font-semibold text-slate-400">{field.label}</span>
            <div className="min-w-0 flex-1">
              {isEditing ? (
                <div className="space-y-2">
                  {field.image ? (
                    <div className="space-y-2">
                      {savedProfile.logo_url && <img src={savedProfile.logo_url} alt="Current token logo" className="h-16 w-16 rounded-xl border border-white/10 object-cover" />}
                      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setLogoFile(event.target.files?.[0] ?? null)} className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#D8B66C] file:px-3 file:py-2 file:text-xs file:font-semibold file:text-[#101A2A]" />
                      <p className="text-[11px] text-slate-500">PNG, JPG or WebP · maximum 8 MB</p>
                    </div>
                  ) : field.multiline ? (
                    <textarea value={value} onChange={(event) => setValue(event.target.value)} maxLength={500} rows={3} className="w-full rounded-lg border border-[#D8B66C]/50 bg-[#101A2A] p-2 text-sm text-white outline-none focus:border-[#D8B66C]" />
                  ) : (
                    <input type="url" value={value} onChange={(event) => setValue(event.target.value)} maxLength={200} placeholder="https://" className="w-full rounded-lg border border-[#D8B66C]/50 bg-[#101A2A] p-2 text-sm text-white outline-none focus:border-[#D8B66C]" />
                  )}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void save(field)} disabled={saving} className="rounded-lg bg-[#D8B66C] px-3 py-1.5 text-xs font-semibold text-[#101A2A] disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
                    <button type="button" onClick={() => setEditing(null)} disabled={saving} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-300">Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-2">
                  {current ? (
                    field.image ? <img src={current} alt="Token logo" className="h-16 w-16 rounded-xl border border-white/10 object-cover" /> :
                    field.key === "description" ? <p className="max-w-2xl whitespace-pre-wrap leading-6 text-slate-300">{current}</p> :
                    /^https?:\/\//i.test(current) ? <a href={current} target="_blank" rel="noopener noreferrer" className="break-all text-[#E5C47D] hover:underline">{current}</a> :
                    <span className="break-all text-slate-300">{current}</span>
                  ) : <span className="text-xs italic text-slate-500">Not added</span>}
                  {ready && (canEdit || (creatorAddress && !current && (!account || isCreator))) && (
                    <button
                      type="button"
                      onClick={() => canEdit ? startEdit(field) : void requestCreatorEdit(field)}
                      disabled={connecting}
                      className="shrink-0 rounded-md border border-[#D8B66C]/40 px-2 py-1 text-[11px] text-[#E5C47D] hover:bg-white/5 disabled:opacity-50"
                    >
                      {connecting ? "Connecting…" : current ? "Edit" : "Add"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {message && <p className="text-xs text-[#E5C47D]" role="status">{message}</p>}
    </div>
  );
}
