const TRANSFER_SELECTOR =
  "0x99cd8bde557814842a3121e8ddfd433a539b8c9f14bf31ebf108d12e6196e9";

function address(value) {
  try {
    return `0x${BigInt(value).toString(16)}`.toLowerCase();
  } catch {
    return "";
  }
}

function transferAmount(data) {
  if (!Array.isArray(data) || data.length < 2) return null;
  try {
    const low = BigInt(data[0]);
    const high = BigInt(data[1]);
    if (low < 0n || high < 0n) return null;
    return low + (high << 128n);
  } catch {
    return null;
  }
}

/**
 * Attribute a BUY to the final recipient in the token-transfer path.
 * Routers/intermediaries are excluded when they forward tokens in the same
 * receipt. If the transaction sender is a final recipient, prefer it; this
 * disambiguates fee transfers without guessing between unrelated recipients.
 */
export function identifyBuyerFromReceipt({
  receipt,
  tokenAddress,
  tokenRaw,
  transactionSender = null,
}) {
  const token = address(tokenAddress);
  const expected = BigInt(tokenRaw);
  if (!token || expected <= 0n || !Array.isArray(receipt?.events)) return null;

  const net = new Map();
  const sent = new Set();
  const received = new Set();

  for (const event of receipt.events) {
    if (address(event.from_address) !== token) continue;
    if (!Array.isArray(event.keys) || event.keys.length < 3) continue;
    if (address(event.keys[0]) !== TRANSFER_SELECTOR) continue;

    const from = address(event.keys[1]);
    const to = address(event.keys[2]);
    const amount = transferAmount(event.data);
    if (!from || !to || from === to || amount === null || amount === 0n) continue;

    net.set(from, (net.get(from) || 0n) - amount);
    net.set(to, (net.get(to) || 0n) + amount);
    sent.add(from);
    received.add(to);
  }

  // Final recipients have a positive net balance change and do not forward
  // the received token again during this transaction.
  const terminalRecipients = [...received]
    .filter((wallet) => !sent.has(wallet) && (net.get(wallet) || 0n) > 0n);

  const sender = address(transactionSender);
  if (sender && terminalRecipients.includes(sender)) return sender;

  // A unique terminal recipient is safe even when transfer fees mean its
  // amount is smaller than the Ekubo pool's gross swap amount.
  return terminalRecipients.length === 1 ? terminalRecipients[0] : null;
}
