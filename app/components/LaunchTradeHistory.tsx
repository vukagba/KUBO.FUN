"use client";

export default function LaunchTradeHistory({
  tokenSymbol,
}: {
  tokenSymbol: string;
  tokenDecimals: number;
  launchBlock?: number | null;
}) {
  return (
    <section className="rounded-xl border border-white/10 bg-[#17263A] p-6 text-[#F4F0E6]">
      <h2 className="text-sm font-semibold">Ekubo trade history · {tokenSymbol}</h2>
      <p className="mt-2 text-xs leading-5 text-slate-400">
        Kubo uses direct Ekubo liquidity, not a bonding curve. Confirmed Ekubo swap-event indexing is not connected yet, so this panel will not display legacy sale-contract trades.
      </p>
    </section>
  );
}
