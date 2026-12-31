import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelayer } from './relayer-runtime.mjs';

function harness({ state = 'queued', receipt = { accepted: true, transactionHash: '0xabc' }, finality = { finalized: true }, error = null, allowed = true } = {}) {
  const calls = [];
  const transfer = { state, destinationChain: 'base', amount: '100' };
  const journal = { get: async () => transfer, transition: async (_id, next) => { calls.push(next); transfer.state = next; } };
  const relayer = createRelayer({ journal, submitters: { base: async args => { calls.push(args.idempotencyKey); if (error) throw error; return receipt; } }, finalityVerifier: async () => finality, policy: { allow: async () => allowed }, now: () => 123 });
  return { relayer, calls, transfer };
}

test('submits with deterministic idempotency key and confirms only after finality', async () => {
  const h = harness();
  const result = await h.relayer.submit('fp1');
  assert.equal(result.state, 'confirmed');
  assert.deepEqual(h.calls, ['submitted', 'fp1', 'confirmed']);
});

test('does not submit if risk policy blocks transfer', async () => {
  const h = harness({ allowed: false });
  await assert.rejects(h.relayer.submit('fp1'), /risk policy/);
  assert.deepEqual(h.calls, []);
});

test('retains submitted state while destination finality is pending', async () => {
  const h = harness({ finality: { finalized: false } });
  const result = await h.relayer.submit('fp1');
  assert.equal(result.state, 'submitted');
  assert.equal(h.transfer.state, 'submitted');
});

test('marks known transient submission failure retryable', async () => {
  const h = harness({ error: Object.assign(new Error('timeout'), { code: 'timeout' }) });
  assert.equal((await h.relayer.submit('fp1')).state, 'retryable_failure');
  assert.deepEqual(h.calls, ['submitted', 'fp1', 'retryable_failure']);
});
