# Steps 15–20 — RPC, workers, relaying and operations foundations

These steps extend the native KuboFun bridge service code. They are deployable integration interfaces and tested orchestration, not a claim that public RPC endpoints, operator machines, secrets, database services or testnet deployments have been provisioned.

## Step 15 — Operator transport and chain scanners
- Added an HTTPS mutual-TLS operator transport and server factory. CA/server/client certificates and private key are injected at runtime; the repository contains none.
- Added a bounded HTTPS JSON-RPC transport with request timeout, response-ID validation and no embedded endpoint credentials.
- Added bounded EVM log, Solana finalized-transaction and Starknet event scanner adapters. ABI/event decoders and RPC credentials are supplied by deployment configuration.
- Tests verify request bounds, finalized Solana transaction retrieval and Starknet pagination.

## Step 16 — Leased worker runtime
- Added lease-guarded worker execution and a PostgreSQL lease adapter with monotonically increasing fencing tokens.
- Watcher cursor checkpoints verify the active worker identity and fencing token in the same database update, preventing stale workers from advancing a cursor.
- The adapter targets the proposed bridge watcher lease schema and requires migration 003 to add the fencing-token column. No migration was applied; live multi-worker PostgreSQL tests remain required.

## Step 17 — Destination relayer runtime
- Added idempotency-key submission boundary, risk-policy gate and destination-finality confirmation. Destination transaction hashes are persisted before confirmation.
- Only definitive pre-broadcast failures can be retried automatically. Ambiguous timeouts/provider disconnects remain submitted for reconciliation; the relayer will not blindly resend and risk duplicate transfers.
- Destination-specific transaction builders, gas funding, nonce management and live RPC submitters still need chain integration.

## Step 18 — Fail-closed risk policy
- Added global pause, explicit source/destination asset mapping and per-route amount ceilings.
- Unknown routes, assets, malformed amounts and paused state reject transfers.
- Daily aggregate caps use a PostgreSQL atomic reservation adapter and proposed migration 004. No migration was applied and live shared-database concurrency testing remains required.

## Step 19 — Monitoring and incident signals
- Added structured event/failure telemetry, counters and critical alert sink interface.
- Credential-like fields are redacted before logs or alerts.
- Production dashboards, paging integration, SLOs, alert thresholds and incident runbooks remain deployment work.

## Step 20 — Route verification harness and release gates
- Added tests for individual RPC scanners, leases, relayer transitions, risk checks and telemetry.
- Full cross-chain testnet transfers are not yet run. A route harness must be wired to actual RPC providers, deployed testnet contracts, independently operated validators, funded test wallets and live receipt checks.
- No production database migration, mainnet deployment or user-fund activation has occurred.

## Mandatory production gates
1. Implement and review chain-specific ABI/account decoders for all five networks.
2. Provision seven independently administered validator nodes and mTLS trust roots.
3. Connect independent RPC providers and validate chain ID, canonicality and finality/reorg windows.
4. Apply reviewed database migrations only after explicit approval and test concurrency/recovery against real PostgreSQL.
5. Deploy testnet contracts with non-placeholder program IDs and multisig-controlled administration.
6. Complete deposits and withdrawals in both directions for every supported route; verify amounts, fees, replay protection, failure recovery and pause behavior.
7. Obtain independent security audit and resolve all findings.
8. Only then consider a separately approved mainnet release. Keep all production signing and transfers disabled until these gates are closed.
