export const metadata = {
  title: "Risk Disclaimer",
  description: "Important risks of token launches and trading on KuboFun.",
};

const risks = [
  ["Volatility", "New and existing tokens can be extremely volatile. You may lose some or all of the value you spend."],
  ["Liquidity", "A token may have limited liquidity or no meaningful market. You may not be able to sell at your preferred price, or at all."],
  ["Smart contracts and networks", "Smart contracts, wallets, third-party protocols and blockchain networks can contain bugs, experience outages or behave unexpectedly."],
  ["Transactions", "On-chain transactions may be delayed, fail or be irreversible. Check every transaction in your wallet before signing."],
  ["Information", "Prices, charts, token details and analytics may be delayed, incomplete or inaccurate. Do your own research and verify important information on-chain."],
];

export default function DisclaimerPage() {
  return (
    <main className="min-h-screen bg-[#101A2A] px-5 py-12 text-[#F4F0E6] sm:px-8">
      <article className="mx-auto max-w-3xl">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#D6B66C]">KUBOFUN · LEGAL</p>
        <h1 className="mt-3 text-3xl font-bold">Risk Disclaimer</h1>
        <p className="mt-4 text-sm leading-7 text-slate-400">KuboFun is a software interface, not a financial adviser, broker or guarantor of any token or market. Nothing on this site is investment, financial, legal or tax advice, or a recommendation to buy or sell any asset.</p>
        <div className="mt-10 space-y-7">
          {risks.map(([title, body]) => (
            <section key={title}>
              <h2 className="text-lg font-semibold">{title}</h2>
              <p className="mt-2 text-sm leading-7 text-slate-400">{body}</p>
            </section>
          ))}
        </div>
        <p className="mt-10 rounded-2xl border border-[#D6B66C]/20 bg-[#17263A] p-5 text-sm leading-7 text-slate-300">Only use funds you can afford to lose. You are responsible for your decisions, wallet security and the transactions you authorize.</p>
      </article>
    </main>
  );
}
