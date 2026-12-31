import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeWatcher } from './watcher.mjs';

const policy = {
  sourceChainId: 8453, destinationChainId: 42161,
  sourceBridge: '0x1111111111111111111111111111111111111111',
  destinationBridge: '0x2222222222222222222222222222222222222222',
  minimumConfirmations: 12,
  allowedAssets: [{ sourceToken: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', destinationToken: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }],
};
const event = (overrides = {}) => ({
  protocolVersion: 1, sourceChainId: 8453, destinationChainId: 42161,
  sourceBridge: policy.sourceBridge, destinationBridge: policy.destinationBridge,
  sourceToken: policy.allowedAssets[0].sourceToken, destinationToken: policy.allowedAssets[0].destinationToken,
  recipient: '0xcccccccccccccccccccccccccccccccccccccccc', amount: '1000', nonce: '9',
  sourceTxHash: '0x' + '1'.repeat(64), sourceBlockHash: '0x' + '2'.repeat(64),
  sourceBlockNumber: 101, logIndex: 0, finality: 'finalized', confirmations: 999,
  ...overrides,
});

function harness({ events = [event()], evidence = { finalized: true, confirmations: 15, policy: 'finalized' }, preseed = false } = {}) {
  const saved = preseed ? [{ key: event().sourceTxHash + ':' + event().logIndex, record: event() }] : [];
  const checkpoints = [];
  let cursor = { nextBlock: 100, opaque: null };
  const journal = { reserve: async (record) => {
    const key = record.sourceTxHash + ':' + record.logIndex;
    if (saved.some((x) => x.key === key)) return { inserted: false };
    saved.push({ key, record });
    return { inserted: true };
  } };
  const cursorStore = {
    load: async () => cursor,
    checkpoint: async (next) => {
      assert.equal(next.expectedCursor, cursor);
      checkpoints.push(next);
      cursor = { nextBlock: next.nextBlock, opaque: next.opaque };
    },
  };
  const watcher = createBridgeWatcher({
    chain: { name: 'base', chainId: 8453 }, policy,
    scanner: { scan: async () => ({ events, nextBlock: 110, nextCursor: 'opaque-2' }) },
    finalityVerifier: async () => evidence,
    journal, cursorStore,
  });
  return { watcher, saved, checkpoints, getCursor: () => cursor };
}

test('reserves finalized bridge events and advances the scan cursor', async () => {
  const h = harness();
  const result = await h.watcher();
  assert.equal(result.inserted, 1);
  assert.equal(result.observed, 1);
  assert.equal(h.saved[0].record.sourceFinalityPolicy, 'finalized');
  assert.equal(h.getCursor().nextBlock, 111);
  assert.equal(h.getCursor().opaque, 'opaque-2');
});

test('does not trust scanner finality fields when RPC verifier rejects', async () => {
  const h = harness({ evidence: { finalized: false } });
  await assert.rejects(() => h.watcher(), /not reached configured finality/);
  assert.equal(h.checkpoints.length, 0);
  assert.equal(h.saved.length, 0);
});

test('does not advance cursor when an event fails allowlist validation', async () => {
  const h = harness({ events: [event({ sourceToken: '0xdddddddddddddddddddddddddddddddddddddddd' })] });
  await assert.rejects(() => h.watcher(), /not allowlisted/);
  assert.equal(h.checkpoints.length, 0);
});

test('replayed events are idempotent and still permit cursor progress', async () => {
  const h = harness({ preseed: true });
  const result = await h.watcher();
  assert.equal(result.duplicates, 1);
  assert.equal(result.inserted, 0);
  assert.equal(h.checkpoints.length, 1);
});

test('rejects an event outside the scanned block range', async () => {
  const h = harness({ events: [event({ sourceBlockNumber: 111 })] });
  await assert.rejects(() => h.watcher(), /outside the scanned block range/);
  assert.equal(h.checkpoints.length, 0);
});

test('rejects a scanner batch that jumps beyond configured batch size', async () => {
  const h = harness();
  const watcher = createBridgeWatcher({
    chain: { name: 'base', chainId: 8453 }, policy,
    scanner: { scan: async () => ({ events: [], nextBlock: 700 }) },
    finalityVerifier: async () => ({ finalized: true }),
    journal: { reserve: async () => ({ inserted: true }) },
    cursorStore: { load: async () => ({ nextBlock: 100 }), checkpoint: async () => {} },
    batchSize: 500,
  });
  await assert.rejects(() => watcher(), /exceeded configured batch range/);
});
