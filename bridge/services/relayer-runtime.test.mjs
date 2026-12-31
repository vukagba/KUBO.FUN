import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelayer } from './relayer-runtime.mjs';

function harness({ state = 'queued', receipt = { accepted: true, transactionHash: '0xabc' }, finality = { finalized: true }, error = null, allowed = true } = {}) {
  const calls = [];
  const record = { state, envelope: { sourceChainId: 1, destinationChainId: 8453, amount: '100', sourceToken: '0xa', destinationToken: '0xb' } };
  const journal = { get: async () => record, transition: async (_id, next, opts) => { calls.push([next, opts]); record.state = next; } };
  const relayer = createRelayer({ journal, submitters: { '8453': async args => { calls.push(['submit', args.idempotencyKey]); if (error) throw error; return receipt; } }, finalityVerifier: async () => finality, policy: { allow: async transfer => allowed && transfer.route === '1:8453' }, now: () => 123 });
  return { relayer, calls, record };
}

test('submits with deterministic idempotency key and confirms only after finality', async () => {
  const h = harness();
  const result = await h.relayer.submit('fp1');
  assert.equal(result.state, 'confirmed');
  assert.deepEqual(h.calls.map(x => x[0]), ['submitted', 'submit', 'confirmed']);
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
  assert.equal(h.record.state, 'submitted');
});

test('requeues a retryable transfer before a second submission attempt', async () => {
  const h = harness({ state: 'retryable-failure' });
  const result = await h.relayer.submit('fp1');
  assert.equal(result.state, 'confirmed');
  assert.deepEqual(h.calls.map(x => x[0]), ['queued', 'submitted', 'submit', 'confirmed']);
});

test('marks known transient submission failure retryable', async () => {
  const h = harness({ error: Object.assign(new Error('timeout'), { code: 'timeout' }) });
  assert.equal((await h.relayer.submit('fp1')).state, 'retryable-failure');
  assert.deepEqual(h.calls.map(x => x[0]), ['submitted', 'submit', 'retryable-failure']);
});
