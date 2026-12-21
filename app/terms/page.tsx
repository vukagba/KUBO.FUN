export const metadata = {
  title: "Terms of Use",
  description: "Terms for using the KuboFun token launch and trading interface.",
};

const sections = [
  {
    title: "Using KuboFun",
    body: "KuboFun provides a non-custodial interface for creating tokens and interacting with markets on Starknet. By using the site, you agree to use it lawfully and to take responsibility for the transactions you approve.",
  },
  {
    title: "Wallets and transactions",
    body: "You connect and control your own wallet. KuboFun does not ask for or need your recovery phrase or private keys. You are responsible for checking transaction details, network fees, token addresses and amounts before signing. Blockchain transactions may be irreversible.",
  },
  {
    title: "Third-party services",
    body: "Token swaps and liquidity are provided through third-party on-chain protocols, including Ekubo. Those protocols have their own rules, availability and risks. KuboFun does not control the Starknet network or third-party protocols.",
  },
  {
    title: "Fees and token launches",
    body: "Applicable launch and pool fees are shown in the product or determined by the relevant on-chain contracts. Fee allocations can involve creators, the KuboFun treasury and protocol participants. Always review the displayed details before confirming a transaction.",
  },
  {
    title: "Availability and changes",
    body: "The interface may be changed, paused or unavailable. Market data can be delayed or incomplete. KuboFun does not guarantee uninterrupted service, token liquidity, market prices or transaction execution.",
  },
  {
    title: "Contact",
    body: "For product questions or issue reports, use the KuboFun GitHub repository linked in the site footer.",
  },
];

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[#101A2A] px-5 py-12 text-[#F4F0E6] sm:px-8">
      <article className="mx-auto max-w-3xl">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#D6B66C]">KUBOFUN · LEGAL</p>
        <h1 className="mt-3 text-3xl font-bold">Terms of Use</h1>
        <p className="mt-3 text-sm leading-6 text-slate-400">These terms describe the basic conditions for using the KuboFun interface. They are not a substitute for advice from a qualified lawyer.</p>
        <div className="mt-10 space-y-8">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-lg font-semibold">{section.title}</h2>
              <p className="mt-2 text-sm leading-7 text-slate-400">{section.body}</p>
            </section>
          ))}
        </div>
      </article>
    </main>
  );
}
