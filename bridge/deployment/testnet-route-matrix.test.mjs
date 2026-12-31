import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const matrix = JSON.parse(await readFile(new URL('./testnet-route-matrix.json', import.meta.url), 'utf8'));

test('testnet matrix covers both directions for all four route families', () => {
  assert.equal(matrix.environment, 'testnet-only');
  assert.equal(matrix.routes.length, 8);
  const pairs = new Set(matrix.routes.map(route => [route.source, route.destination].sort().join('|')));
  assert.deepEqual([...pairs].sort(), [
    'arbitrum-sepolia|starknet-sepolia',
    'ethereum-sepolia|starknet-sepolia',
    'solana-devnet|starknet-sepolia',
    'base-sepolia|starknet-sepolia',
  ].sort());
  for (const [left, right] of pairs) {
    const [a, b] = left.split('|');
    assert.ok(matrix.routes.some(route => route.source === a && route.destination === b));
    assert.ok(matrix.routes.some(route => route.source === b && route.destination === a));
  }
});

test('every route has an explicit verification model', () => {
  assert.ok(matrix.routes.every(route => ['native-starknet-core', 'validator-5-of-7'].includes(route.verification)));
  assert.equal(matrix.routes.filter(route => route.verification === 'native-starknet-core').length, 2);
  assert.equal(matrix.routes.filter(route => route.verification === 'validator-5-of-7').length, 6);
});

test('release matrix requires replay, quorum, finality, pause and recovery scenarios', () => {
  for (const scenario of [
    'source-not-finalized', 'source-reorg-or-noncanonical-event',
    'five-of-seven-quorum', 'four-of-seven-rejected',
    'replay-rejected', 'global-pause-blocks-transfer',
    'destination-timeout-no-blind-resubmit', 'stuck-transfer-recovery',
  ]) assert.ok(matrix.requiredScenarios.includes(scenario), 'missing scenario: ' + scenario);
});
