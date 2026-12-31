const TRANSIENT = new Set(['timeout', 'temporarily_unavailable', 'nonce_too_low']);

export function createRelayer({ journal, submitters, finalityVerifier, policy, now = Date.now, routeKey = transfer => `${transfer.sourceChainId}:${transfer.destinationChainId}` }) {
  if (typeof journal?.transition !== 'function' || typeof journal?.get !== 'function') throw new Error('durable transfer journal is required');
  if (!submitters || typeof finalityVerifier !== 'function' || typeof policy?.allow !== 'function' || typeof routeKey !== 'function') throw new Error('submitters, finality verifier, risk policy and routeKey are required');
  return Object.freeze({
    async submit(fingerprint) {
      const record = await journal.get(fingerprint);
      if (!record || !['queued', 'retryable-failure'].includes(record.state)) throw new Error('transfer is not queued for submission');
      const transfer = { ...(record.envelope ?? record), ...record };
      transfer.route ??= routeKey(transfer);
      if (await policy.allow(transfer) !== true) throw new Error('transfer blocked by risk policy');
      if (record.state === 'retryable-failure') await journal.transition(fingerprint, 'queued');
      const destination = String(transfer.destinationChain ?? transfer.destinationChainId);
      const submitter = submitters[destination];
      if (typeof submitter !== 'function') throw new Error('destination chain submitter is not configured');
      await journal.transition(fingerprint, 'submitted');
      let receipt;
      try {
        receipt = await submitter({ transfer, idempotencyKey: fingerprint });
      } catch (error) {
        if (!TRANSIENT.has(error?.code)) throw error;
        await journal.transition(fingerprint, 'retryable-failure', { error: error.code });
        return { state: 'retryable-failure', reason: error.code };
      }
      if (!receipt || receipt.accepted !== true || typeof receipt.transactionHash !== 'string') {
        await journal.transition(fingerprint, 'retryable-failure', { error: 'submission_not_accepted' });
        return { state: 'retryable-failure', reason: 'submission_not_accepted' };
      }
      const finalized = await finalityVerifier({ transfer, receipt });
      if (finalized?.finalized !== true) return { state: 'submitted', transactionHash: receipt.transactionHash, awaitingFinality: true };
      await journal.transition(fingerprint, 'confirmed', { destinationTxHash: receipt.transactionHash });
      return { state: 'confirmed', transactionHash: receipt.transactionHash, confirmedAt: now() };
    },
  });
}
