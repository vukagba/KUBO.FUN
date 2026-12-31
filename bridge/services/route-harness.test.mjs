import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouteProcessor } from './route-harness.mjs';
import { InMemoryTransferJournal } from './validator-core.mjs';

const event = {
  protocolVersion: 1, sourceChainId: 1, sourceBridge: '0x' + '11'.repeat(20),
  destinationChainId: 2, destinationBridge: '0x' + '22'.repeat(20),
  sourceToken: '0x' + '33'.repeat(20), destinationToken: '0x' + '44'.repeat(20),
  recipient: '0x' + '55'.repeat(20), amount: '100', nonce: '1',
  sourceTxHash: '0x' + '66'.repeat(32), sourceBlockHash: '0x' + '77'.repeat(32),
  sourceBlockNumber: 10, logIndex: 0,
};
const policy = {
  minimumConfirmations: 1,
  validate: e => {
    if (e.finality !== 'finalized' || e.confirmations < 1) throw new Error('not finalized');
    if (e.sourceChainId !== 1 || e.destinationChainId !== 2) throw new Error('wrong route');
    return { ...e };
  },
};

test('composes finality, durable reservation, quorum and relayer for one route', async () => {
  const journal = new InMemoryTransferJournal();
  const calls = [];
  const processor = createRouteProcessor({
    policy,
    sourceFinality: async () => ({ finalized: true, confirmations: 12, policy: 'test-finalized' }),
    journal,
    collectQuorum: async ({ fingerprint }) => { calls.push(['quorum', fingerprint]); return { approved: true }; },
    relayer: { submit: async fingerprint => { calls.push(['relayer', fingerprint]); return { state: 'confirmed', transactionHash: '0xdest' }; } },
  });
  const result = await processor.process(event);
  assert.equal(result.state, 'confirmed');
  assert.equal(calls[0][0], 'quorum');
  assert.equal(calls[1][0], 'relayer');
  assert.equal(journal.get(result.fingerprint).state, 'queued');
});

test('fails closed when source finality is missing', async () => {
  const processor = createRouteProcessor({
    policy, sourceFinality: async () => ({ finalized: false }),
    journal: new InMemoryTransferJournal(), collectQuorum: async () => ({ approved: true }),
    relayer: { submit: async () => ({ state: 'confirmed' }) },
  });
  await assert.rejects(processor.process(event), /independent finality/);
});

test('does not relay without quorum and treats replay as duplicate', async () => {
  const journal = new InMemoryTransferJournal();
  let relays = 0;
  const processor = createRouteProcessor({
    policy, sourceFinality: async () => ({ finalized: true, confirmations: 3 }), journal,
    collectQuorum: async () => ({ approved: false }),
    relayer: { submit: async () => { relays += 1; return { state: 'confirmed' }; } },
  });
  const first = await processor.process(event);
  const second = await processor.process(event);
  assert.equal(first.state, 'awaiting-quorum');
  assert.equal(second.state, 'duplicate');
  assert.equal(relays, 0);
});
