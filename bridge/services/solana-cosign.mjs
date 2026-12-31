/**
 * Solana co-signing adapter for the current Anchor release instruction.
 * The injected callbacks must use the Solana SDK / RPC transport. This module never
 * handles private keys and never substitutes EVM-style off-chain attestations.
 */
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
  const sortedKeys = [...keys].sort();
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
  valid.sort((a, b) => a.validatorId.localeCompare(b.validatorId));
  return Object.freeze({
    messageHash,
    validatorPublicKeys: Object.freeze(sortedKeys),
    signatures: Object.freeze(valid),
    threshold,
  });
}
