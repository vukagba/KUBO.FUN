import test from 'node:test';
import assert from 'node:assert/strict';
import { createFinalityRpcAdapter } from './rpc-adapters.mjs';

test('checks chain identity and returns verified finality evidence', async () => {
  const adapter = createFinalityRpcAdapter({
    chainId: 1,
    request: async ({ method }) => ({ method }),
    verifyFinality: async ({ event, request }) => {
      const result = await request('eth_getTransactionReceipt', [event.txHash]);
      assert.equal(result.method, 'eth_getTransactionReceipt');
      return { chainId: 1, finalized: true, blockHash: '0xabc' };
    },
  });
  const evidence = await adapter.getFinalityEvidence({ sourceChainId: 1, txHash: '0x1' });
  assert.equal(evidence.finalized, true);
  assert.equal(evidence.verifiedBy, 'chain-rpc-adapter');
});

test('rejects wrong chain and unfinalized events', async () => {
  const adapter = createFinalityRpcAdapter({ chainId: 1, request: async () => ({}), verifyFinality: async () => ({ chainId: 1, finalized: false }) });
  await assert.rejects(adapter.getFinalityEvidence({ sourceChainId: 2 }), /chain mismatch/);
  await assert.rejects(adapter.getFinalityEvidence({ sourceChainId: 1 }), /did not prove/);
});
