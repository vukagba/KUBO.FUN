import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRelayerReady, InMemoryTransferJournal, transferFingerprint, validateFinalizedLock } from './validator-core.mjs';

const policy = {
  sourceChainId: 8453, destinationChainId: 42161,
  sourceBridge: '0x1111111111111111111111111111111111111111',
  destinationBridge: '0x2222222222222222222222222222222222222222',
  minimumConfirmations: 20,
  allowedAssets: [{ sourceToken: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', destinationToken: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }],
};
const event = {
  protocolVersion: 1, sourceChainId: 8453, destinationChainId: 42161,
  sourceBridge: policy.sourceBridge, destinationBridge: policy.destinationBridge,
  sourceToken: policy.allowedAssets[0].sourceToken, destinationToken: policy.allowedAssets[0].destinationToken,
  recipient: '0xcccccccccccccccccccccccccccccccccccccccc', amount: '5000000', nonce: '7',
  sourceTxHash: '0x' + '1'.repeat(64), sourceBlockHash: '0x' + '2'.repeat(64),
  sourceBlockNumber: 123456, logIndex: 2, confirmations: 24, finality: 'finalized',
};

test('accepts only a finalized, sufficiently confirmed allowlisted lock', () => {
  assert.equal(validateFinalizedLock(event, policy).amount, '5000000');
});
test('rejects a non-finalized source event', () => {
  assert.throws(() => validateFinalizedLock({ ...event, finality: 'safe' }, policy), /not finalized/);
});
test('rejects insufficient confirmations', () => {
  assert.throws(() => validateFinalizedLock({ ...event, confirmations: 2 }, policy), /threshold not met/);
});
test('rejects a wrong emitter or unsupported asset mapping', () => {
  assert.throws(() => validateFinalizedLock({ ...event, sourceBridge: policy.destinationBridge }, policy), /wrong source bridge/);
  assert.throws(() => validateFinalizedLock({ ...event, sourceToken: '0xdddddddddddddddddddddddddddddddddddddddd' }, policy), /not allowlisted/);
});
test('rejects replay through the transfer journal', () => {
  const envelope = validateFinalizedLock(event, policy);
  const journal = new InMemoryTransferJournal();
  assert.equal(journal.reserve(envelope).inserted, true);
  assert.equal(journal.reserve(envelope).inserted, false);
});
test('enforces relayer state transitions and destination finality', () => {
  const journal = new InMemoryTransferJournal();
  const reserved = journal.reserve(validateFinalizedLock(event, policy));
  journal.transition(reserved.fingerprint, 'queued');
  journal.transition(reserved.fingerprint, 'submitted');
  assert.throws(() => assertRelayerReady({ journal, fingerprint: reserved.fingerprint, destinationReceipt: { finality: 'confirmed', success: true } }), /not finalized successfully/);
  const done = assertRelayerReady({ journal, fingerprint: reserved.fingerprint, destinationReceipt: { finality: 'finalized', success: true } });
  assert.equal(done.state, 'confirmed');
});
test('fingerprint is deterministic regardless of object key order', () => {
  assert.equal(transferFingerprint({ a: 1, b: 2 }), transferFingerprint({ b: 2, a: 1 }));
});
test('accepts Solana base58 identifiers without lowercasing them', () => {
  const solPolicy = { ...policy, sourceChainId: 1, sourceBridge: '11111111111111111111111111111111', allowedAssets: [{ sourceToken: '11111111111111111111111111111111', destinationToken: policy.allowedAssets[0].destinationToken }] };
  const solEvent = { ...event, sourceChainId: 1, sourceBridge: solPolicy.sourceBridge, sourceToken: solPolicy.allowedAssets[0].sourceToken };
  assert.equal(validateFinalizedLock(solEvent, solPolicy).sourceBridge, solPolicy.sourceBridge);
});

test('preserves case-sensitive Solana transaction identifiers', () => {
  const signature = 'AbCdEfGhIjKlMnOpQrStUvWxYz123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const solPolicy = { ...policy, sourceChainId: 1, sourceBridge: '11111111111111111111111111111111', allowedAssets: [{ sourceToken: '11111111111111111111111111111111', destinationToken: policy.allowedAssets[0].destinationToken }] };
  const solEvent = { ...event, sourceChainId: 1, sourceBridge: solPolicy.sourceBridge, sourceToken: solPolicy.allowedAssets[0].sourceToken, sourceTxHash: signature };
  assert.equal(validateFinalizedLock(solEvent, solPolicy).sourceTxHash, signature);
});
