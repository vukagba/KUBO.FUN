"use client";

import { useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import Link from "next/link";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import WalletSignIn from "@/app/components/WalletSignIn";

function safeNextPath(value: string | null) {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/portfolio";
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function sendMagicLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    setError("");
    try {
      const supabase = createBrowserSupabaseClient();
      const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
      const redirectTo = new URL("/auth/callback", window.location.origin);
      redirectTo.searchParams.set("next", next);
      const { error: signInError } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: redirectTo.toString() },
      });
      if (signInError) throw signInError;
      setMessage("Check your inbox. We sent you a secure sign-in link.");
    } catch (err) {
      setError(friendlyMessage(err, "Unable to send the sign-in link."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="kubofun-theme-page flex min-h-screen items-center justify-center bg-[#101A2A] px-4 py-12">
      <section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#17263A] p-7 shadow-sm sm:p-9">
        <Link href="/" className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">KuboFun</Link>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-[#F4F0E6]">Welcome to KuboFun</h1>
        <p className="mt-2 text-sm leading-6 text-slate-300">Sign in securely with your Starknet wallet. No email, password, transaction, or gas fee is required.</p>

        <div className="mt-7">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Wallet sign-in</p>
          <WalletSignIn mode="login" />
          <p className="mt-3 text-[11px] leading-5 text-slate-400">Already have an email-based KuboFun account? Sign in with email below once, then link your wallet from Account to keep using that same account.</p>
        </div>

        <div className="my-6 flex items-center gap-3">
          <span className="h-px flex-1 bg-[#2A3B50]" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">or</span>
          <span className="h-px flex-1 bg-[#2A3B50]" />
        </div>

        <details className="group">
          <summary className="cursor-pointer list-none text-center text-sm font-semibold text-slate-300 underline underline-offset-4 hover:text-black">
            Prefer to use email instead?
          </summary>
          <form onSubmit={sendMagicLink} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold text-[#E8EAF0]">
              Email address
              <input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" className="mt-2 h-12 w-full rounded-xl border border-white/15 px-3 text-sm font-normal outline-none focus:border-gray-700" />
            </label>
            <button type="submit" disabled={loading || !email.trim()} className="kubo-primary-cta flex h-12 w-full items-center justify-center rounded-xl px-5 text-sm transition disabled:opacity-50">
              {loading ? "Sending link..." : "Email me a sign-in link"}
            </button>
          </form>
          {message && <p role="status" className="mt-4 rounded-xl border border-white/10 bg-[#1B2B40] p-3 text-sm text-slate-200">{message}</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        </details>

        <p className="mt-7 text-center text-[11px] leading-5 text-slate-400">Your wallet only signs a domain-bound login message. It never approves a transaction or gives KuboFun access to your funds.</p>
      </section>
    </main>
  );
}

