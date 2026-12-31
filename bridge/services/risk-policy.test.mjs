import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeRiskPolicy } from './risk-policy.mjs';

function policy({ paused = false, allowed = true } = {}) {
  return createBridgeRiskPolicy({ limits: [{ route: 'ethereum:starknet', maxTransfer: '1000', maxDaily: '5000' }], pauseStore: { isPaused: async () => paused }, assetAllowlist: { has: async () => allowed } });
}
const transfer = { route: 'ethereum:starknet', amount: '500', sourceChainId: 1, sourceToken: '0x1', destinationChainId: 2, destinationToken: '0x2' };

test('allows mapped transfer within per-transfer and daily cap ceiling', async () => { assert.equal(await policy().allow(transfer), true); });
test('fails closed while globally paused or asset is not mapped', async () => {
  assert.equal(await policy({ paused: true }).allow(transfer), false);
  assert.equal(await policy({ allowed: false }).allow(transfer), false);
});
test('rejects malformed and over-limit amounts', async () => {
  assert.equal(await policy().allow({ ...transfer, amount: '1001' }), false);
  assert.equal(await policy().allow({ ...transfer, amount: '01' }), false);
});
