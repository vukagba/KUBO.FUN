const HEX = /^0x[0-9a-f]+$/i;

function rpcError(response) {
  if (response?.error) throw new Error(response.error.message ?? 'RPC request failed');
  if (!response || !Object.prototype.hasOwnProperty.call(response, 'result')) throw new Error('malformed RPC response');
  return response.result;
}

function createJsonRpc(url, fetchImpl) {
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new Error('RPC URL must use HTTPS');
  let id = 0;
  return async (method, params) => {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
    return rpcError(await response.json());
  };
}

export function createEvmFinalityAdapter({
  rpcUrl,
  minimumConfirmations = 0,
  finalityTag = 'finalized',
  fetchImpl = globalThis.fetch,
}) {
  if (!Number.isSafeInteger(minimumConfirmations) || minimumConfirmations < 0) throw new Error('invalid confirmation policy');
  if (!['finalized', 'safe', 'confirmations'].includes(finalityTag)) throw new Error('unsupported EVM finality policy');
  const rpc = createJsonRpc(rpcUrl, fetchImpl);

  return async function verifyEvmFinality({ transactionHash, blockNumber, blockHash }) {
    if (!HEX.test(transactionHash) || !HEX.test(blockHash) || !Number.isSafeInteger(blockNumber) || blockNumber < 0) {
      throw new Error('invalid EVM source evidence');
    }
    const receipt = await rpc('eth_getTransactionReceipt', [transactionHash]);
    if (!receipt || receipt.status !== '0x1') throw new Error('EVM transaction is not successful');
    if (Number(BigInt(receipt.blockNumber)) !== blockNumber || receipt.blockHash.toLowerCase() !== blockHash.toLowerCase()) {
      throw new Error('EVM source block evidence mismatch');
    }

    if (finalityTag !== 'confirmations') {
      const finalizedBlock = await rpc('eth_getBlockByNumber', [finalityTag, false]);
      if (finalizedBlock && BigInt(finalizedBlock.number) >= BigInt(receipt.blockNumber)) {
        return { finalized: true, blockNumber, blockHash: receipt.blockHash, policy: finalityTag };
      }
      throw new Error(`EVM ${finalityTag} checkpoint has not reached the source block`);
    }

    if (minimumConfirmations < 1) throw new Error('confirmation fallback requires an explicit positive threshold');
    const latest = await rpc('eth_getBlockByNumber', ['latest', false]);
    const confirmations = BigInt(latest.number) - BigInt(receipt.blockNumber) + 1n;
    if (confirmations < BigInt(minimumConfirmations)) throw new Error('EVM confirmation threshold not met');
    const canonical = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
    if (!canonical || canonical.hash.toLowerCase() !== blockHash.toLowerCase()) throw new Error('EVM source block was reorganized');
    return { finalized: true, blockNumber, blockHash, confirmations: confirmations.toString(), policy: 'confirmations' };
  };
}

export function createSolanaFinalityAdapter({ rpcUrl, fetchImpl = globalThis.fetch }) {
  const rpc = createJsonRpc(rpcUrl, fetchImpl);
  return async function verifySolanaFinality({ signature }) {
    if (typeof signature !== 'string' || signature.length < 64 || signature.length > 100) throw new Error('invalid Solana signature');
    const result = await rpc('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]);
    const status = result?.value?.[0];
    if (!status) throw new Error('Solana transaction status not found');
    if (status.err !== null) throw new Error('Solana transaction failed');
    if (status.confirmationStatus !== 'finalized') throw new Error('Solana transaction is not finalized');
    return { finalized: true, slot: status.slot, policy: 'finalized' };
  };
}

export function createStarknetFinalityAdapter({ rpcUrl, fetchImpl = globalThis.fetch }) {
  const rpc = createJsonRpc(rpcUrl, fetchImpl);
  return async function verifyStarknetFinality({ transactionHash, requireL1 = true }) {
    if (!HEX.test(transactionHash)) throw new Error('invalid Starknet transaction hash');
    const status = await rpc('starknet_getTransactionStatus', [transactionHash]);
    if (status?.execution_status !== 'SUCCEEDED') throw new Error('Starknet transaction did not succeed');
    const accepted = status?.finality_status;
    if (requireL1 && accepted !== 'ACCEPTED_ON_L1') throw new Error('Starknet transaction is not accepted on L1');
    if (!requireL1 && !['ACCEPTED_ON_L1', 'ACCEPTED_ON_L2'].includes(accepted)) {
      throw new Error('Starknet transaction is not accepted');
    }
    return { finalized: true, finalityStatus: accepted, policy: requireL1 ? 'accepted-on-l1' : 'accepted-on-l2-or-l1' };
  };
}
