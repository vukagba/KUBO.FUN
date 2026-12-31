# Step 13 — chain-specific signing adapters and operator communication

## EVM signing
- `createEvmAttestationVerifier` accepts a maintained Ethereum-library recovery callback and checks the recovered EIP-191 signer against the active validator address.
- The callback receives the raw 32 digest bytes. It must implement the same EIP-191 bytes32 signing convention as `KuboFunValidatorBridge.release`.
- No hand-written secp256k1 recovery or private key handling is included.

## Solana co-signing
- `collectSolanaReleaseSignatures` builds one exact serialized transaction message using a Solana SDK callback.
- The same message bytes and SHA-256 message fingerprint are sent to each configured operator.
- Each operator signs as a Solana transaction signer; a Solana SDK verification callback validates the returned signature against the exact message.
- Five valid signatures are required. The transaction builder must place signer accounts in the program's required sorted order and assemble the transaction without changing the message after signatures are collected.

## Operator communication
- `requestEvmQuorum` fans out a signing request to all seven configured operator transports, binds each response to the expected validator identity, verifies signatures and accepts a verified 5-of-7 quorum.
- Network transport is injected. Production transports must use authenticated operator identities (prefer mutual TLS), strict endpoint allowlists, request authentication, timeouts, rate limits and audit logging.
- Failed or offline operators are excluded; identity substitution, mismatched requests and invalid signatures are rejected.

## Security boundary
This step supplies tested adapter contracts and orchestration, not a deployed network. No HTTP listener, public endpoint, TLS certificate, RPC connection, wallet, KMS/HSM key or production secret was provisioned. A real EVM recovery library and Solana SDK must be wired by the deployment layer and integration-tested before use.
