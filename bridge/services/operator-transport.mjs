import https from 'node:https';

const MAX_RESPONSE_BYTES = 16 * 1024;

export function createMutualTlsOperatorTransport({ url, ca, cert, key, timeoutMs = 10_000 }) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !target.hostname || target.username || target.password) {
    throw new Error('operator URL must be HTTPS without embedded credentials');
  }
  if (![ca, cert, key].every(value => typeof value === 'string' || Buffer.isBuffer(value))) {
    throw new Error('CA certificate, client certificate and private key must be injected');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) throw new Error('invalid timeout');
  const agent = new https.Agent({ ca, cert, key, rejectUnauthorized: true, minVersion: 'TLSv1.2' });

  return Object.freeze({
    async requestSigning({ request }) {
      const body = Buffer.from(JSON.stringify(request));
      return new Promise((resolve, reject) => {
        const req = https.request(target, {
          method: 'POST',
          agent,
          headers: { 'content-type': 'application/json', 'content-length': body.length },
          timeout: timeoutMs,
        }, res => {
          const chunks = [];
          let size = 0;
          res.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              res.destroy(new Error('operator response too large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            let payload;
            try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
            catch { reject(new Error('operator returned invalid JSON')); return; }
            if (res.statusCode !== 200) { reject(new Error(`operator HTTP ${res.statusCode}`)); return; }
            resolve(payload);
          });
        });
        req.on('timeout', () => req.destroy(new Error('operator request timed out')));
        req.on('error', reject);
        req.end(body);
      });
    },
    close() { agent.destroy(); },
  });
}
