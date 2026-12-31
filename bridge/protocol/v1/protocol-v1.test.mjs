import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeTransferV1, transferDigestV1 } from './protocol-v1.mjs';

const transfer = {
  sourceChainId: '1',
  sourceBridge: '0x1111111111111111111111111111111111111111',
  destinationChainId: '8453',
  destinationBridge: '0x2222222222222222222222222222222222222222',
  sourceToken: '0x3333333333333333333333333333333333333333',
  destinationToken: '0x4444444444444444444444444444444444444444',
  recipient: '0x5555555555555555555555555555555555555555',
  amount: '1000000000000000000',
  nonce: '7',
};

test('v1 encoding is exactly 240 bytes with fixed domain and big-endian fields', () => {
  const encoded = encodeTransferV1(transfer);
  assert.equal(encoded.length, 240);
  assert.equal(encoded.subarray(0, 24).toString('ascii'), 'KUBOFUN_NATIVE_BRIDGE_V1');
  assert.equal(encoded.subarray(24, 32).toString('hex'), '0000000000000001');
  assert.equal(encoded.subarray(32, 64).toString('hex'), '00'.repeat(12) + '11'.repeat(20));
  assert.equal(encoded.subarray(200, 232).toString('hex'), '00'.repeat(24) + '0de0b6b3a7640000');
  assert.equal(encoded.subarray(232, 240).toString('hex'), '0000000000000007');
});

test('EVM address bytes and equivalent bytes32 address encode identically', () => {
  const padded = { ...transfer, sourceBridge: '0x' + '00'.repeat(12) + '11'.repeat(20) };
  assert.deepEqual(encodeTransferV1(transfer), encodeTransferV1(padded));
});

test('rejects overflow and malformed addresses', () => {
  assert.throws(() => encodeTransferV1({ ...transfer, nonce: '18446744073709551616' }), /out of range/);
  assert.throws(() => encodeTransferV1({ ...transfer, sourceBridge: '0x1234' }), /address/);
});

test('digest is stable and 32-byte hexadecimal', () => {
  const digest = transferDigestV1(transfer);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(digest, '6d71506025f5bdeeb68d264c808810980318cc6b164361cc165c4de8c5c8649f');
  assert.equal(digest, transferDigestV1({ ...transfer }));
});
