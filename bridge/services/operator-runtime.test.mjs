import { createHash } from 'node:crypto';
import { createSigningRequest } from './validator-coordinator.mjs';

const MAX_BODY_BYTES = 16 * 1024;
const FINGERPRINT = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/i;

function json(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('invalid JSON body'), { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('JSON object required'), { status: 400 });
  }
  return body;
}

function normalizedFingerprint(value) {
  if (typeof value !== 'string' || !FINGERPRINT.test(value)) throw new Error('invalid configured certificate fingerprint');
  return value.replaceAll(':', '').toUpperCase();
}

export function createOperatorHandler({
  validatorId,
  certificatePeers,
  authorizedRequesters,
  signDigest,
  journal,
  now = () => Date.now(),
  rateLimit = 30,
  rateWindowMs = 60_000,
  isReady = () => false,
}) {
  if (typeof validatorId !== 'string' || !validatorId) throw new Error('validatorId is required');
  if (!certificatePeers || typeof certificatePeers !== 'object') throw new Error('certificate peer allowlist is required');
  if (!Array.isArray(authorizedRequesters) || authorizedRequesters.length < 1 || authorizedRequesters.some(id => typeof id !== 'string' || !id || id === validatorId) || new Set(authorizedRequesters).size !== authorizedRequesters.length) {
    throw new Error('authorizedRequesters must list distinct remote validator identities');
  }
  if (typeof signDigest !== 'function') throw new Error('remote KMS/HSM signDigest callback is required');
  if (typeof journal?.claimRequest !== 'function' || typeof journal?.completeRequest !== 'function') {
    throw new Error('persistent operator journal adapter is required');
  }
  if (typeof isReady !== 'function') throw new Error('isReady callback must be a function');
  if (!Number.isSafeInteger(rateLimit) || rateLimit < 1 || !Number.isSafeInteger(rateWindowMs) || rateWindowMs < 1) {
    throw new Error('invalid rate limit configuration');
  }

  const peers = new Map(Object.entries(certificatePeers).map(([fingerprint, id]) => [
    normalizedFingerprint(fingerprint), id,
  ]));
  const requesterSet = new Set(authorizedRequesters);
  if (peers.size === 0 || [...peers.values()].some(id => !requesterSet.has(id))) {
    throw new Error('every client certificate must map to an authorized remote validator');
  }

  const windows = new Map();
  const ready = () => isReady() === true;

  return async function operatorHandler(req, res) {
    const path = new URL(req.url ?? '/', 'https://operator.invalid').pathname;
    if (req.method === 'GET' && path === '/healthz') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && path === '/readyz') return json(res, ready() ? 200 : 503, { ready: ready() });
    if (req.method !== 'POST' || path !== '/v1/sign') return json(res, 404, { error: 'not_found' });

    // This handler must be mounted on an HTTPS server configured with
    // requestCert:true and rejectUnauthorized:true. Never trust forwarded headers.
    const socket = req.socket;
    if (!socket?.encrypted || socket.authorized !== true) return json(res, 401, { error: 'mutual_tls_required' });
    const cert = socket.getPeerCertificate?.();
    const fingerprint = String(cert?.fingerprint256 ?? '').replaceAll(':', '').toUpperCase();
    const authenticatedValidator = peers.get(fingerprint);
    if (!authenticatedValidator || !requesterSet.has(authenticatedValidator)) return json(res, 403, { error: 'peer_not_authorized' });

    const timestamp = now();
    const window = windows.get(authenticatedValidator);
    if (!window || timestamp - window.startedAt >= rateWindowMs) {
      windows.set(authenticatedValidator, { startedAt: timestamp, count: 1 });
    } else {
      if (window.count >= rateLimit) return json(res, 429, { error: 'rate_limited' });
      window.count += 1;
    }

    let body;
    try { body = await readJson(req); }
    catch (error) { return json(res, error.status ?? 400, { error: error.message }); }

    let expected;
    try {
      expected = createSigningRequest({
        digest: body.digest,
        epoch: body.epoch,
        expiresAt: body.expiresAt,
        now: timestamp,
      });
      if (body.protocol !== expected.protocol || body.requestId !== expected.requestId) {
        return json(res, 400, { error: 'invalid_or_noncanonical_signing_request' });
      }
    } catch (error) {
      return json(res, 400, { error: error.message });
    }

    try {
      const claimed = await journal.claimRequest({
        requestId: expected.requestId,
        validatorId,
        digest: expected.digest,
        epoch: expected.epoch,
        expiresAt: expected.expiresAt,
      });
      if (claimed !== true) return json(res, 409, { error: 'request_replayed' });

      const signature = await signDigest({
        digest: expected.digest,
        epoch: expected.epoch,
        requestId: expected.requestId,
      });
      if (typeof signature !== 'string' || signature.length === 0) {
        throw new Error('remote signer returned no signature');
      }
      await journal.completeRequest({ requestId: expected.requestId, validatorId, completedAt: now() });
      return json(res, 200, {
        validatorId,
        protocol: expected.protocol,
        requestId: expected.requestId,
        digest: expected.digest,
        epoch: expected.epoch,
        signature,
      });
    } catch {
      return json(res, 503, { error: 'signing_unavailable' });
    }
  };
}

/** Minimal test/development journal only. Production must inject PostgreSQL or another durable store. */
export class InMemoryOperatorJournal {
  #requests = new Set();
  async claimRequest({ requestId, validatorId }) {
    const key = createHash('sha256').update(requestId + ':' + validatorId).digest('hex');
    if (this.#requests.has(key)) return false;
    this.#requests.add(key);
    return true;
  }
  async completeRequest() { return true; }
}

test('HTTPS server factory enforces mutual TLS and injected certificates', () => {
  let options;
  const handler = () => {};
  const server = createOperatorHttpsServer({
    tls: { key: 'private-key-injected', cert: 'server-cert-injected', ca: 'trusted-client-ca' },
    handler,
    createServer: (opts, callback) => { options = opts; assert.equal(callback, handler); return { listen() {} }; },
  });
  assert.equal(options.requestCert, true);
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.minVersion, 'TLSv1.2');
  assert.equal(options.key, 'private-key-injected');
  assert.ok(server);
  assert.throws(() => createOperatorHttpsServer({ tls: {}, handler }), /TLS key/);
});
