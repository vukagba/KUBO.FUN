import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgresOperatorJournal } from './operator-postgres-store.mjs';

test('claims operator request with one atomic unique insert', async () => {
  const calls = [];
  const pool = { async query(sql, params) { calls.push({ sql, params }); return { rowCount: 1, rows: [{ request_id: params[0] }] }; } };
  const journal = new PostgresOperatorJournal({ pool });
  assert.equal(await journal.claimRequest({ requestId: 'r1', validatorId: 'v1', digest: 'ab'.repeat(32), epoch: 4, expiresAt: 9000 }), true);
  assert.match(calls[0].sql, /ON CONFLICT \(request_id, validator_id\) DO NOTHING/);
  assert.deepEqual(calls[0].params, ['r1', 'v1', 'ab'.repeat(32), 4, 9000]);
});

test('reports duplicate operator request without claiming it again', async () => {
  const journal = new PostgresOperatorJournal({ pool: { async query() { return { rowCount: 0, rows: [] }; } } });
  assert.equal(await journal.claimRequest({ requestId: 'r1', validatorId: 'v1', digest: 'cd'.repeat(32), epoch: 1, expiresAt: 9000 }), false);
});

test('completes only an existing claimed request', async () => {
  const calls = [];
  const journal = new PostgresOperatorJournal({ pool: { async query(sql, params) { calls.push({ sql, params }); return { rowCount: 1 }; } } });
  assert.equal(await journal.completeRequest({ requestId: 'r1', validatorId: 'v1', completedAt: 5000 }), true);
  assert.match(calls[0].sql, /state = 'claimed'/);
  assert.deepEqual(calls[0].params, ['r1', 'v1', 5000]);
});
