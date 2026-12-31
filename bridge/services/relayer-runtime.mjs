const SAFE_RETRY_CODES = new Set(['preflight_rejected', 'rate_limited_before_broadcast', 'rpc_unavailable_before_broadcast']);

export function createRelayer({ journal, submitters, finalityVerifier, policy, now = Date.now, routeKey = transfer => `${transfer.sourceChainId}:${transfer.destinationChainId}` }) {
  if (typeof journal?.transition !== 'function' || typeof journal?.get !== 'function' ||
      typeof journal?.recordDestinationSubmission !== 'function') throw new Error('durable transfer journal with submission recording is required');
  if (!submitters || typeof finalityVerifier !== 'function' || typeof policy?.allow !== 'function' || typeof routeKey !== 'function') {
    throw new Error('submitters, finality verifier, risk policy and routeKey are required');
  }

  async function confirmIfFinal(fingerprint, transfer, transactionHash) {
    const finalized = await finalityVerifier({ transfer, receipt: { transactionHash } });
    if (finalized?.finalized !== true) return { state: 'submitted', transactionHash, awaitingFinality: true };
    await journal.transition(fingerprint, 'confirmed', { destinationTxHash: transactionHash });
    return { state: 'confirmed', transactionHash, confirmedAt: now() };
  }

  return Object.freeze({
    async submit(fingerprint) {
      const record = await journal.get(fingerprint);
      if (!record || !['queued', 'retryable-failure', 'submitted'].includes(record.state)) throw new Error('transfer is not queued or awaiting reconciliation');
      const transfer = { ...(record.envelope ?? record), ...record };
      transfer.route ??= routeKey(transfer);

      if (record.state === 'submitted') {
        if (!record.destination_tx_hash && !record.destinationTxHash) {
          return { state: 'submitted', awaitingReconciliation: true, reason: 'submission_result_unknown' };
        }
        return confirmIfFinal(fingerprint, transfer, record.destination_tx_hash ?? record.destinationTxHash);
      }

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
        if (SAFE_RETRY_CODES.has(error?.code)) {
          await journal.transition(fingerprint, 'retryable-failure', { error: error.code });
          return { state: 'retryable-failure', reason: error.code };
        }
        // A timeout/provider disconnect may happen after broadcast. Never resubmit
        // until chain-specific reconciliation proves the transaction was not sent.
        return { state: 'submitted', awaitingReconciliation: true, reason: 'ambiguous_submission_result' };
      }

      if (!receipt || receipt.accepted !== true || typeof receipt.transactionHash !== 'string') {
        if (receipt?.definitive === true) {
          await journal.transition(fingerprint, 'retryable-failure', { error: receipt.code ?? 'definitive_rejection' });
          return { state: 'retryable-failure', reason: receipt.code ?? 'definitive_rejection' };
        }
        return { state: 'submitted', awaitingReconciliation: true, reason: 'submission_result_unknown' };
      }

      await journal.recordDestinationSubmission(fingerprint, receipt.transactionHash);
      return confirmIfFinal(fingerprint, transfer, receipt.transactionHash);
    },
  });
}
