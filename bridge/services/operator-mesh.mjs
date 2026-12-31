import { collectQuorum } from './validator-coordinator.mjs';

/**
 * Fan out one short-lived signing request to the seven independently operated
 * validator endpoints. Each endpoint/transport must authenticate its peer
 * (prefer mutual TLS) and bind the response identity to the configured operator.
 */
export async function requestEvmQuorum({
  request,
  registry,
  operators,
  verifyAttestation,
  now = Date.now(),
}) {
  const set = registry.get(request?.epoch);
  if (!set || request.epoch !== registry.current.epoch) throw new Error('stale validator-set epoch');
  if (!Array.isArray(operators) || operators.length !== 7) throw new Error('exactly seven operator transports are required');
  const byId = new Map();
  for (const operator of operators) {
    const id = String(operator?.validatorId ?? '').toLowerCase();
    if (!set.validators.includes(id) || byId.has(id) || typeof operator.requestSigning !== 'function') {
      throw new Error('operator transport identity is invalid or duplicated');
    }
    byId.set(id, operator);
  }
  if (byId.size !== 7) throw new Error('operator transports must cover the active validator set');

  const responses = await Promise.allSettled(set.validators.map(async validatorId => {
    const operator = byId.get(validatorId);
    const response = await operator.requestSigning({ request });
    if (!response || String(response.validatorId).toLowerCase() !== validatorId) throw new Error('operator response identity mismatch');
    if (response.epoch !== request.epoch || response.digest !== request.digest) throw new Error('operator response is for a different request');
    if (typeof response.signature !== 'string' || response.signature.length === 0) throw new Error('operator returned no signature');
    const valid = await verifyAttestation({ request, validatorId, signature: response.signature });
    if (valid !== true) throw new Error('operator signature verification failed');
    return { validatorId, epoch: response.epoch, digest: response.digest, signature: response.signature };
  }));

  const attestations = responses.filter(result => result.status === 'fulfilled').map(result => result.value);
  return collectQuorum({ request, registry, attestations, verifyAttestation, now });
}
