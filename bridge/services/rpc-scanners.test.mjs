import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvmLockScanner, createSolanaLockScanner, createStarknetEventScanner } from './rpc-scanners.mjs';

test('EVM scanner bounds eth_getLogs by bridge address and event topic', async () => {
  let call;
  const scanner = createEvmLockScanner({ request: async (method, params) => { call = { method, params }; return [{ blockNumber: '0x10' }]; }, eventTopic: '0xabc', sourceBridge: '0xbridge', decodeLog: log => ({ sourceBlockNumber: Number(log.blockNumber) }) });
  const batch = await scanner.scan({ fromBlock: 16, limit: 10 });
  assert.equal(call.method, 'eth_getLogs');
  assert.deepEqual(call.params[0], { address: '0xbridge', fromBlock: '0x10', toBlock: '0x19', topics: ['0xabc'] });
  assert.equal(batch.events[0].sourceBlockNumber, 16);
  await assert.rejects(scanner.scan({ fromBlock: 1, limit: 501 }), /invalid EVM scan range/);
});

test('Solana scanner requests finalized transactions and decodes them', async () => {
  let options;
  const scanner = createSolanaLockScanner({
    getSignaturesForAddress: async () => [{ signature: 'sig1', err: null }],
    getTransaction: async (_sig, opts) => { options = opts; return { slot: 7 }; },
    decodeTransaction: async tx => [{ sourceBlockNumber: tx.slot }],
  });
  const batch = await scanner.scan({ cursor: null, limit: 10, fromBlock: 5 });
  assert.equal(options.commitment, 'finalized');
  assert.equal(batch.events[0].sourceBlockNumber, 7);
  assert.equal(batch.nextCursor, 'sig1');
});

test('Starknet scanner retains pagination cursor', async () => {
  const scanner = createStarknetEventScanner({ getEvents: async () => ({ events: [{ n: 1 }], lastBlockNumber: 9, continuationToken: 'next' }), decodeEvent: e => ({ sourceBlockNumber: e.n }) });
  const batch = await scanner.scan({ fromBlock: 1, limit: 10 });
  assert.equal(batch.nextBlock, 9);
  assert.equal(batch.nextCursor, 'next');
});
