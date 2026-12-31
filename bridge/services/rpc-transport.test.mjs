import test from 'node:test';
import assert from 'node:assert/strict';
import { createJsonRpcClient } from './rpc-transport.mjs';

test('sends HTTPS JSON-RPC and validates response id', async () => {
  let request;
  const rpc = createJsonRpcClient({ url: 'https://rpc.example/v1', fetchImpl: async (_url, init) => {
    request = JSON.parse(init.body);
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: request.id, result: { chainId: 1 } }) };
  } });
  assert.deepEqual(await rpc('eth_chainId'), { chainId: 1 });
  assert.equal(request.method, 'eth_chainId');
});

test('rejects insecure endpoint, mismatched response and RPC errors', async () => {
  assert.throws(() => createJsonRpcClient({ url: 'http://rpc.example' }), /HTTPS/);
  const mismatch = createJsonRpcClient({ url: 'https://rpc.example', fetchImpl: async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 99, result: 1 }) }) });
  await assert.rejects(mismatch('eth_chainId'), /identity mismatch/);
  const failure = createJsonRpcClient({ url: 'https://rpc.example', fetchImpl: async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'provider unavailable' } }) }) });
  await assert.rejects(failure('eth_chainId'), /provider unavailable/);
});

test('aborts slow RPC requests at configured timeout', async () => {
  let signal;
  const rpc = createJsonRpcClient({ url: 'https://rpc.example', timeoutMs: 100, fetchImpl: async (_url, init) => {
    signal = init.signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  await assert.rejects(rpc('eth_blockNumber'), /timed out/);
  assert.equal(signal.aborted, true);
});
