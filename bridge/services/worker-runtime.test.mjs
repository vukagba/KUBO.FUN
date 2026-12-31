import test from 'node:test';
import assert from 'node:assert/strict';
import { runLeasedWorker, PostgresWorkerLeaseStore } from './worker-runtime.mjs';

test('runs task only after lease acquisition and releases with fencing token', async () => {
  const calls = [];
  const result = await runLeasedWorker({
    workerId: 'worker-a',
    leaseStore: { claim: async args => { calls.push(['claim', args]); return { fencingToken: '12' }; }, release: async args => calls.push(['release', args]) },
    task: async ({ fencingToken }) => ({ token: fencingToken }),
    now: () => 1000,
  });
  assert.deepEqual(result, { acquired: true, result: { token: '12' } });
  assert.equal(calls[1][1].fencingToken, '12');
});

test('does not run task when another worker owns lease', async () => {
  let ran = false;
  const result = await runLeasedWorker({ workerId: 'b', leaseStore: { claim: async () => null, release: async () => {} }, task: async () => { ran = true; } });
  assert.deepEqual(result, { acquired: false });
  assert.equal(ran, false);
});

test('Postgres lease claim increments fencing token and only steals expired lease', async () => {
  let query;
  const store = new PostgresWorkerLeaseStore({ pool: { query: async (sql, params) => { query = { sql, params }; return { rowCount: 1, rows: [{ fencing_token: 3 }] }; } }, leaseName: 'eth:bridge' });
  assert.deepEqual(await store.claim({ workerId: 'a', now: 10_000, leaseMs: 30_000 }), { fencingToken: '3' });
  assert.match(query.sql, /lease_until <=/);
  assert.match(query.sql, /fencing_token = bridge_watcher_leases.fencing_token \+ 1/);
});
