# KuboFun Bridge Services — Steps 7–13

## Implemented foundations
- Finalized-event policy checks, allowlists, transfer fingerprints, journal state machine and destination-finality checks.
- Injected-RPC finality adapters and bounded replay-safe watcher orchestration.
- PostgreSQL store adapter and proposed schema; migration remains unapplied.
- Validator registry, 5-of-7 quorum, epochs and expiring signing requests.
- EVM EIP-191 signer-recovery adapter boundary and seven-operator quorum fan-out.
- Solana exact-message transaction co-signing adapter boundary.

## Tests
From this directory run: `npm test`.

## Production blockers
The network transports, mutual-TLS identities, RPC providers, EVM recovery library integration, Solana SDK integration, independent operators, KMS/HSM keys, persistent validator-set storage, testnet end-to-end runs and external audit are not deployed or complete. Do not enable funds.
