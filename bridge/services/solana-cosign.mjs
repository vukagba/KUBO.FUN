/**
 * Solana co-signing adapter for the current Anchor release instruction.
 * The injected callbacks must use the Solana SDK / RPC transport. This module never
 * handles private keys and never substitutes EVM-style off-chain attestations.
 */
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function decodeSolanaPublicKey(value) {
  let number = 0n;
  for (const char of value) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit < 0) throw new Error('invalid Solana validator public key');
    number = number * 58n + BigInt(digit);
  }
  let hex = number.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const body = number === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  const zeroes = value.match(/^1*/)?.[0].length ?? 0;
  const bytes = Buffer.concat([Buffer.alloc(zeroes), body]);
  if (bytes.length !== 32) throw new Error('Solana validator public key must decode to 32 bytes');
  return bytes;
}

export async function collectSolanaReleaseSignatures({
  validatorPublicKeys,
  threshold = 5,
  buildExactMessage,
  requestTransactionSignature,
  verifyTransactionSignature,
}) {
  if (!Array.isArray(validatorPublicKeys) || validatorPublicKeys.length !== 7) throw new Error('exactly seven Solana validators are required');
  if (threshold !== 5) throw new Error('Solana release threshold must be 5-of-7');
  if (typeof buildExactMessage !== 'function' || typeof requestTransactionSignature !== 'function' || typeof verifyTransactionSignature !== 'function') {
    throw new Error('Solana message, operator transport and signature verification adapters are required');
  }
  const keys = validatorPublicKeys.map(String);
  if (keys.some(key => !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) || new Set(keys).size !== 7) {
    throw new Error('invalid or duplicate Solana validator public key');
  }
  const keyBytes = new Map(keys.map(key => [key, decodeSolanaPublicKey(key)]));
  // Anchor compares Pubkey values as 32-byte arrays, not base58 strings.
  const sortedKeys = [...keys].sort((a, b) => Buffer.compare(keyBytes.get(a), keyBytes.get(b)));
  const message = await buildExactMessage({ validatorPublicKeys: sortedKeys });
  if (!(message instanceof Uint8Array) || message.length === 0) throw new Error('Solana SDK must return the exact serialized transaction message bytes');
  const messageHash = await (async () => {
    const { createHash } = await import('node:crypto');
    return createHash('sha256').update(message).digest('hex');
  })();

  const responses = await Promise.allSettled(sortedKeys.map(async validatorId => {
    const signature = await requestTransactionSignature({ validatorId, message, messageHash });
    if (typeof signature !== 'string' || signature.length === 0) throw new Error('operator returned no transaction signature');
    const valid = await verifyTransactionSignature({ validatorId, message, signature });
    if (valid !== true) throw new Error('invalid Solana transaction signature');
    return { validatorId, signature };
  }));
  const valid = responses.filter(result => result.status === 'fulfilled').map(result => result.value);
  if (valid.length < threshold) throw new Error('Solana transaction co-signing quorum not reached');
  valid.sort((a, b) => Buffer.compare(keyBytes.get(a.validatorId), keyBytes.get(b.validatorId)));
  return Object.freeze({
    messageHash,
    validatorPublicKeys: Object.freeze(sortedKeys),
    signatures: Object.freeze(valid),
    threshold,
  });
}
