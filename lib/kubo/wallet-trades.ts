// Works out what a wallet bought or sold from the token transfers in one transaction.
export type Transfer = { token: string; from: string; to: string; amount: bigint };
export type Trade = { hash: string; time: number; side: "BUY" | "SELL"; token: string; quote: string; tokenAmount: string; quoteAmount: string };

export const norm = (address: string) => `0x${BigInt(address).toString(16)}`;

// `quotes` is in priority order: the first one found is treated as the money side.
export function toTrade(hash: string, time: number, wallet: string, transfers: Transfer[], quotes: string[], fee = 0n): Trade | null {
  const net = new Map<string, bigint>();
  let feeSkipped = false;
  for (const t of transfers) {
    if (t.from === t.to) continue;
    // The network fee is not part of the price paid.
    if (!feeSkipped && fee > 0n && t.from === wallet && t.token === quotes[0] && t.amount === fee) { feeSkipped = true; continue; }
    if (t.from === wallet) net.set(t.token, (net.get(t.token) ?? 0n) - t.amount);
    if (t.to === wallet) net.set(t.token, (net.get(t.token) ?? 0n) + t.amount);
  }
  const moved = [...net].filter(([, amount]) => amount !== 0n);
  if (moved.length !== 2) return null;
  const quote = quotes.map((q) => moved.find(([token]) => token === q)).find(Boolean);
  if (!quote) return null;
  const other = moved.find(([token]) => token !== quote[0])!;
  if (other[1] > 0n === quote[1] > 0n) return null;
  const abs = (v: bigint) => (v < 0n ? -v : v).toString();
  return { hash, time, side: other[1] > 0n ? "BUY" : "SELL", token: other[0], quote: quote[0], tokenAmount: abs(other[1]), quoteAmount: abs(quote[1]) };
}
