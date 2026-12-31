/**
 * RPC adapter boundary. The supplied request function owns endpoint credentials,
 * TLS policy and provider-specific JSON-RPC handling. No API keys are stored here.
 */
export function createFinalityRpcAdapter({ chainId, request, verifyFinality, timeoutMs = 10_000 }) {
  if (!Number.isSafeInteger(chainId) || chainId < 1) throw new Error('valid chainId is required');
  if (typeof request !== 'function' || typeof verifyFinality !== 'function') throw new Error('RPC request and finality verifier callbacks are required');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) throw new Error('invalid RPC timeout');

  return Object.freeze({
    async getFinalityEvidence(event) {
      if (!event || event.sourceChainId !== chainId) throw new Error('RPC adapter chain mismatch');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('RPC request timed out')), timeoutMs);
      try {
        const evidence = await verifyFinality({
          event,
          request: (method, params) => request({ method, params, signal: controller.signal }),
        });
        if (!evidence || evidence.finalized !== true || evidence.chainId !== chainId) {
          throw new Error('RPC provider did not prove finalized canonical event');
        }
        return Object.freeze({ ...evidence, verifiedBy: 'chain-rpc-adapter' });
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
