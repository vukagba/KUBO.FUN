"use client";

import { useEffect, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import WalletSignIn from "@/app/components/WalletSignIn";

type AuthUser = {
  email?: string | null;
  user_metadata?: {
    auth_method?: string;
    wallet_address?: string;
    wallet_chain?: string;
  };
};

type AuthControlProps = { variant?: "standalone" | "dropdown" };

function identityLabel(user: AuthUser) {
  if (user.user_metadata?.auth_method === "wallet" && user.user_metadata.wallet_address) {
    const address = user.user_metadata.wallet_address;
    return address.length > 14 ? address.slice(0, 8) + "..." + address.slice(-6) : address;
  }
  return user.email || "Account";
}

function safeNextPath(value: string) {
  return value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

export default function AuthControl({ variant = "standalone" }: AuthControlProps) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailMessage, setEmailMessage] = useState("");
  const [emailError, setEmailError] = useState("");

  useEffect(() => {
    let active = true;
    let supabase: ReturnType<typeof createBrowserSupabaseClient>;

    try {
      supabase = createBrowserSupabaseClient();
    } catch {
      setReady(true);
      return;
    }

    supabase.auth.getUser().then(({ data }) => {
      if (active) {
        setUser(data.user);
        setReady(true);
      }
    }).catch(() => {
      if (active) setReady(true);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setReady(true);
      if (nextUser) setModalOpen(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setModalOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  function openSignIn() {
    setEmailMessage("");
    setEmailError("");
    setModalOpen(true);
  }

  async function sendEmailLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailLoading(true);
    setEmailMessage("");
    setEmailError("");

    try {
      const supabase = createBrowserSupabaseClient();
      const currentPath = safeNextPath(window.location.pathname + window.location.search);
      const redirectTo = new URL("/auth/callback", window.location.origin);
      redirectTo.searchParams.set("next", currentPath);

      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: redirectTo.toString() },
      });

      if (error) throw error;
      setEmailMessage("Check your inbox. Your secure sign-in link is on its way.");
    } catch (error) {
      setEmailError(friendlyMessage(error, "Unable to send the sign-in link."));
    } finally {
      setEmailLoading(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");

    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setUser(null);
      setModalOpen(false);
      router.refresh();
    } catch (error) {
      setSignOutError(friendlyMessage(error, "Unable to sign out."));
    } finally {
      setSigningOut(false);
    }
  }

  if (!ready) return null;

  const signInModal = modalOpen && !user ? (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-8 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setModalOpen(false);
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="kubo-signin-title"
        className="kubofun-auth-modal relative my-auto w-full max-w-md rounded-2xl border border-[#D6B66C]/30 bg-[#101A2A] p-6 text-[#F4F0E6] shadow-2xl shadow-black/60 sm:p-8"
      >
        <button
          type="button"
          aria-label="Close sign in"
          onClick={() => setModalOpen(false)}
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-400 transition hover:bg-[#17263A]/10 hover:text-white"
        >
          ×
        </button>

        <div className="mb-6 pr-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#D6B66C]">KuboFun account</p>
          <h2 id="kubo-signin-title" className="mt-2 text-2xl font-bold tracking-tight">Welcome back</h2>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            Sign in with your Starknet wallet or receive a secure link by email.
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#D6B66C]">Wallet sign-in</p>
            <WalletSignIn mode="login" nextPath={safeNextPath(window.location.pathname + window.location.search)} />
          </div>

          <div className="flex items-center gap-3 py-1">
            <span className="h-px flex-1 bg-[#17263A]/10" />
            <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">or email</span>
            <span className="h-px flex-1 bg-[#17263A]/10" />
          </div>

          <form onSubmit={sendEmailLink} className="space-y-3">
            <label className="block text-xs font-medium text-slate-300">
              Email address
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                className="mt-2 h-11 w-full rounded-xl border border-white/10 bg-[#080F1B] px-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-[#D6B66C]/70"
              />
            </label>

            <button
              type="submit"
              disabled={emailLoading || !email.trim()}
              className="h-11 w-full rounded-xl bg-[#D6B66C] px-4 text-sm font-bold text-[#101A2A] transition hover:bg-[#E5C982] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {emailLoading ? "Sending secure link..." : "Continue with email"}
            </button>

            {emailMessage && <p role="status" className="break-words rounded-lg border border-[#D6B66C]/20 bg-[#D6B66C]/10 p-3 text-xs leading-5 text-[#E5C982]">{emailMessage}</p>}
            {emailError && <p role="alert" className="break-words rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-xs leading-5 text-red-300">{emailError}</p>}
          </form>

          <p className="pt-1 text-center text-[10px] leading-5 text-slate-500">
            No password required. Wallet sign-in asks for a message signature only; it does not approve a transaction or spend funds.
          </p>
        </div>
      </section>
    </div>
  ) : null;

  const signInModalPortal =
    signInModal && typeof document !== "undefined"
      ? createPortal(signInModal, document.body)
      : null;

  if (variant === "dropdown") {
    if (!user) {
      return (
        <>
          <div className="space-y-3 rounded-xl border border-[#C49A35]/30 bg-[#182333] p-3 text-[#F3F0E8]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold">Your account</span>
              <span className="text-[10px] text-slate-500">Not signed in</span>
            </div>
            <button
              type="button"
              onClick={openSignIn}
              className="flex h-10 w-full items-center justify-center rounded-lg bg-[#D6B66C] px-3 text-xs font-bold text-[#101A2A] transition hover:bg-[#E5C982]"
            >
              Sign in or create account
            </button>
          </div>
          {signInModalPortal}
        </>
      );
    }

    return (
      <div className="rounded-xl border border-[#C49A35]/30 bg-[#182333] p-3 text-[#F3F0E8]">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#D6B66C]">
          {user.user_metadata?.auth_method === "wallet" ? "Wallet account" : "Signed in as"}
        </p>
        <p className="mt-1 break-all text-xs font-medium">{identityLabel(user)}</p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <a href="/account" className="text-xs font-semibold text-[#D6B66C] underline-offset-4 hover:underline">Account details</a>
          <button type="button" onClick={signOut} disabled={signingOut} className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-[#17263A]/5 disabled:opacity-50">
            {signingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
        {signOutError && <p role="alert" className="mt-2 text-[10px] text-red-300">{signOutError}</p>}
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <button
          type="button"
          onClick={openSignIn}
          className="kubo-primary-cta inline-flex h-10 shrink-0 items-center justify-center rounded-xl px-4 text-xs transition-colors"
        >
          Sign in
        </button>
        {signInModalPortal}
      </>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <a href="/account" title={identityLabel(user)} className="inline-flex h-10 max-w-36 items-center justify-center truncate rounded-xl border border-[#C49A35]/40 px-3 text-xs font-semibold text-[#F3F0E8] transition-colors hover:bg-[#17263A]/5">
        Account
      </a>
      <button type="button" onClick={signOut} disabled={signingOut} className="h-10 shrink-0 rounded-xl border border-white/15 px-3 text-xs font-medium text-slate-300 transition-colors hover:bg-[#17263A]/5 disabled:opacity-50">
        {signingOut ? "..." : "Sign out"}
      </button>
      {signOutError && <span role="alert" className="max-w-40 text-[10px] text-red-300">{signOutError}</span>}
    </div>
  );
}
