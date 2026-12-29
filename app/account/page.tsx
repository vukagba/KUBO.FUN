import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import AuthControl from "@/app/components/AuthControl";
import WalletSignIn from "@/app/components/WalletSignIn";
import ProfilePhotoUpload from "@/app/components/ProfilePhotoUpload";

export default async function AccountPage() {
  // This page depends on the visitor's Supabase session and must render per request.
  // Prevent static prerender from requiring Supabase environment variables at build time.
  await connection();

  const supabase = await createServerSupabaseClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?next=%2Faccount");

  const { data: socialProfile } = await supabase
    .from("kubofun_social_profiles")
    .select("avatar_url")
    .eq("user_id", user.id)
    .maybeSingle();

  const isWalletAccount = user.user_metadata?.auth_method === "wallet";
  const walletAddress = typeof user.user_metadata?.wallet_address === "string"
    ? user.user_metadata.wallet_address
    : null;

  let linkedWallets: Array<{ address: string; chain_id: string }> = [];
  try {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from("wallet_auth_identities")
      .select("address, chain_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true });
    linkedWallets = data ?? [];
  } catch {
    // Keep the email account page available while wallet-auth server setup is pending.
  }

  return (
    <main className="kubofun-theme-page min-h-screen bg-[#101A2A] px-4 py-12 text-[#F4F0E6] md:pl-[232px]">
      <section className="mx-auto w-full max-w-2xl rounded-2xl border border-white/10 bg-[#17263A] p-7 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">KuboFun account</p>
        <h1 className="mt-4 text-2xl font-bold tracking-tight">Your account</h1>\n\n        <ProfilePhotoUpload initialAvatarUrl={socialProfile?.avatar_url ?? null} />

        <div className="mt-7 rounded-xl border border-white/10 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            {isWalletAccount ? "Wallet sign-in account" : "Signed in email"}
          </p>
          <p className="mt-2 break-all font-mono text-sm font-medium">
            {isWalletAccount ? walletAddress || "Wallet account" : user.email || "Email not available"}
          </p>
          {isWalletAccount && <p className="mt-2 text-xs text-slate-400">You sign in by proving control of your Starknet wallet. No email or password is required.</p>}
        </div>

        <div className="mt-7 rounded-xl border border-white/10 p-4">
          <h2 className="text-sm font-semibold">Linked Starknet wallets</h2>
          {linkedWallets.length ? (
            <ul className="mt-3 space-y-2">
              {linkedWallets.map((item) => (
                <li key={item.address} className="rounded-lg bg-[#1B2B40] px-3 py-2">
                  <p className="break-all font-mono text-xs text-[#F4F0E6]">{item.address}</p>
                  <p className="mt-1 text-[10px] text-slate-400">{item.chain_id}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-slate-400">No wallet has been linked to this account yet.</p>
          )}
        </div>

        <div className="mt-7 rounded-xl border border-white/10 p-4">
          <h2 className="text-sm font-semibold">Link a Starknet wallet</h2>
          <p className="mt-1 mb-4 text-xs leading-5 text-slate-400">Linking a wallet lets you use it to sign in to this same account next time. Your wallet signs a login message only; no transaction is submitted.</p>
          <WalletSignIn mode="link" />
        </div>

        <div className="mt-7 max-w-xs"><AuthControl /></div>
      </section>
    </main>
  );
}
