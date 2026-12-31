import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createOperatorHandler, InMemoryOperatorJournal } from './operator-runtime.mjs';
import { createSigningRequest } from './validator-coordinator.mjs';

const fingerprint = 'AA:'.repeat(31) + 'AA';
const digest = 'ab'.repeat(32);
function makeReq({authorized = true, encrypted = true, fingerprint256 = fingerprint, body = {}} = {}) {
  const req = new EventEmitter();
  req.method = 'POST';
  req.url = '/v1/sign';
  req.socket = { encrypted, authorized, getPeerCertificate: () => ({ fingerprint256 }) };
  req[Symbol.asyncIterator] = async function* () { yield Buffer.from(JSON.stringify(body)); };
  return req;
}
function makeRes() {
  return { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = JSON.parse(body); } };
}
const validRequest = () => createSigningRequest({ digest, epoch: 3, expiresAt: 5000, now: 1000 });

test('requires TLS-authenticated allowlisted peer', async () => {
  const handler = createOperatorHandler({ validatorId: 'validator-1', certificatePeers: { [fingerprint]: 'validator-1' }, signDigest: async () => 'sig', journal: new InMemoryOperatorJournal(), now: () => 1000 });
  for (const req of [makeReq({ encrypted: false }), makeReq({ authorized: false }), makeReq({ fingerprint256: 'BB:'.repeat(31) + 'BB' })]) {
    const res = makeRes(); await handler(req, res); assert.ok([401, 403].includes(res.status));
  }
});

test('accepts a valid request once and rejects replay', async () => {
  const journal = new InMemoryOperatorJournal();
  const handler = createOperatorHandler({ validatorId: 'validator-1', certificatePeers: { [fingerprint]: 'validator-1' }, signDigest: async () => 'sig-1', journal, now: () => 1000 });
  const request = { ...validRequest() };
  const first = makeRes(); await handler(makeReq({ body: request }), first);
  assert.equal(first.status, 200); assert.equal(first.body.signature, 'sig-1');
  const replay = makeRes(); await handler(makeReq({ body: request }), replay);
  assert.equal(replay.status, 409);
});

test('rejects expired and malformed signing requests', async () => {
  const handler = createOperatorHandler({ validatorId: 'validator-1', certificatePeers: { [fingerprint]: 'validator-1' }, signDigest: async () => 'sig', journal: new InMemoryOperatorJournal(), now: () => 6000 });
  const expired = makeRes(); await handler(makeReq({ body: { ...validRequest(), expiresAt: 5000 } }), expired);
  assert.equal(expired.status, 400);
  const malformed = makeRes(); await handler(makeReq({ body: { protocol: 'bad' } }), malformed);
  assert.equal(malformed.status, 400);
});

test('enforces per-validator rate limit', async () => {
  const handler = createOperatorHandler({ validatorId: 'validator-1', certificatePeers: { [fingerprint]: 'validator-1' }, signDigest: async () => 'sig', journal: new InMemoryOperatorJournal(), now: () => 1000, rateLimit: 1 });
  const body = validRequest();
  const first = makeRes(); await handler(makeReq({ body }), first);
  const second = makeRes(); await handler(makeReq({ body: { ...body, requestId: 'different' } }), second);
  assert.equal(second.status, 429);
});

test('health endpoints do not expose signing capability', async () => {
  const handler = createOperatorHandler({ validatorId: 'validator-1', certificatePeers: { [fingerprint]: 'validator-1' }, signDigest: async () => 'sig', journal: new InMemoryOperatorJournal() });
  const req = new EventEmitter(); req.method = 'GET'; req.url = '/healthz';
  const res = makeRes(); await handler(req, res);
  assert.equal(res.status, 200); assert.deepEqual(res.body, { status: 'ok' });
});

test('readiness fails closed unless external dependencies confirm ready', async () => {
  const handler = createOperatorHandler({ validatorId: 'validator-1', certificatePeers: { [fingerprint]: 'validator-1' }, signDigest: async () => 'sig', journal: new InMemoryOperatorJournal() });
  const req = new EventEmitter(); req.method = 'GET'; req.url = '/readyz';
  const res = makeRes(); await handler(req, res);
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { ready: false });
});
