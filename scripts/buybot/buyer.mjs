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
 * Attribute a BUY from the token's transfer path.
 * Some aggregators receive the swap output in an intermediate wallet and
 * forward it to the router that submitted the transaction. In that pattern,
 * the transaction sender is the router, not the buyer.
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

  const transfers = [];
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

    transfers.push({ from, to, amount });
    net.set(from, (net.get(from) || 0n) - amount);
    net.set(to, (net.get(to) || 0n) + amount);
    sent.add(from);
    received.add(to);
  }

  const sender = address(transactionSender);

  // If the router is the transaction sender and receives the swapped token,
  // look one hop upstream. A buyer first receives the output, then forwards
  // it to that router. Require a unique upstream wallet to avoid guessing.
  if (sender) {
    const upstreamBuyers = [...new Set(
      transfers
        .filter((transfer) => transfer.to === sender && received.has(transfer.from))
        .map((transfer) => transfer.from)
    )];
    if (upstreamBuyers.length === 1) return upstreamBuyers[0];
    if (upstreamBuyers.length > 1) return null;
  }

  // Direct-wallet swaps can have the transaction sender as the terminal
  // recipient. Otherwise, accept only one unambiguous terminal recipient.
  const terminalRecipients = [...received]
    .filter((wallet) => !sent.has(wallet) && (net.get(wallet) || 0n) > 0n);

  if (sender && terminalRecipients.includes(sender)) return sender;
  return terminalRecipients.length === 1 ? terminalRecipients[0] : null;
}
