import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgresBridgeStore } from './postgres-store.mjs';

function mockPool() {
  const calls = [];
  const pool = {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('INSERT INTO bridge_transfer_journal')) return { rows: [{ id: 1, fingerprint: params[0], state: 'verified', attempts: 0 }] };
      if (sql.includes('UPDATE bridge_watcher_cursors')) return { rows: [{ next_block: params[0], opaque_cursor: params[1], revision: 1 }] };
      if (sql.includes('SELECT next_block')) return { rows: [{ next_block: '123', opaque_cursor: null, revision: '4' }] };
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ sql, params });
          if (sql.includes('INSERT INTO bridge_transfer_journal')) return { rows: [{ id: 1, fingerprint: params[0], state: 'verified', attempts: 0 }] };
          if (sql.includes('SELECT state FROM bridge_transfer_journal')) return { rows: [{ state: 'verified' }] };
          if (sql.includes('UPDATE bridge_transfer_journal')) return { rows: [{ fingerprint: params[3], state: params[0], attempts: 0 }] };
          return { rows: [] };
        },
        release() { calls.push({ sql: 'RELEASE' }); },
      };
    },
  };
  return pool;
}

const envelope = {
  sourceChainId: 8453, sourceTxHash: '0x' + 'a'.repeat(64), logIndex: 2,
  sourceBlockNumber: 100, sourceBlockHash: '0x' + 'b'.repeat(64),
  nonce: '8', amount: '1000', sourceFinalityEvidence: { finalized: true },
};

test('loads durable cursor and parses PostgreSQL bigint values', async () => {
  const pool = mockPool();
  const store = new PostgresBridgeStore(pool);
  assert.deepEqual(await store.load(8453, 'bridge'), { nextBlock: 123, opaque: null, revision: 4 });
});

test('cursor checkpoint uses compare-and-swap revision and old position', async () => {
  const pool = mockPool();
  const store = new PostgresBridgeStore(pool);
  await store.checkpoint({
    chainId: 8453, bridge: 'bridge',
    expectedCursor: { nextBlock: 100, revision: 4 }, nextBlock: 123, opaque: 'cursor', lease: { workerId: 'watcher-1', fencingToken: '7' },
  });
  assert.match(pool.calls[0].sql, /revision=revision\+1/);
  assert.match(pool.calls[0].sql, /l.fencing_token=\$8/);
  assert.deepEqual(pool.calls[0].params, [123, 'cursor', 8453, 'bridge', 100, 4, 'watcher-1', '7']);
});

test('refuses cursor checkpoint without an active worker fencing token', async () => {
  const store = new PostgresBridgeStore(mockPool());
  await assert.rejects(store.checkpoint({ chainId: 1, bridge: 'b', expectedCursor: { nextBlock: 1, revision: 0 }, nextBlock: 2 }), /fencing token/);
});

test('reserves transfer in a database transaction with unique conflict handling', async () => {
  const pool = mockPool();
  const store = new PostgresBridgeStore(pool);
  const result = await store.reserve(envelope);
  assert.equal(result.inserted, true);
  assert.ok(pool.calls.some((x) => x.sql === 'BEGIN'));
  assert.ok(pool.calls.some((x) => x.sql === 'COMMIT'));
  assert.ok(pool.calls.some((x) => /ON CONFLICT DO NOTHING/.test(x.sql)));
});

test('durable state transitions lock the row and update state atomically', async () => {
  const pool = mockPool();
  const store = new PostgresBridgeStore(pool);
  const result = await store.transition('fingerprint', 'queued');
  assert.equal(result.state, 'queued');
  assert.ok(pool.calls.some((x) => /FOR UPDATE/.test(x.sql)));
  assert.ok(pool.calls.some((x) => x.sql === 'COMMIT'));
});

test('requires a real PostgreSQL pool adapter', () => {
  assert.throws(() => new PostgresBridgeStore({ query() {} }), /connect/);
});
