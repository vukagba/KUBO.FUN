"use client";

import { useState } from "react";

export default function ProfilePhotoUpload({ initialAvatarUrl }: { initialAvatarUrl: string | null }) {
  const [avatarUrl, setAvatarUrl] = useState(initialAvatarUrl);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const form = new FormData();
      form.append("photo", file);
      const response = await fetch("/api/social/avatar", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not upload your photo.");
      setAvatarUrl(data.avatarUrl || null);
      setMessage("Profile photo updated.");
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : "Could not upload your photo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="kubo-social-page mt-7 rounded-2xl">
      <div className="kubo-social-card rounded-2xl p-5">
        <h2 className="text-sm font-semibold">Profile photo</h2>
        <p className="kubo-social-muted mt-1 text-xs">This photo appears on your trader profile and in the KuboFun community.</p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#D6B66C]/40 bg-black/10 text-xl font-bold text-[#D6B66C]">
            {avatarUrl ? <img src={avatarUrl} alt="Your profile photo" className="h-full w-full object-cover" /> : "K"}
          </div>
          <div>
            <label className="kubo-social-button inline-flex cursor-pointer items-center rounded-xl px-4 py-2.5 text-sm font-semibold">
              {busy ? "Uploading…" : avatarUrl ? "Change photo" : "Upload photo"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void upload(file);
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <p className="kubo-social-muted mt-1 text-xs">JPG, PNG or WebP · maximum 3 MB</p>
          </div>
        </div>
        {message && <p role={failed ? "alert" : "status"} className={`mt-3 text-xs ${failed ? "text-red-500" : "text-emerald-600"}`}>{message}</p>}
      </div>
    </section>
  );
}
