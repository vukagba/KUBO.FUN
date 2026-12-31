# KuboFun Validator and Relayer Services — Step 7

## What this step adds

- A transport-neutral validator core that rejects events unless the source chain marks them finalized and the configured confirmation threshold is met.
- Exact source bridge, destination bridge, chain, protocol-version, and token-pair allowlist checks.
- A deterministic internal fingerprint for idempotency.
- A relayer state machine: verified → queued → submitted → confirmed, with an explicit retryable-failure path.
- Automated Node.js tests and a GitHub Actions workflow.

## What it does not do yet

This is not a live validator network or a production relayer. It does not connect to RPC providers, independently observe blocks, sign attestations, store durable transfer state, submit transactions, or manage gas. The included in-memory journal is for tests only.

Production components still required:

1. Independent watcher processes for Ethereum, Base, Arbitrum, Starknet and Solana, each with chain-specific finality/reorg rules.
2. Durable database journal with unique constraints on source chain, source transaction, log index, and transfer nonce.
3. Independent validator signer service backed by KMS/HSM; private keys must never be in Next.js, browser bundles, or a shared relayer.
4. Signature verification and threshold collection with validator-set epoch/rotation support.
5. Permissionless relayer workers with idempotent destination submission, fee/gas policy, retries, receipt polling, and reconciliation.
6. Metrics, alerts, pause coordination, key rotation, and incident response.

## Canonical protocol v1

The shared transfer encoding is specified in `docs/bridge/PROTOCOL_V1.md`, implemented by `bridge/protocol/v1/protocol-v1.mjs`, and covered by `bridge/protocol/v1/test-vectors.json`. The EVM validator endpoint and Solana program now compute SHA-256 over the same fixed-width big-endian fields and domain string. EVM validators sign the resulting 32-byte digest using EIP-191; Solana validators independently verify that digest before co-signing the release transaction. Starknet ↔ Ethereum native messaging continues to use Starknet Core authentication and consumption.

The Node reference encoder and shared vector are a baseline, not proof of contract parity. CI must pass for the EVM, Solana and reference encoder, and cross-language test vectors must be independently verified before signing keys are connected or any route is enabled. This service core still does not sign or submit transactions.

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

These tests cover finality rejection, chain/bridge and asset allowlists, deterministic fingerprints, duplicate reservation, and destination-finality state transitions. They do not replace chain integration or security tests.