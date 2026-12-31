# Steps 15–20 — RPC, workers, relaying and operations foundations

These steps extend the native KuboFun bridge service code. They are deployable integration interfaces and tested orchestration, not a claim that public RPC endpoints, operator machines, secrets, database services or testnet deployments have been provisioned.

## Step 15 — Operator transport and chain scanners
- Added an HTTPS mutual-TLS operator transport. CA/client certificates and private key are injected at runtime; the repository contains none.
- Added bounded EVM log, Solana finalized-transaction and Starknet event scanner adapters. ABI/event decoders and RPC credentials are supplied by deployment configuration.
- Tests verify request bounds, finalized Solana transaction retrieval and Starknet pagination.

## Step 16 — Leased worker runtime
- Added lease-guarded worker execution and a PostgreSQL lease adapter with fencing tokens.
- Worker task does not run when a lease is unavailable. Release is conditional on owner and fencing token.
- The adapter targets the proposed bridge watcher lease schema. No migration was applied; live multi-worker PostgreSQL tests remain required.

## Step 17 — Destination relayer runtime
- Added idempotency-key submission boundary, risk-policy gate, transient failure classification and destination-finality confirmation.
- A transfer remains submitted until destination finality is independently proven.
- Destination-specific transaction builders, gas funding, nonce management and live RPC submitters still need chain integration.

## Step 18 — Fail-closed risk policy
- Added global pause, explicit source/destination asset mapping and per-route amount ceilings.
- Unknown routes, assets, malformed amounts and paused state reject transfers.
- Daily aggregate accounting and limits must be enforced by a shared atomic store before production.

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
