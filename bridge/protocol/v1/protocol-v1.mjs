import { createHash } from 'node:crypto';

const DOMAIN = Buffer.from('KUBOFUN_NATIVE_BRIDGE_V1', 'ascii');
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const UINT_RE = /^(0|[1-9][0-9]*)$/;

function decodeBase58(value) {
  let n = 0n;
  for (const char of value) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit < 0) throw new Error('invalid base58 address');
    n = n * 58n + BigInt(digit);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  const zeros = value.match(/^1*/)?.[0].length ?? 0;
  body = Buffer.concat([Buffer.alloc(zeros), body]);
  if (body.length !== 32) throw new Error('address must decode to 32 bytes');
  return body;
}

function address32(value) {
  if (typeof value !== 'string') throw new Error('address must be a string');
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return Buffer.concat([Buffer.alloc(12), Buffer.from(value.slice(2), 'hex')]);
  if (/^0x[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value.slice(2), 'hex');
  return decodeBase58(value);
}

function uint(value, width, label) {
  if (!(typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint')) throw new Error(label + ' must be an integer');
  const text = String(value);
  if (!UINT_RE.test(text)) throw new Error(label + ' must be an unsigned integer');
  const n = BigInt(text);
  if (n >= (1n << BigInt(width * 8))) throw new Error(label + ' out of range');
  const out = Buffer.alloc(width);
  let remaining = n;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(remaining & 255n);
    remaining >>= 8n;
  }
  return out;
}

export function encodeTransferV1(transfer) {
  if (!transfer || typeof transfer !== 'object') throw new TypeError('transfer is required');
  return Buffer.concat([
    DOMAIN,
    uint(transfer.sourceChainId, 8, 'sourceChainId'),
    address32(transfer.sourceBridge),
    uint(transfer.destinationChainId, 8, 'destinationChainId'),
    address32(transfer.destinationBridge),
    address32(transfer.sourceToken),
    address32(transfer.destinationToken),
    address32(transfer.recipient),
    uint(transfer.amount, 32, 'amount'),
    uint(transfer.nonce, 8, 'nonce'),
  ]);
}

export function transferDigestV1(transfer) {
  return createHash('sha256').update(encodeTransferV1(transfer)).digest('hex');
}
