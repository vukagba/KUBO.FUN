/**
 * EIP-191 verifier for KuboFun EVM validator signatures.
 * Supply recoverAddress from a maintained Ethereum library (e.g. ethers.verifyMessage).
 * The callback must recover the address from the 32-byte digest bytes, not its UTF-8 hex text.
 */
export function createEvmAttestationVerifier({ recoverAddress }) {
  if (typeof recoverAddress !== 'function') throw new Error('EVM recoverAddress adapter is required');
  return async ({ request, validatorId, signature }) => {
    if (!request || !/^[0-9a-f]{64}$/.test(request.digest)) return false;
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
    const recovered = await recoverAddress({
      message: Uint8Array.from(request.digest.match(/.{2}/g), byte => Number.parseInt(byte, 16)),
      signature,
    });
    return typeof recovered === 'string' && recovered.toLowerCase() === validatorId.toLowerCase();
  };
}
