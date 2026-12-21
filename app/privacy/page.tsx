export const metadata = {
  title: "Privacy Policy",
  description: "How information is handled when you use KuboFun.",
};

const sections = [
  {
    title: "Information you provide",
    body: "When you connect a Starknet wallet, the interface receives your public wallet address so it can display wallet-related features and activity. Wallet addresses and transactions written to a public blockchain are publicly visible by design.",
  },
  {
    title: "Service and technical information",
    body: "The site and its hosting, wallet and data providers may process technical information needed to deliver the service, such as request metadata, error information and basic security logs. The exact information handled can depend on the provider and your browser or wallet settings.",
  },
  {
    title: "Wallet security",
    body: "KuboFun does not request your wallet recovery phrase or private key. Transaction signing happens through your connected wallet. Never share your recovery phrase or private key with anyone.",
  },
  {
    title: "Third-party services",
    body: "KuboFun relies on services such as Starknet, Ekubo, wallet providers, hosting and data infrastructure. Those services may process information under their own privacy terms.",
  },
  {
    title: "Retention and choices",
    body: "On-chain information cannot be removed by KuboFun. You can disconnect your wallet in the wallet interface. For information about provider-side logs or account data, consult the relevant provider's privacy controls and policies.",
  },
  {
    title: "Questions",
    body: "For privacy questions, contact the project through the KuboFun GitHub repository linked in the site footer.",
  },
];

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[#101A2A] px-5 py-12 text-[#F4F0E6] sm:px-8">
      <article className="mx-auto max-w-3xl">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#D6B66C]">KUBOFUN · LEGAL</p>
        <h1 className="mt-3 text-3xl font-bold">Privacy Policy</h1>
        <p className="mt-3 text-sm leading-6 text-slate-400">This summary explains the information involved in using KuboFun. Third-party providers may have their own separate policies.</p>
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
