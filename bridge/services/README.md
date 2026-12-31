# KuboFun Bridge Services — Steps 7–14

## Implemented foundations
- Finalized-event policy checks, allowlists, transfer fingerprints, journal state machine and destination-finality checks.
- Injected-RPC finality adapters and bounded replay-safe watcher orchestration.
- PostgreSQL store adapter and proposed schema; migration remains unapplied.
- Validator registry, 5-of-7 quorum, epochs and expiring signing requests.
- EVM EIP-191 signer-recovery adapter boundary and seven-operator quorum fan-out.
- Solana exact-message transaction co-signing adapter boundary.
- Operator HTTP handler foundation with mutual-TLS peer certificate allowlisting for explicitly authorized remote validators, bounded request bodies, expiry/canonical request checks, replay claims, process-local rate limiting, fail-closed readiness and remote signer callback.
- Chain RPC finality adapter boundary with request timeouts and chain identity checks.
- PostgreSQL operator-request journal adapter with atomic replay claims; schema proposal is `migrations/002_operator_requests.sql`.

## Tests
From this directory run: `npm test`.

## Production blockers
The operator HTTPS listeners, mutual-TLS certificates/CA, RPC providers, EVM recovery library integration, Solana SDK integration, independent operators, KMS/HSM keys, durable operator journal, persistent validator-set storage, testnet end-to-end runs and external audit are not deployed or complete. The included in-memory operator journal is test-only. PostgreSQL adapters are implemented but not connected to a live database; both SQL migrations remain unapplied proposals. Do not enable funds.
