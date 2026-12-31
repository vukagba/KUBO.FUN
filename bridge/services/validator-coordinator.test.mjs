import test from 'node:test';
import assert from 'node:assert/strict';
import { collectQuorum, createRemoteSigner, createSigningRequest, ValidatorSetRegistry } from './validator-coordinator.mjs';
const validators = Array.from({ length: 7 }, (_, i) => '0x' + String(i + 1).padStart(40, '0'));
const digest = 'ab'.repeat(32);
const registry = () => new ValidatorSetRegistry({ validators, threshold: 5, epoch: 1 });
const request = () => createSigningRequest({ digest, epoch: 1, expiresAt: 10_000, now: 1_000 });
const attestations = (count = 5) => validators.slice(0, count).map((validatorId, i) => ({ validatorId, epoch: 1, digest, signature: 'sig-' + i }));
const verify = async ({ signature }) => signature.startsWith('sig-');

test('creates canonical short-lived request', () => {
  const r = request(); assert.equal(r.protocol, 'KUBOFUN_NATIVE_BRIDGE_V1'); assert.equal(r.digest, digest); assert.equal(r.epoch, 1); assert.equal(r.requestId.length, 64);
  assert.throws(() => createSigningRequest({ digest, epoch: 1, expiresAt: 999, now: 1_000 }), /expiry/);
});
test('requires exactly seven distinct validators and 5-of-7', () => {
  assert.throws(() => new ValidatorSetRegistry({ validators: validators.slice(0, 6) }), /exactly seven/);
  assert.throws(() => new ValidatorSetRegistry({ validators: [...validators.slice(0, 6), validators[0]] }), /duplicate/);
  assert.throws(() => new ValidatorSetRegistry({ validators, threshold: 4 }), /5-of-7/);
});
test('collects five verified signatures in deterministic order', async () => {
  const result = await collectQuorum({ request: request(), registry: registry(), attestations: attestations(), verifyAttestation: verify, now: 2_000 });
  assert.equal(result.signatures.length, 5); assert.deepEqual(result.signatures.map(x => x.validatorId), validators.slice(0, 5));
});
test('rejects fewer than five approvals', async () => {
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: attestations(4), verifyAttestation: verify, now: 2_000 }), /quorum/);
});
test('rejects duplicate and unknown validators', async () => {
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: [...attestations(), attestations()[0]], verifyAttestation: verify, now: 2_000 }), /duplicate/);
  const unknown = [{ ...attestations()[0], validatorId: '0x' + '9'.repeat(40) }];
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: unknown, verifyAttestation: verify, now: 2_000 }), /unknown/);
});
test('rejects mismatched digest, epoch and invalid signatures', async () => {
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: [{ ...attestations()[0], digest: 'cd'.repeat(32) }], verifyAttestation: verify, now: 2_000 }), /does not match/);
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: [{ ...attestations()[0], epoch: 2 }], verifyAttestation: verify, now: 2_000 }), /does not match/);
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: attestations(), verifyAttestation: async () => false, now: 2_000 }), /invalid validator signature/);
});
test('rejects expired requests and stale epochs', async () => {
  await assert.rejects(collectQuorum({ request: request(), registry: registry(), attestations: attestations(), verifyAttestation: verify, now: 10_000 }), /expired/);
  const rotated = registry(); rotated.rotate({ epoch: 2, validators: [...validators].reverse(), threshold: 5 });
  await assert.rejects(collectQuorum({ request: request(), registry: rotated, attestations: attestations(), verifyAttestation: verify, now: 2_000 }), /stale/);
});
test('rotation advances exactly one epoch and retains historical set', () => {
  const sets = registry(); sets.rotate({ epoch: 2, validators: [...validators].reverse(), threshold: 5 });
  assert.equal(sets.current.epoch, 2); assert.equal(sets.get(1).epoch, 1);
  assert.throws(() => sets.rotate({ epoch: 4, validators, threshold: 5 }), /increase by exactly one/);
});
test('remote signer delegates to external KMS/HSM callback', async () => {
  let received; const signer = createRemoteSigner({ validatorId: validators[0], signDigest: async input => { received = input; return 'kms-signature'; } });
  const result = await signer.sign(request(), { now: 2_000 });
  assert.equal(result.signature, 'kms-signature'); assert.equal(received.digest, digest); assert.equal(result.validatorId, validators[0]);
  await assert.rejects(signer.sign(request(), { now: 10_000 }), /expired/);
});