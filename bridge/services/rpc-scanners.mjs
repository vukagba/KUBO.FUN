function assertRpc(request) {
  if (typeof request !== 'function') throw new Error('JSON-RPC request function is required');
}

export function createEvmLockScanner({ request, decodeLog, eventTopic, sourceBridge, maxRange = 500 }) {
  assertRpc(request);
  if (typeof decodeLog !== 'function' || typeof eventTopic !== 'string' || typeof sourceBridge !== 'string' || !sourceBridge) throw new Error('EVM event decoder, topic and bridge address are required');
  return Object.freeze({
    async scan({ fromBlock, limit }) {
      if (!Number.isSafeInteger(fromBlock) || fromBlock < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > maxRange) {
        throw new Error('invalid EVM scan range');
      }
      const toBlock = fromBlock + limit - 1;
      const logs = await request('eth_getLogs', [{
        address: sourceBridge,
        fromBlock: '0x' + fromBlock.toString(16),
        toBlock: '0x' + toBlock.toString(16),
        topics: [eventTopic],
      }]);
      if (!Array.isArray(logs)) throw new Error('EVM eth_getLogs returned invalid result');
      const events = logs.map(log => decodeLog(log));
      return { events, nextBlock: toBlock, nextCursor: null };
    },
  });
}

export function createSolanaLockScanner({ getSignaturesForAddress, getTransaction, decodeTransaction, maxRange = 500 }) {
  for (const fn of [getSignaturesForAddress, getTransaction, decodeTransaction]) if (typeof fn !== 'function') throw new Error('Solana scanner callbacks are required');
  return Object.freeze({
    async scan({ cursor, limit, fromBlock = 0 }) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxRange) throw new Error('invalid Solana scan limit');
      const signatures = await getSignaturesForAddress({ before: cursor ?? undefined, limit });
      if (!Array.isArray(signatures)) throw new Error('Solana signature scan returned invalid result');
      const events = [];
      for (const item of signatures) {
        if (!item || item.err !== null) continue;
        const tx = await getTransaction(item.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
        if (!tx) continue;
        events.push(...await decodeTransaction(tx, item));
      }
      const nextCursor = signatures.length ? signatures[signatures.length - 1].signature : cursor ?? null;
      return { events, nextBlock: events.reduce((max, event) => Math.max(max, event.sourceBlockNumber), fromBlock), nextCursor };
    },
  });
}

export function createStarknetEventScanner({ getEvents, decodeEvent, maxRange = 500 }) {
  if (typeof getEvents !== 'function' || typeof decodeEvent !== 'function') throw new Error('Starknet scanner callbacks are required');
  return Object.freeze({
    async scan({ fromBlock, limit, cursor }) {
      if (!Number.isSafeInteger(fromBlock) || fromBlock < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > maxRange) {
        throw new Error('invalid Starknet scan range');
      }
      const page = await getEvents({ fromBlock, chunkSize: limit, continuationToken: cursor ?? undefined });
      if (!page || !Array.isArray(page.events) || !Number.isSafeInteger(page.lastBlockNumber) || page.lastBlockNumber < fromBlock) {
        throw new Error('invalid Starknet event page');
      }
      return { events: page.events.map(decodeEvent), nextBlock: page.lastBlockNumber, nextCursor: page.continuationToken ?? null };
    },
  });
}
