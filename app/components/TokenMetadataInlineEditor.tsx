"use client";

import { useEffect, useState } from "react";

type Profile = {
  description?: string | null;
  website_url?: string | null;
  x_url?: string | null;
  telegram_url?: string | null;
};

type FieldKey = "description" | "website_url" | "x_url" | "telegram_url";
type Field = { key: FieldKey; label: string; formKey: string; multiline?: boolean };

const fields: Field[] = [
  { key: "description", label: "Description", formKey: "description", multiline: true },
  { key: "website_url", label: "Website", formKey: "websiteUrl" },
  { key: "x_url", label: "X account", formKey: "xUrl" },
  { key: "telegram_url", label: "Telegram", formKey: "telegramUrl" },
];

export default function TokenMetadataInlineEditor({
  tokenAddress,
  profile,
  onSaved,
}: {
  tokenAddress: string;
  profile: Profile;
  onSaved: (next: Profile) => void;
}) {
  const [canEdit, setCanEdit] = useState(false);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/launchpad/metadata?tokenAddress=${encodeURIComponent(tokenAddress)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (active) setCanEdit(Boolean(data?.success && data?.canEdit));
      })
      .catch(() => {
        if (active) setCanEdit(false);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => { active = false; };
  }, [tokenAddress]);

  function startEdit(field: Field) {
    setEditing(field.key);
    setValue(profile[field.key] ?? "");
    setMessage("");
  }

  async function save(field: Field) {
    setSaving(true);
    setMessage("");
    try {
      const form = new FormData();
      form.set("mode", "owner_update");
      form.set("tokenAddress", tokenAddress);
      form.set(field.formKey, value);
      const response = await fetch("/api/launchpad/metadata", { method: "POST", body: form });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || "Could not save this token detail.");
      }
      const next = { ...profile, [field.key]: value.trim() || null };
      onSaved(next);
      setEditing(null);
      setMessage(`${field.label} saved.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save this token detail.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      {fields.map((field) => {
        const current = profile[field.key] ?? "";
        const isEditing = editing === field.key;
        return (
          <div key={field.key} className="flex flex-wrap items-start gap-2 text-sm">
            <span className="w-20 shrink-0 pt-1 text-xs font-semibold text-slate-400">{field.label}</span>
            <div className="min-w-0 flex-1">
              {isEditing ? (
                <div className="space-y-2">
                  {field.multiline ? (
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
                    field.key === "description" ? <p className="max-w-2xl whitespace-pre-wrap leading-6 text-slate-300">{current}</p> :
                    /^https?:\/\//i.test(current) ? <a href={current} target="_blank" rel="noopener noreferrer" className="break-all text-[#E5C47D] hover:underline">{current}</a> :
                    <span className="break-all text-slate-300">{current}</span>
                  ) : <span className="text-xs italic text-slate-500">Not added</span>}
                  {ready && canEdit && <button type="button" onClick={() => startEdit(field)} className="shrink-0 rounded-md border border-[#D8B66C]/40 px-2 py-1 text-[11px] text-[#E5C47D] hover:bg-white/5">Edit</button>}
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
