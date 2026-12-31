import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvmFinalityAdapter, createSolanaFinalityAdapter, createStarknetFinalityAdapter } from './chain-finality.mjs';

function fakeFetch(responses) {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const request = JSON.parse(init.body);
    calls.push(request);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: request.id, result: next }) };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('EVM finalized checkpoint validates successful canonical receipt', async () => {
  const fetchImpl = fakeFetch([
    { status: '0x1', blockNumber: '0x64', blockHash: '0x' + 'ab'.repeat(32) },
    { number: '0x64', hash: '0x' + 'ab'.repeat(32) },
  ]);
  const verify = createEvmFinalityAdapter({ rpcUrl: 'https://rpc.example', fetchImpl });
  const result = await verify({ transactionHash: '0x' + 'cd'.repeat(32), blockNumber: 100, blockHash: '0x' + 'ab'.repeat(32) });
  assert.equal(result.finalized, true);
  assert.equal(result.policy, 'finalized');
});

test('EVM confirmations require explicit threshold and canonical block hash', async () => {
  const fetchImpl = fakeFetch([
    { status: '0x1', blockNumber: '0xa', blockHash: '0x' + 'ab'.repeat(32) },
    { number: '0xc' },
    { number: '0xa', hash: '0x' + 'ab'.repeat(32) },
  ]);
  const verify = createEvmFinalityAdapter({ rpcUrl: 'https://rpc.example', finalityTag: 'confirmations', minimumConfirmations: 3, fetchImpl });
  const result = await verify({ transactionHash: '0x' + 'cd'.repeat(32), blockNumber: 10, blockHash: '0x' + 'ab'.repeat(32) });
  assert.equal(result.confirmations, '3');
});

test('Solana requires finalized successful signature status', async () => {
  const fetchImpl = fakeFetch([{ value: [{ slot: 42, err: null, confirmationStatus: 'finalized' }] }]);
  const verify = createSolanaFinalityAdapter({ rpcUrl: 'https://solana-rpc.example', fetchImpl });
  assert.equal((await verify({ signature: 'A'.repeat(88) })).finalized, true);
});

test('Solana rejects confirmed but not finalized transactions', async () => {
  const fetchImpl = fakeFetch([{ value: [{ slot: 42, err: null, confirmationStatus: 'confirmed' }] }]);
  const verify = createSolanaFinalityAdapter({ rpcUrl: 'https://solana-rpc.example', fetchImpl });
  await assert.rejects(() => verify({ signature: 'A'.repeat(88) }), /not finalized/);
});

test('Starknet validator routes require L1 acceptance', async () => {
  const fetchImpl = fakeFetch([{ execution_status: 'SUCCEEDED', finality_status: 'ACCEPTED_ON_L1' }]);
  const verify = createStarknetFinalityAdapter({ rpcUrl: 'https://starknet-rpc.example', fetchImpl });
  assert.equal((await verify({ transactionHash: '0x' + '12'.repeat(32) })).finalized, true);
});

test('Starknet rejects L2-only acceptance when L1 finality is required', async () => {
  const fetchImpl = fakeFetch([{ execution_status: 'SUCCEEDED', finality_status: 'ACCEPTED_ON_L2' }]);
  const verify = createStarknetFinalityAdapter({ rpcUrl: 'https://starknet-rpc.example', fetchImpl });
  await assert.rejects(() => verify({ transactionHash: '0x' + '12'.repeat(32) }), /not accepted on L1/);
});
