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
 * Identifies a buyer only when the receipt proves one unique net recipient
 * received exactly the amount emitted by the Ekubo BUY event.
 */
export function identifyBuyerFromReceipt({
  receipt,
  tokenAddress,
  tokenRaw,
}) {
  const token = address(tokenAddress);
  const expected = BigInt(tokenRaw);

  if (!token || expected <= 0n || !Array.isArray(receipt?.events)) {
    return null;
  }

  const net = new Map();

  for (const event of receipt.events) {
    if (address(event.from_address) !== token) continue;
    if (!Array.isArray(event.keys) || event.keys.length < 3) continue;
    if (address(event.keys[0]) !== TRANSFER_SELECTOR) continue;

    const from = address(event.keys[1]);
    const to = address(event.keys[2]);
    const amount = transferAmount(event.data);

    if (!from || !to || from === to || amount === null || amount === 0n) {
      continue;
    }

    net.set(from, (net.get(from) || 0n) - amount);
    net.set(to, (net.get(to) || 0n) + amount);
  }

  const recipients = [...net.entries()]
    .filter(([, balanceChange]) => balanceChange === expected)
    .map(([wallet]) => wallet);

  return recipients.length === 1 ? recipients[0] : null;
}
