import test from 'node:test';
import assert from 'node:assert/strict';
import { runTestnetPreflight } from './testnet-preflight.mjs';

const env = {
  ETHEREUM_SEPOLIA_RPC_URL: 'https://rpc.example/eth',
  BASE_SEPOLIA_RPC_URL: 'https://rpc.example/base',
  ARBITRUM_SEPOLIA_RPC_URL: 'https://rpc.example/arb',
  STARKNET_SEPOLIA_RPC_URL: 'https://rpc.example/starknet',
  SOLANA_DEVNET_RPC_URL: 'https://rpc.example/solana',
};

const response = result => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });

test('passes only when all five RPCs identify the intended testnets', async () => {
  const fetchImpl = async (url, options) => {
    const method = JSON.parse(options.body).method;
    const path = new URL(url).pathname;
    const values = {
      '/eth': '0xaa36a7',
      '/base': '0x14a34',
      '/arb': '0x66eee',
      '/starknet': '0x534e5f5345504f4c4941',
      '/solana': 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
    };
    return response(method === 'eth_chainId' ? values[path] : values[path]);
  };
  const result = await runTestnetPreflight({ env, fetchImpl });
  assert.equal(result.ready, true);
  assert.equal(result.passed, 5);
  assert.equal(result.total, 5);
});

test('fails closed when an RPC points to the wrong chain', async () => {
  const result = await runTestnetPreflight({ env, fetchImpl: async () => response('0x1') });
  assert.equal(result.ready, false);
  assert.equal(result.passed, 0);
  assert.equal(result.results.every(item => item.status === 'fail'), true);
});

test('rejects missing and non-HTTPS RPC endpoints without sending requests', async () => {
  const result = await runTestnetPreflight({
    env: { ...env, BASE_SEPOLIA_RPC_URL: 'http://unsafe.example' },
    fetchImpl: async () => { throw new Error('must not call HTTP endpoint'); },
  });
  assert.equal(result.ready, false);
  assert.match(result.results[1].reason, /HTTPS/);
  assert.match(result.results[0].reason, /HTTP|HTTPS/);
});

test('does not accept credentials embedded in RPC URLs', async () => {
  const result = await runTestnetPreflight({
    env: { ...env, ETHEREUM_SEPOLIA_RPC_URL: 'https://user:secret@rpc.example/eth' },
    fetchImpl: async () => response('0xaa36a7'),
  });
  assert.equal(result.results[0].status, 'fail');
  assert.match(result.results[0].reason, /credentials/);
});
