# Step 14 — Operator runtime foundation

## Added
- HTTP request handler for a validator operator's signing endpoint.
- Mutual-TLS client certificate authorization: the handler requires an encrypted, authorized TLS socket and an exact SHA-256 certificate fingerprint mapped to an explicitly allowlisted remote validator identity. The local validator identity is distinct from the caller identity; it does not trust forwarded headers.
- Canonical request validation, 15-minute expiry inherited from the protocol, per-requester rate limiting, and replay claims through an injected journal.
- Remote signer callback boundary; no private key bytes are read or stored.
- Health and readiness routes.
- RPC finality adapter boundary with chain identity checks, bounded timeout and injected chain-specific proof logic.
- PostgreSQL operator-request journal adapter using atomic unique claims and conditional completion; proposed schema is in `migrations/002_operator_requests.sql`.
- Readiness fails closed (503) until an external health callback confirms dependencies are ready.

## Required deployment wrapper
Mount `createOperatorHandler` only on a Node HTTPS server configured with `requestCert: true` and `rejectUnauthorized: true`. Provision and rotate certificates out of band. The handler's TLS socket checks are not a substitute for correct server TLS configuration.

## Not yet production-connected
- No real HTTPS listener, certificates, operator hosts, DNS, mTLS CA, RPC URLs, provider credentials or KMS/HSM integration are provisioned.
- Rate limiting is process-local in this foundation; production multi-instance deployments must use a shared limiter.
- The included in-memory journal is for tests only. Production requires a durable database adapter with atomic unique request claims and retention.
- The RPC adapter is injected; each chain still needs a tested live provider implementation and reorg/finality policy.
- No validator private keys are in this repository.
- No database migration has been applied. Both migration files are proposals for review only; no production database or Supabase project was changed.
- PostgreSQL adapter tests use a mock pool; live PostgreSQL concurrency and recovery tests remain required.

## Safety
Do not enable signing on mainnet or accept user funds until seven independent operators are provisioned, durable storage and chain RPC verification are tested, end-to-end testnet transfers pass, and an independent audit is complete.
