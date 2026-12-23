// The official KuboFun token, matched by contract address so copycat names never get the tick.
export const KUBO_TOKEN = "0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4";

export function isOfficialToken(address?: string | null) {
  if (!address) return false;
  try {
    return BigInt(address) === BigInt(KUBO_TOKEN);
  } catch {
    return false;
  }
}

const SEAL = Array.from({ length: 80 }, (_, i) => {
  const angle = (i / 80) * Math.PI * 2;
  const radius = 11 + Math.cos(angle * 10);
  return `${(12 + radius * Math.cos(angle)).toFixed(2)},${(12 + radius * Math.sin(angle)).toFixed(2)}`;
}).join(" ");

export default function VerifiedBadge({ address }: { address?: string | null }) {
  if (!isOfficialToken(address)) return null;
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label="Official KuboFun token" className="ml-1 inline-block h-[1.1em] w-[1.1em] shrink-0 align-[-0.18em]">
      <title>Official KuboFun token</title>
      <polygon points={SEAL} fill="#C79A3E" />
      <path d="M7.2 12.2l3.2 3.2 6.4-6.6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
