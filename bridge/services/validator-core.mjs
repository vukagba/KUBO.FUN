import { createHash } from 'node:crypto';

const HEX = /^0x[0-9a-fA-F]+$/;
const UINT = /^(0|[1-9][0-9]*)$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_U256 = (1n << 256n) - 1n;

function normalizeAddress(value) {
  if (typeof value !== 'string') throw new Error('invalid address');
  if (HEX.test(value)) return value.toLowerCase();
  if (BASE58.test(value)) return value;
  throw new Error('invalid address encoding');
}

function normalizeIdentifier(value) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('invalid identifier');
  return HEX.test(value) ? value.toLowerCase() : value;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function transferFingerprint(envelope) {
  return createHash('sha256').update(stable(envelope)).digest('hex');
}

export function validateFinalizedLock(event, policy) {
  if (!event || !policy) throw new TypeError('event and policy are required');
  if (event.protocolVersion !== 1) throw new Error('unsupported protocol version');
  if (event.sourceChainId !== policy.sourceChainId) throw new Error('wrong source chain');
  if (event.destinationChainId !== policy.destinationChainId) throw new Error('wrong destination chain');
  if (normalizeAddress(event.sourceBridge) !== normalizeAddress(policy.sourceBridge)) throw new Error('wrong source bridge');
  if (normalizeAddress(event.destinationBridge) !== normalizeAddress(policy.destinationBridge)) throw new Error('wrong destination bridge');
  if (!policy.allowedAssets.some((asset) => normalizeAddress(asset.sourceToken) === normalizeAddress(event.sourceToken) && normalizeAddress(asset.destinationToken) === normalizeAddress(event.destinationToken))) throw new Error('asset mapping is not allowlisted');
  normalizeAddress(event.recipient);
  const amount = UINT.test(event.amount) ? BigInt(event.amount) : 0n;
  if (amount <= 0n || amount > MAX_U256) throw new Error('invalid amount');
  if (!UINT.test(event.nonce) || BigInt(event.nonce) <= 0n) throw new Error('invalid nonce');
  if (!event.sourceTxHash || !event.sourceBlockHash || !Number.isSafeInteger(event.sourceBlockNumber) || event.sourceBlockNumber < 0 || !Number.isSafeInteger(event.logIndex) || event.logIndex < 0) throw new Error('missing source transaction evidence');
  if (event.finality !== 'finalized') throw new Error('source event is not finalized');
  if (!Number.isSafeInteger(event.confirmations) || event.confirmations < policy.minimumConfirmations) throw new Error('source confirmation threshold not met');
  return Object.freeze({
    protocolVersion: event.protocolVersion,
    sourceChainId: event.sourceChainId,
    sourceBridge: normalizeAddress(event.sourceBridge),
    destinationChainId: event.destinationChainId,
    destinationBridge: normalizeAddress(event.destinationBridge),
    sourceToken: normalizeAddress(event.sourceToken),
    destinationToken: normalizeAddress(event.destinationToken),
    recipient: normalizeAddress(event.recipient),
    amount: event.amount,
    nonce: event.nonce,
    sourceTxHash: normalizeIdentifier(event.sourceTxHash),
    sourceBlockHash: normalizeIdentifier(event.sourceBlockHash),
    sourceBlockNumber: event.sourceBlockNumber,
    logIndex: event.logIndex,
  });
}

export class InMemoryTransferJournal {
  #records = new Map();
  reserve(envelope) {
    const fingerprint = transferFingerprint(envelope);
    if (this.#records.has(fingerprint)) return { inserted: false, fingerprint, record: this.#records.get(fingerprint) };
    const record = { fingerprint, envelope, state: 'verified', attempts: 0 };
    this.#records.set(fingerprint, record);
    return { inserted: true, fingerprint, record };
  }
  recordDestinationSubmission(fingerprint, transactionHash) {
    const record = this.#records.get(fingerprint);
    if (!record || record.state !== 'submitted' || typeof transactionHash !== 'string' || !transactionHash) throw new Error('transfer is not awaiting a destination submission record');
    if (record.destinationTxHash && record.destinationTxHash !== transactionHash) throw new Error('destination transaction hash conflict');
    record.destinationTxHash = transactionHash;
    return { ...record };
  }
  transition(fingerprint, nextState) {
    const record = this.#records.get(fingerprint);
    if (!record) throw new Error('unknown transfer');
    const allowed = { verified: ['queued'], queued: ['submitted'], submitted: ['confirmed', 'retryable-failure'], 'retryable-failure': ['queued'] };
    if (!allowed[record.state]?.includes(nextState)) throw new Error(`invalid transition ${record.state} -> ${nextState}`);
    if (nextState === 'queued' && record.state === 'retryable-failure') record.attempts += 1;
    record.state = nextState;
    return { ...record };
  }
  get(fingerprint) { return this.#records.get(fingerprint) ?? null; }
}

export function assertRelayerReady({ journal, fingerprint, destinationReceipt }) {
  const record = journal.get(fingerprint);
  if (!record) throw new Error('transfer not journaled');
  if (record.state !== 'submitted') throw new Error('transfer is not awaiting destination confirmation');
  if (!destinationReceipt || destinationReceipt.finality !== 'finalized' || destinationReceipt.success !== true) throw new Error('destination execution is not finalized successfully');
  return journal.transition(fingerprint, 'confirmed');
}

// This module deliberately does not sign or submit transactions. Production signing
// requires chain-specific digest parity, independent KMS/HSM-backed keys, and durable storage.