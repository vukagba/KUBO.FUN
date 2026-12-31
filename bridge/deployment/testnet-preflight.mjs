const NETWORKS = Object.freeze([
  { key: 'ETHEREUM_SEPOLIA', name: 'Ethereum Sepolia', kind: 'evm', chainId: 11155111n, method: 'eth_chainId' },
  { key: 'BASE_SEPOLIA', name: 'Base Sepolia', kind: 'evm', chainId: 84532n, method: 'eth_chainId' },
  { key: 'ARBITRUM_SEPOLIA', name: 'Arbitrum Sepolia', kind: 'evm', chainId: 421614n, method: 'eth_chainId' },
  { key: 'STARKNET_SEPOLIA', name: 'Starknet Sepolia', kind: 'starknet', chainId: '0x534e5f5345504f4c4941', method: 'starknet_chainId' },
  { key: 'SOLANA_DEVNET', name: 'Solana Devnet', kind: 'solana', genesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1', method: 'getGenesisHash' },
]);

function getRpcUrl(value, key) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('Missing ' + key + '_RPC_URL');
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error(key + '_RPC_URL must use HTTPS');
  if (url.username || url.password) throw new Error(key + '_RPC_URL must not embed credentials');
  return url.toString();
}

async function callRpc(fetchImpl, url, method) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('RPC returned HTTP ' + response.status);
  const body = await response.json();
  if (body?.error || !Object.hasOwn(body ?? {}, 'result')) {
    throw new Error(body?.error?.message ?? 'RPC response is malformed');
  }
  return body.result;
}

export async function runTestnetPreflight({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const results = [];
  for (const network of NETWORKS) {
    try {
      const url = getRpcUrl(env[network.key + '_RPC_URL'], network.key);
      const result = await callRpc(fetchImpl, url, network.method);
      const actual = network.kind === 'evm' ? BigInt(result) : String(result).toLowerCase();
      const expected = network.kind === 'evm'
        ? network.chainId
        : String(network.kind === 'solana' ? network.genesisHash : network.chainId).toLowerCase();
      if (actual !== expected) throw new Error('RPC endpoint is connected to the wrong network');
      results.push({ network: network.name, status: 'pass', identity: network.kind === 'evm' ? actual.toString() : String(result) });
    } catch (error) {
      results.push({ network: network.name, status: 'fail', reason: error.message });
    }
  }
  const passed = results.filter(result => result.status === 'pass').length;
  return Object.freeze({ ready: passed === NETWORKS.length, passed, total: NETWORKS.length, results });
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const report = await runTestnetPreflight();
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ready) process.exitCode = 1;
}
