import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgresDailyLimitStore } from './daily-limit-store.mjs';

function poolFor(results) {
  const calls = [];
  return {
    calls,
    async connect() {
      return { query: async (sql, params) => { calls.push({ sql, params }); if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return { rowCount: 0, rows: [] }; return results.shift() ?? { rowCount: 1, rows: [] }; }, release() {} };
    },
  };
}

test('atomically reserves daily amount under aggregate cap', async () => {
  const pool = poolFor([{ rowCount: 1 }, { rowCount: 1, rows: [{ amount: '500' }] }]);
  const store = new PostgresDailyLimitStore({ pool });
  const result = await store.reserve({ fingerprint: 'fp1', route: '1:2', amount: '100', limit: '1000', now: Date.UTC(2026, 11, 31) });
  assert.equal(result.allowed, true);
  assert.equal(result.dailyTotal, '500');
  assert.match(pool.calls[1].sql, /amount \+ EXCLUDED.amount <=/);
});

test('rolls back a reservation that would exceed daily cap', async () => {
  const pool = poolFor([{ rowCount: 1 }, { rowCount: 0, rows: [] }]);
  const store = new PostgresDailyLimitStore({ pool });
  const result = await store.reserve({ fingerprint: 'fp2', route: '1:2', amount: '900', limit: '1000', now: Date.UTC(2026, 11, 31) });
  assert.deepEqual(result, { allowed: false, duplicate: false });
  assert.equal(pool.calls.at(-1).sql, 'ROLLBACK');
});

test('duplicate fingerprint does not charge daily aggregate twice', async () => {
  const pool = poolFor([{ rowCount: 0, rows: [] }, { rowCount: 1, rows: [{ route: '1:2', amount: '100' }] }]);
  const store = new PostgresDailyLimitStore({ pool });
  assert.deepEqual(await store.reserve({ fingerprint: 'fp1', route: '1:2', amount: '100', limit: '1000', now: 1 }), { allowed: true, duplicate: true });
  assert.equal(pool.calls.length, 3);
});
