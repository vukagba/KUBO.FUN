import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeRiskPolicy } from './risk-policy.mjs';

function policy({ paused = false, pauseResult = paused, allowed = true, daily = { allowed: true } } = {}) {
  const reservations = [];
  return {
    reservations,
    value: createBridgeRiskPolicy({
      limits: [{ route: '1:2', maxTransfer: '1000', maxDaily: '5000' }],
      pauseStore: { isPaused: async () => pauseResult },
      assetAllowlist: { has: async () => allowed },
      dailyLimitStore: { reserve: async args => { reservations.push(args); return daily; } },
      now: () => 123,
    }),
  };
}
const transfer = { fingerprint: 'fp1', sourceChainId: 1, destinationChainId: 2, sourceToken: '0x1', destinationToken: '0x2', amount: '500' };

test('allows mapped transfer within per-transfer and shared daily ceiling', async () => {
  const p = policy();
  assert.equal(await p.value.allow({ ...transfer, route: '1:2' }), true);
  assert.deepEqual(p.reservations[0], { fingerprint: 'fp1', route: '1:2', amount: '500', limit: '5000', now: 123 });
});

test('fails closed while pause state is unknown, paused, or asset is not mapped', async () => {
  assert.equal(await policy({ paused: true }).value.allow({ ...transfer, route: '1:2' }), false);
  assert.equal(await policy({ pauseResult: undefined }).value.allow({ ...transfer, route: '1:2' }), false);
  assert.equal(await policy({ allowed: false }).value.allow({ ...transfer, route: '1:2' }), false);
});

test('rejects malformed, over-limit or daily-cap-rejected amounts', async () => {
  assert.equal(await policy().value.allow({ ...transfer, route: '1:2', amount: '1001' }), false);
  assert.equal(await policy().value.allow({ ...transfer, route: '1:2', amount: '01' }), false);
  assert.equal(await policy({ daily: { allowed: false } }).value.allow({ ...transfer, route: '1:2' }), false);
});
