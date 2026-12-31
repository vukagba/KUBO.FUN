/** HTTPS JSON-RPC transport. Endpoint credentials remain in deployment configuration. */
export function createJsonRpcClient({ url, fetchImpl = globalThis.fetch, timeoutMs = 10_000, headers = {} }) {
  let target;
  try { target = new URL(url); } catch { throw new Error('valid RPC URL is required'); }
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('RPC URL must use HTTPS without embedded credentials');
  if (typeof fetchImpl !== 'function') throw new Error('fetch implementation is required');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) throw new Error('invalid RPC timeout');
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) throw new Error('RPC headers must be an object');
  let id = 0;
  return async function request(method, params = []) {
    if (typeof method !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(method) || !Array.isArray(params)) throw new Error('invalid JSON-RPC method or params');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('RPC request timed out')), timeoutMs);
    try {
      const response = await fetchImpl(target, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: controller.signal,
      });
      if (!response?.ok) throw new Error(`RPC HTTP ${response?.status ?? 'failure'}`);
      const payload = await response.json();
      if (payload?.jsonrpc !== '2.0' || payload.id !== id) throw new Error('RPC response identity mismatch');
      if (payload.error) throw new Error(payload.error.message ?? 'RPC request failed');
      if (!Object.prototype.hasOwnProperty.call(payload, 'result')) throw new Error('RPC response has no result');
      return payload.result;
    } finally {
      clearTimeout(timer);
    }
  };
}
