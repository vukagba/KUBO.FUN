const SECRET_KEYS = /secret|private.?key|password|token|authorization|signature|mnemonic/i;

export function createBridgeTelemetry({ logger, metrics, alertSink, clock = Date.now }) {
  if (typeof logger?.info !== 'function' || typeof logger?.error !== 'function' ||
      typeof metrics?.increment !== 'function' || typeof alertSink?.send !== 'function') {
    throw new Error('logger, metrics and alert sink adapters are required');
  }
  function sanitize(value) {
    if (Array.isArray(value)) return value.map(sanitize);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SECRET_KEYS.test(key) ? '[REDACTED]' : sanitize(item)]));
  }
  return Object.freeze({
    event(name, fields = {}) { logger.info({ at: clock(), event: name, ...sanitize(fields) }); metrics.increment('kubofun_bridge_events_total', { event: name }); },
    failure(name, fields = {}) { logger.error({ at: clock(), event: name, ...sanitize(fields) }); metrics.increment('kubofun_bridge_failures_total', { event: name }); },
    async alert(name, fields = {}) { await alertSink.send({ at: clock(), severity: 'critical', event: name, ...sanitize(fields) }); },
  });
}
