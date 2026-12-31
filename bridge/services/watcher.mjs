import { validateFinalizedLock } from './validator-core.mjs';

function assertDependencies({ chain, policy, scanner, finalityVerifier, journal, cursorStore }) {
  if (!chain || !Number.isSafeInteger(chain.chainId) || !chain.name) throw new Error('watcher chain identity is required');
  if (!policy || policy.sourceChainId !== chain.chainId) throw new Error('watcher policy chain mismatch');
  if (typeof scanner?.scan !== 'function') throw new Error('scanner.scan is required');
  if (typeof finalityVerifier !== 'function') throw new Error('finalityVerifier is required');
  if (typeof journal?.reserve !== 'function') throw new Error('durable journal adapter is required');
  if (typeof cursorStore?.load !== 'function' || typeof cursorStore?.checkpoint !== 'function') throw new Error('cursor store adapter is required');
}

export function createBridgeWatcher({ chain, policy, scanner, finalityVerifier, journal, cursorStore, batchSize = 500 }) {
  assertDependencies({ chain, policy, scanner, finalityVerifier, journal, cursorStore });
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 10_000) throw new Error('invalid watcher batch size');

  return async function runOnce({ lease } = {}) {
    const cursor = await cursorStore.load(chain.chainId, policy.sourceBridge);
    if (!cursor || !Number.isSafeInteger(cursor.nextBlock) || cursor.nextBlock < 0) {
      throw new Error('watcher cursor is missing or invalid; initialize it from a trusted deployment block');
    }

    const batch = await scanner.scan({
      chainId: chain.chainId,
      bridge: policy.sourceBridge,
      fromBlock: cursor.nextBlock,
      limit: batchSize,
      cursor: cursor.opaque ?? null,
    });
    if (!batch || !Array.isArray(batch.events) || !Number.isSafeInteger(batch.nextBlock) || batch.nextBlock < cursor.nextBlock) {
      throw new Error('scanner returned an invalid batch');
    }
    if (batch.nextBlock - cursor.nextBlock > batchSize) throw new Error('scanner exceeded configured batch range');

    const events = [...batch.events].sort((a, b) =>
      a.sourceBlockNumber - b.sourceBlockNumber || a.logIndex - b.logIndex
    );
    let previous = null;
    let inserted = 0;
    let duplicates = 0;

    for (const event of events) {
      if (event.sourceChainId !== chain.chainId) throw new Error('scanner returned an event for another chain');
      if (event.sourceBlockNumber < cursor.nextBlock || event.sourceBlockNumber > batch.nextBlock) {
        throw new Error('scanner returned an event outside the scanned block range');
      }
      if (previous && (event.sourceBlockNumber < previous.sourceBlockNumber ||
          (event.sourceBlockNumber === previous.sourceBlockNumber && event.logIndex <= previous.logIndex))) {
        throw new Error('scanner returned duplicate or unordered event positions');
      }
      previous = event;

      // The verifier must re-check receipt/signature status and canonical block identity
      // against the chain's RPC. Scanner-supplied finality flags are never trusted.
      const evidence = await finalityVerifier(event);
      if (!evidence || evidence.finalized !== true) throw new Error('source event has not reached configured finality');
      const verified = validateFinalizedLock({
        ...event,
        finality: 'finalized',
        confirmations: Number.isSafeInteger(evidence.confirmations)
          ? evidence.confirmations
          : policy.minimumConfirmations,
      }, policy);

      const result = await journal.reserve({
        ...verified,
        sourceFinalityPolicy: evidence.policy ?? 'chain-specific',
        sourceFinalityEvidence: evidence,
      });
      if (result?.inserted === true) inserted += 1;
      else if (result?.inserted === false) duplicates += 1;
      else throw new Error('journal reserve must return an inserted boolean');
    }

    // Checkpoint only after every event in the batch has passed verification and
    // been durably reserved. A crash before checkpoint is safe: unique journal
    // constraints make replay idempotent.
    await cursorStore.checkpoint({
      chainId: chain.chainId,
      bridge: policy.sourceBridge,
      expectedCursor: cursor,
      nextBlock: batch.nextBlock + 1,
      opaque: batch.nextCursor ?? null,
      lease,
    });

    return {
      chain: chain.name,
      fromBlock: cursor.nextBlock,
      throughBlock: batch.nextBlock,
      observed: events.length,
      inserted,
      duplicates,
      nextBlock: batch.nextBlock + 1,
    };
  };
}

/**
 * Production adapters must implement cursorStore.checkpoint as compare-and-swap
 * and journal.reserve as a durable unique insert keyed by chain/tx/log position
 * and transfer nonce. Use a lease or advisory lock to prevent competing workers.
 * The watcher deliberately has no signer or destination transaction capability.
 */
