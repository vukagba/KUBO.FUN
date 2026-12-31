# KuboFun Bridge Services — Steps 7–20

## Implemented foundations
- Finalized-event policy checks, asset/bridge allowlists, deterministic transfer fingerprints and journal state transitions.
- Injected RPC finality adapters and replay-safe watcher orchestration.
- PostgreSQL transfer journal, cursor and operator-request adapters; proposed schemas remain unapplied.
- Seven-validator registry, 5-of-7 quorum, epochs, expiring requests and chain-specific signing adapter boundaries.
- Mutual-TLS operator request handler with explicit remote-validator identity allowlist, bounded bodies, expiry, replay checks and remote KMS/HSM callback.
- Mutual-TLS HTTPS operator server factory and client transport with externally injected CA/certificates/key material; bounded HTTPS JSON-RPC transport with timeouts and response-ID validation.
- Bounded EVM log, Solana finalized-signature and Starknet paginated event scanner adapters.
- Leased worker runtime and PostgreSQL watcher lease adapter with fencing tokens; migration proposal at migrations/003_watcher_lease_fencing.sql.
- Destination relayer orchestration with idempotency key, persisted destination hashes and finality confirmation. Only definitive pre-broadcast failures are retried; ambiguous outcomes are held for reconciliation to avoid duplicate transfers.
- Fail-closed global pause, route amount ceilings, explicit asset mapping and atomic UTC-day aggregate cap reservation adapter; migration proposal 004.
- Structured telemetry, counters, critical alert sink and credential redaction.
- Deterministic route processor harness composing source finality, journal reservation, quorum and relayer.

## Tests
From this directory run: npm test. The GitHub Actions workflow also runs the shared protocol-v1 test vectors.

## Important limits
These are integration foundations, not a live bridge service. Chain-specific event decoders, deployed contract addresses, independent RPC providers, HTTPS listeners, CA/certificates, seven independently administered operator hosts, KMS/HSM keys, destination transaction builders, gas/nonce managers and live monitoring have not been provisioned. The RPC and scanner adapters require deployment-supplied provider/decoder callbacks.

The in-memory journal is test-only. PostgreSQL adapters have mock-pool tests; migrations 001–004 are proposals only and have not been applied. Daily aggregate cap SQL and adapter are implemented but not connected to a live shared PostgreSQL database; concurrency and recovery tests remain required.

The route harness uses injected test doubles; it is not a testnet transfer. Anchor integration tests, Starknet bridge-specific tests, all-route testnet E2E and independent external audit remain mandatory. No production signing or user-fund transfers are enabled.
