import test from 'node:test';
import assert from 'node:assert/strict';
import { requestEvmQuorum } from './operator-mesh.mjs';
import { createEvmAttestationVerifier } from './evm-attestation.mjs';
import { collectSolanaReleaseSignatures } from './solana-cosign.mjs';
import { createSigningRequest, ValidatorSetRegistry } from './validator-coordinator.mjs';

const evmKeys = Array.from({ length: 7 }, (_, i) => '0x' + String(i + 1).padStart(40, '0'));
const digest = 'ab'.repeat(32);
const registry = () => new ValidatorSetRegistry({ validators: evmKeys, threshold: 5, epoch: 1 });
const request = () => createSigningRequest({ digest, epoch: 1, expiresAt: 10_000, now: 1_000 });
const fakeSignature = '0x' + '11'.repeat(65);

test('EVM adapter recovers and compares signer identity over digest bytes', async () => {
  let received;
  const verify = createEvmAttestationVerifier({ recoverAddress: async input => { received = input; return evmKeys[0]; } });
  assert.equal(await verify({ request: request(), validatorId: evmKeys[0], signature: fakeSignature }), true);
  assert.equal(received.message.length, 32);
  assert.equal(await verify({ request: request(), validatorId: evmKeys[1], signature: fakeSignature }), false);
  assert.equal(await verify({ request: request(), validatorId: evmKeys[0], signature: 'bad' }), false);
});

test('EVM operator mesh gathers a verified 5-of-7 quorum', async () => {
  const operators = evmKeys.map((validatorId, i) => ({
    validatorId,
    requestSigning: async ({ request: r }) => {
      if (i > 4) throw new Error('offline operator');
      return { validatorId, epoch: r.epoch, digest: r.digest, signature: 'sig-' + i };
    },
  }));
  const verifyAttestation = async ({ signature }) => signature.startsWith('sig-');
  const result = await requestEvmQuorum({ request: request(), registry: registry(), operators, verifyAttestation, now: 2_000 });
  assert.equal(result.signatures.length, 5);
});

test('EVM operator mesh rejects identity substitution and insufficient quorum', async () => {
  const operators = evmKeys.map((validatorId, i) => ({
    validatorId,
    requestSigning: async ({ request: r }) => ({
      validatorId: i === 0 ? evmKeys[1] : validatorId,
      epoch: r.epoch, digest: r.digest, signature: 'sig-' + i,
    }),
  }));
  await assert.rejects(requestEvmQuorum({
    request: request(), registry: registry(), operators,
    verifyAttestation: async () => true, now: 2_000,
  }), /quorum/);
});

test('Solana co-signing requires exact seven keys and five verified signatures', async () => {
  const keys = ['11111111111111111111111111111111','Vote111111111111111111111111111111111111111','Stake11111111111111111111111111111111111111','SysvarRent111111111111111111111111111111111','SysvarC1ock11111111111111111111111111111111','ComputeBudget111111111111111111111111111111','AddressLookupTab1e1111111111111111111111111'];
  const result = await collectSolanaReleaseSignatures({
    validatorPublicKeys: keys,
    buildExactMessage: async () => new Uint8Array([1,2,3,4]),
    requestTransactionSignature: async ({ validatorId }) => 'signature:' + validatorId,
    verifyTransactionSignature: async ({ signature }) => signature.startsWith('signature:'),
  });
  assert.equal(result.signatures.length, 7);
  assert.equal(result.messageHash.length, 64);
  await assert.rejects(collectSolanaReleaseSignatures({
    validatorPublicKeys: keys.slice(0, 6),
    buildExactMessage: async () => new Uint8Array([1]),
    requestTransactionSignature: async () => 'sig',
    verifyTransactionSignature: async () => true,
  }), /exactly seven/);
});

test('Solana co-signing fails closed below threshold or on bad signatures', async () => {
  const keys = ['11111111111111111111111111111111','Vote111111111111111111111111111111111111111','Stake11111111111111111111111111111111111111','SysvarRent111111111111111111111111111111111','SysvarC1ock11111111111111111111111111111111','ComputeBudget111111111111111111111111111111','AddressLookupTab1e1111111111111111111111111'];
  await assert.rejects(collectSolanaReleaseSignatures({
    validatorPublicKeys: keys,
    buildExactMessage: async () => new Uint8Array([9]),
    requestTransactionSignature: async ({ validatorId, index }) => validatorId === keys[0] ? 'bad' : 'sig',
    verifyTransactionSignature: async ({ signature }) => signature === 'sig',
  }), /quorum/);
});
