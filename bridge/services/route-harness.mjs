/**
 * Deterministic route processor used by integration tests and staging rehearsals.
 * Production adapters must supply independently verified source finality,
 * durable journal, actual quorum collection and chain-specific relayer.
 */
export function createRouteProcessor({ policy, sourceFinality, journal, collectQuorum, relayer }) {
  if (!policy || typeof sourceFinality !== 'function' || typeof journal?.reserve !== 'function' ||
      typeof journal?.transition !== 'function' || typeof collectQuorum !== 'function' ||
      typeof relayer?.submit !== 'function') throw new Error('route processor dependencies are required');

  return Object.freeze({
    async process(event) {
      const evidence = await sourceFinality(event);
      if (!evidence || evidence.finalized !== true) throw new Error('source event has not reached independent finality');
      const envelope = policy.validate({
        ...event,
        finality: 'finalized',
        confirmations: Number.isSafeInteger(evidence.confirmations) ? evidence.confirmations : policy.minimumConfirmations,
      });
      const reservation = await journal.reserve({
        ...envelope,
        sourceFinalityPolicy: evidence.policy ?? 'chain-specific',
        sourceFinalityEvidence: evidence,
      });
      if (reservation.inserted !== true) return { state: 'duplicate', fingerprint: reservation.fingerprint };
      await journal.transition(reservation.fingerprint, 'queued');
      const quorum = await collectQuorum({ fingerprint: reservation.fingerprint, transfer: envelope });
      if (!quorum || quorum.approved !== true) return { state: 'awaiting-quorum', fingerprint: reservation.fingerprint };
      const result = await relayer.submit(reservation.fingerprint);
      return { ...result, fingerprint: reservation.fingerprint };
    },
  });
}
