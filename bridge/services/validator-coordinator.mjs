import { createHash } from 'node:crypto';

const DIGEST = /^(?:0x)?[0-9a-fA-F]{64}$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function normalizeValidatorId(value) {
  if (typeof value !== 'string') throw new Error('validator ID must be a string');
  if (EVM.test(value)) return value.toLowerCase();
  if (BASE58.test(value)) return value;
  throw new Error('validator ID must be an EVM address or Solana public key');
}

function normalizeDigest(value) {
  if (typeof value !== 'string' || !DIGEST.test(value)) throw new Error('digest must be 32-byte hex');
  return value.replace(/^0x/, '').toLowerCase();
}

function validateSet(validators, threshold) {
  if (!Array.isArray(validators) || validators.length !== 7) throw new Error('validator set must contain exactly seven validators');
  const normalized = validators.map(normalizeValidatorId);
  if (new Set(normalized).size !== 7) throw new Error('validator set contains duplicate validators');
  if (!Number.isInteger(threshold) || threshold !== 5) throw new Error('production validator threshold must be 5-of-7');
  return Object.freeze([...normalized].sort());
}

export class ValidatorSetRegistry {
  #sets = new Map();
  #currentEpoch;
  constructor({ validators, threshold = 5, epoch = 1 }) {
    if (!Number.isSafeInteger(epoch) || epoch < 1) throw new Error('invalid initial validator epoch');
    this.#sets.set(epoch, Object.freeze({ epoch, threshold, validators: validateSet(validators, threshold) }));
    this.#currentEpoch = epoch;
  }
  get current() { return this.#sets.get(this.#currentEpoch); }
  get(epoch) { return this.#sets.get(epoch) ?? null; }
  rotate({ epoch, validators, threshold = 5 }) {
    if (epoch !== this.#currentEpoch + 1) throw new Error('validator epoch must increase by exactly one');
    const set = Object.freeze({ epoch, threshold, validators: validateSet(validators, threshold) });
    this.#sets.set(epoch, set);
    this.#currentEpoch = epoch;
    return set;
  }
}

export function createSigningRequest({ digest, epoch, expiresAt, now = Date.now() }) {
  const normalizedDigest = normalizeDigest(digest);
  if (!Number.isSafeInteger(epoch) || epoch < 1) throw new Error('invalid validator epoch');
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 15 * 60_000) throw new Error('signing request expiry must be within the next 15 minutes');
  const request = Object.freeze({ protocol: 'KUBOFUN_NATIVE_BRIDGE_V1', digest: normalizedDigest, epoch, expiresAt });
  const requestId = createHash('sha256').update(request.protocol + ':' + request.epoch + ':' + request.expiresAt + ':' + request.digest).digest('hex');
  return Object.freeze({ ...request, requestId });
}

// The verifier must perform real chain-specific cryptographic verification.
// Solana uses co-signing of the exact release transaction, not EIP-191 signatures.
export async function collectQuorum({ request, registry, attestations, verifyAttestation, now = Date.now() }) {
  if (!request || request.protocol !== 'KUBOFUN_NATIVE_BRIDGE_V1') throw new Error('unsupported signing request');
  if (normalizeDigest(request.digest) !== request.digest) throw new Error('non-canonical digest');
  if (!Number.isSafeInteger(request.expiresAt) || now >= request.expiresAt) throw new Error('signing request expired');
  const set = registry.get(request.epoch);
  if (!set || request.epoch !== registry.current.epoch) throw new Error('stale validator-set epoch');
  if (!Array.isArray(attestations) || typeof verifyAttestation !== 'function') throw new Error('attestations and verifier are required');
  const accepted = new Map();
  for (const attestation of attestations) {
    const validatorId = normalizeValidatorId(attestation?.validatorId);
    if (!set.validators.includes(validatorId)) throw new Error('attestation from unknown validator');
    if (accepted.has(validatorId)) throw new Error('duplicate validator attestation');
    if (attestation.epoch !== request.epoch || attestation.digest !== request.digest) throw new Error('attestation does not match signing request');
    if (typeof attestation.signature !== 'string' || attestation.signature.length === 0) throw new Error('missing validator signature');
    if (await verifyAttestation({ request, validatorId, signature: attestation.signature }) !== true) throw new Error('invalid validator signature');
    accepted.set(validatorId, attestation.signature);
  }
  if (accepted.size < set.threshold) throw new Error('validator quorum not reached');
  const signatures = [...accepted.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([validatorId, signature]) => ({ validatorId, signature }));
  return Object.freeze({ requestId: request.requestId, digest: request.digest, epoch: request.epoch, threshold: set.threshold, signatures: Object.freeze(signatures) });
}

// KMS/HSM boundary: callback must call a remote signer. Never load key bytes here.
export function createRemoteSigner({ validatorId, signDigest }) {
  const id = normalizeValidatorId(validatorId);
  if (typeof signDigest !== 'function') throw new Error('remote signing callback is required');
  return Object.freeze({
    validatorId: id,
    async sign(request, { now = Date.now() } = {}) {
      if (!request || request.protocol !== 'KUBOFUN_NATIVE_BRIDGE_V1') throw new Error('unsupported signing request');
      if (now >= request.expiresAt) throw new Error('signing request expired');
      const digest = normalizeDigest(request.digest);
      const signature = await signDigest({ digest, epoch: request.epoch, requestId: request.requestId });
      if (typeof signature !== 'string' || signature.length === 0) throw new Error('remote signer returned no signature');
      return Object.freeze({ validatorId: id, epoch: request.epoch, digest, signature });
    },
  });
}