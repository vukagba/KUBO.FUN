# KuboFun Validator, Finality and Watcher Services — Steps 7–10

## What Steps 7–9 add

- A transport-neutral validator core that rejects events unless the source chain marks them finalized and the configured confirmation threshold is met.
- Exact source bridge, destination bridge, chain, protocol-version, and token-pair allowlist checks.
- A deterministic internal fingerprint for idempotency.
- A relayer state machine: verified → queued → submitted → confirmed, with an explicit retryable-failure path.
- Automated Node.js tests and a GitHub Actions workflow.
- Canonical protocol v1 transfer encoding and shared SHA-256 digest vector.
- Chain-specific RPC finality adapters for EVM, Solana and Starknet, with injectable RPC transport for deterministic tests.\n- Step 10 watcher orchestration with bounded scans, independent RPC finality checks, durable-journal interface, replay-safe cursor checkpoints, and failure-safe batch handling.

## What it does not do yet

The watcher runner is orchestration only; chain-specific live scanners, durable database adapters, independent RPC infrastructure and production operations are still required. No live RPC endpoints are configured. The system still does not independently operate validator signers, store durable transfer state, submit transactions, or manage gas. The included in-memory journal is for tests only.

Production components still required:

1. Independent watcher processes for Ethereum, Base, Arbitrum, Starknet and Solana, each with chain-specific finality/reorg rules.
2. Durable database journal with unique constraints on source chain, source transaction, log index, and transfer nonce.
3. Independent validator signer service backed by KMS/HSM; private keys must never be in Next.js, browser bundles, or a shared relayer.
4. Signature verification and threshold collection with validator-set epoch/rotation support.
5. Permissionless relayer workers with idempotent destination submission, fee/gas policy, retries, receipt polling, and reconciliation.
6. Metrics, alerts, pause coordination, key rotation, and incident response.

## Canonical protocol v1

The shared transfer encoding is specified in `docs/bridge/PROTOCOL_V1.md`, implemented by `bridge/protocol/v1/protocol-v1.mjs`, and covered by `bridge/protocol/v1/test-vectors.json`. The EVM validator endpoint and Solana program now compute SHA-256 over the same fixed-width big-endian fields and domain string. EVM validators sign the resulting 32-byte digest using EIP-191; Solana validators independently verify that digest before co-signing the release transaction. Starknet ↔ Ethereum native messaging continues to use Starknet Core authentication and consumption.

The Node reference encoder and shared vector are tested in CI. Solidity and Rust contain matching digest implementations and tests; their CI results must pass before signing keys are connected or any route is enabled. This service core still does not sign or submit transactions.

## Step 9: chain-specific finality adapters

`chain-finality.mjs` provides injected-RPC adapters for EVM receipts/checkpoints or explicit confirmation fallback, Solana finalized signature status, and Starknet transaction status. These helpers verify transaction finality evidence only; independent watchers must still validate bridge emitters, decoded event fields, token mappings, source reorgs, and protocol digest before reserving or signing a transfer. Starknet validator routes require `ACCEPTED_ON_L1`; native Starknet Core message lifecycle must additionally be checked by its dedicated watcher.

## Required finality behavior

- Ethereum: wait for the configured finalized checkpoint policy; do not treat a receipt as finality by itself.
- Base and Arbitrum: use chain-specific safe/finalized semantics and a conservative confirmation policy; never copy Ethereum settings blindly.
- Solana: require finalized commitment and verify the source transaction/log index against the configured program.
- Starknet: verify L1/L2 message lifecycle and proven state update for native messaging; validator routes need a separate finality adapter.
- On reorg, invalidate the unfinalized observation and never sign it.

## Test

From the repository root:

    cd bridge/services
    npm test
    node --test ../protocol/v1/*.test.mjs
    node --test chain-finality.test.mjs

These tests cover finality rejection, chain/bridge and asset allowlists, deterministic fingerprints, duplicate reservation, and destination-finality state transitions. They do not replace chain integration or security tests.\n\n## Step 10: independent watcher orchestration\n\n`watcher.mjs` accepts a chain-specific scanner, finality verifier, durable journal and cursor store. It never trusts scanner-supplied finality, revalidates each event, reserves verified transfers before checkpointing, and refuses to advance the cursor when any event fails. It is deliberately unable to sign or submit destination transactions. See `WATCHERS.md` for the five-chain deployment requirements.\n

## Step 11: durable journal and recovery store

`postgres-store.mjs` implements a PostgreSQL-backed transfer journal, row-locked state transitions and compare-and-swap watcher cursors. The proposed schema is in `migrations/001_bridge_journal.sql`; it has **not** been applied. The adapter accepts an injected PostgreSQL pool and does not bundle credentials or a database driver. See `DURABLE_STORAGE.md` for approval and production gates. Tests use a mock pool; live PostgreSQL concurrency and recovery tests remain outstanding.
