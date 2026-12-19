"use client";

import Link from "next/link";
import { useWallet } from "../components/WalletProvider";

export default function MyTradesPage() {
  const { account } = useWallet();
  return (
    <main className="min-h-screen bg-[#101A2A] px-4 py-8 text-[#F4F0E6] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Kubo · Wallet activity</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">My Trades</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">Trade history for your connected Starknet wallet.</p>
        <section className="mt-8 rounded-2xl border border-white/10 bg-[#17263A] p-8">
          {!account?.address ? <p className="text-sm text-slate-300">Connect your Starknet Mainnet wallet to view wallet activity.</p> : (
            <>
              <h2 className="text-lg font-semibold">Swap history indexing is not enabled yet</h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">Kubo verifies launches from factory events and reads Ekubo pool price and volume data. The available market feed does not yet provide a verified wallet-level swap ledger, so this page will not display guessed or legacy bonding-curve trades.</p>
              <p className="mt-3 break-all font-mono text-xs text-slate-500">Connected wallet: {account.address}</p>
              <Link href="/markets" className="mt-5 inline-flex rounded-lg border border-white/15 px-4 py-2 text-sm font-semibold hover:border-[#D6B66C]">Explore Kubo markets</Link>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
