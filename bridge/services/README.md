# KuboFun Bridge Services — Steps 7–12

## Implemented foundations
- Finalized-event policy checks, chain/bridge/token allowlists and deterministic transfer fingerprints.
- Transfer journal state machine and destination-finality checks.
- Injected-RPC finality adapters for EVM, Solana and Starknet.
- Bounded watcher orchestration with independent finality checks and replay-safe cursor checkpoints.
- PostgreSQL store adapter and proposed transfer-journal/cursor schema. The migration has not been applied.
- Validator coordination: seven unique identities, 5-of-7 threshold, monotonic epochs, expiring signing requests, verifier callback and remote KMS/HSM signer boundary.

## Test
From this directory run: npm test

## Chain-specific signing
- Ethereum, Base and Arbitrum use EIP-191 signatures over the protocol v1 32-byte digest. Production adapters must perform actual ECDSA recovery and validator-address matching.
- Solana requires five configured validator transaction signers on the exact release transaction. Generic off-chain signatures are not accepted by the current Anchor program.
- Starknet ↔ Ethereum native messages use Starknet Core authentication; validator signing is a separate route model.

## Not production-ready
No independent operator network, KMS/HSM keys, live RPC scanners, transaction submitters, approved database migration, crash-safe validator registry, testnet E2E or external audit is complete. Do not enable deposits or releases until those gates are closed.