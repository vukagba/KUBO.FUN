import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeTelemetry } from './telemetry.mjs';

test('emits structured events and redacts credential-like fields', async () => {
  const logs = [], counts = [], alerts = [];
  const telemetry = createBridgeTelemetry({ logger: { info: x => logs.push(x), error: x => logs.push(x) }, metrics: { increment: (...x) => counts.push(x) }, alertSink: { send: async x => alerts.push(x) }, clock: () => 10 });
  telemetry.event('transfer_seen', { chain: 'solana', apiToken: 'do-not-log', amount: '1' });
  telemetry.failure('rpc_down', { privateKey: 'never-log' });
  await telemetry.alert('bridge_paused', { authorization: 'secret' });
  assert.equal(logs[0].apiToken, '[REDACTED]');
  assert.equal(logs[1].privateKey, '[REDACTED]');
  assert.equal(alerts[0].authorization, '[REDACTED]');
  assert.equal(counts.length, 2);
});
