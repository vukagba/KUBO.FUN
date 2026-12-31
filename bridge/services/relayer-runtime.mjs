const TRANSITIONS = new Set(['queued:submitted', 'submitted:confirmed', 'submitted:retryable_failure', 'retryable_failure:queued']);
const TRANSIENT = new Set(['timeout', 'temporarily_unavailable', 'nonce_too_low']);

export function createRelayer({ journal, submitters, finalityVerifier, policy, now = Date.now }) {
  if (typeof journal?.transition !== 'function' || typeof journal?.get !== 'function') throw new Error('durable transfer journal is required');
  if (!submitters || typeof finalityVerifier !== 'function' || typeof policy?.allow !== 'function') throw new Error('submitters, finality verifier and risk policy are required');
  return Object.freeze({
    async submit(fingerprint) {
      const transfer = await journal.get(fingerprint);
      if (!transfer || !['queued', 'retryable_failure'].includes(transfer.state)) throw new Error('transfer is not queued for submission');
      if (await policy.allow(transfer) !== true) throw new Error('transfer blocked by risk policy');
      const submitter = submitters[transfer.destinationChain];
      if (typeof submitter !== 'function') throw new Error('destination chain submitter is not configured');
      await journal.transition(fingerprint, 'submitted');
      let receipt;
      try {
        receipt = await submitter({ transfer, idempotencyKey: fingerprint });
      } catch (error) {
        if (!TRANSIENT.has(error?.code)) throw error;
        await journal.transition(fingerprint, 'retryable_failure');
        return { state: 'retryable_failure', reason: error.code };
      }
      if (!receipt || receipt.accepted !== true || typeof receipt.transactionHash !== 'string') {
        await journal.transition(fingerprint, 'retryable_failure');
        return { state: 'retryable_failure', reason: 'submission_not_accepted' };
      }
      const finalized = await finalityVerifier({ transfer, receipt });
      if (finalized?.finalized !== true) return { state: 'submitted', transactionHash: receipt.transactionHash, awaitingFinality: true };
      await journal.transition(fingerprint, 'confirmed');
      return { state: 'confirmed', transactionHash: receipt.transactionHash, confirmedAt: now() };
    },
  });
}

export const relayerTransitions = TRANSITIONS;
