# Step 12 — validator operator and quorum coordination

## What this adds
- Exactly seven distinct validator identities and a 5-of-7 threshold.
- Monotonic validator-set epochs; rotations advance by exactly one epoch and historical sets remain readable.
- Short-lived signing requests bound to protocol v1, transfer digest, validator epoch and expiry (maximum 15 minutes).
- Quorum collection rejects unknown validators, duplicate identities, mismatched digest/epoch, expired requests and invalid signatures.
- A remote-signer adapter boundary that never handles or stores private-key bytes.
- Deterministic signature ordering for downstream EVM release construction.

## Chain-specific signing
**Ethereum / Base / Arbitrum:** the EVM bridge expects EIP-191 signatures over the 32-byte protocol digest. The production verifier must recover the signer address and compare it with the configured validator set. The coordinator injects a verifier callback; it does not pretend a generic boolean check is cryptographic verification.

**Solana:** the current Anchor program requires at least five configured validator accounts to be transaction signers. Operators must co-sign the exact Solana release transaction. Solana runtime signatures bind the transaction message, including the release instruction and arguments. Generic off-chain EVM signatures are not accepted by this program.

**Starknet ↔ Ethereum:** native Starknet Core message authentication remains separate from validator signatures. Validator quorum applies only to routes using the validator bridge model.

## Production requirements still outstanding
1. Deploy seven independently controlled operators with separate identities and infrastructure.
2. Connect each operator to its own KMS/HSM key and implement chain-specific signing and verification. No private keys in GitHub, application environment variables, Next.js, browser code or a shared relayer.
3. Persist validator epochs, signing requests, attestations and outcomes in the approved durable store. Step 11 schema has not been applied; this registry is in-process and not crash-safe.
4. Add authenticated operator transport, request authorization, rate limits, revocation, key rotation ceremonies and audit logs.
5. Add EVM signature-recovery tests with real cryptographic test keys, Solana transaction co-signing integration tests and Starknet route-specific tests.
6. Independently audit contract governance and validator operations before enabling funds.

## Safety status
This is tested coordination logic only. It does not create operators, provision KMS/HSM keys, connect RPCs, sign real transfers, submit transactions or make the bridge live. No production keys or funds are involved.