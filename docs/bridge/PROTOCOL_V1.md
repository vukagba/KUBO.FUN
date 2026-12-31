# KuboFun Bridge Transfer Protocol v1

Status: canonical encoding specification and reference implementation; contract adoption and shared-vector verification are in progress. Do not enable signing or real transfers until every route passes the same vectors.

## Canonical transfer digest

Hash: SHA-256 over the exact packed byte sequence below. No ABI padding, JSON, delimiters, or implicit conversions are permitted.

| Field | Width | Encoding |
|---|---:|---|
| Domain | 24 bytes | ASCII `KUBOFUN_NATIVE_BRIDGE_V1` |
| Source chain ID | 8 bytes | unsigned integer, big-endian |
| Source bridge | 32 bytes | raw address bytes, left-zero-padded for 20-byte EVM addresses |
| Destination chain ID | 8 bytes | unsigned integer, big-endian |
| Destination bridge | 32 bytes | raw address bytes, left-zero-padded for 20-byte EVM addresses |
| Source token | 32 bytes | raw address bytes, left-zero-padded for 20-byte EVM addresses |
| Destination token | 32 bytes | raw address bytes, left-zero-padded for 20-byte EVM addresses |
| Recipient | 32 bytes | raw address bytes, left-zero-padded for 20-byte EVM addresses |
| Amount | 32 bytes | unsigned integer, big-endian |
| Nonce | 8 bytes | unsigned integer, big-endian |

Total: 240 bytes before SHA-256.

Solana public keys and Starknet contract/token addresses use their 32-byte representation. EVM addresses are 20 bytes and are left-zero-padded to 32 bytes. Chain IDs are unsigned 64-bit values in v1; reject values outside that range. Amounts are uint256 in the digest; Solana SPL transfers remain limited by SPL Token's u64 amount and are encoded as a 32-byte big-endian integer. Nonces are uint64.

## Signing and execution

- The digest is the common transfer identity and validator attestation payload.
- EVM validators sign the digest using EIP-191 over the 32-byte SHA-256 digest; the EVM contract verifies the EIP-191 wrapper and configured signer quorum.
- Solana release transactions require the configured validator keys as distinct transaction signers. Each signer must independently verify this exact digest off-chain before co-signing; the Solana program recomputes the same digest from instruction arguments.
- Starknet ↔ Ethereum native L1/L2 messages continue to rely on Starknet Core message authentication and consumption. The canonical digest is used by watchers, transfer tracking, and cross-route validator attestations, not as a replacement for Core message verification.
- Source transaction hashes, block hashes, event/log indices, and instruction indices are evidence metadata and are not part of the transfer digest. The transfer nonce and bridge addresses prevent cross-route replay; evidence is checked by independent watchers.
- Transfer digest is not an authorization by itself. Destination contracts must still enforce source bridge, chain, asset mapping, amount, nonce/replay, pause, caps, and the relevant native-message or validator quorum proof.

## Chain registry requirements

Use a reviewed numeric chain-ID registry. v1 Solana source identifier is `1` (KuboFun internal registry value, not a Solana genesis hash). Starknet Mainnet uses its numeric chain ID only if it fits uint64. Ethereum/Base/Arbitrum use their EVM chain IDs. Registry values must be unique and immutable for the lifetime of this protocol version.

## Compatibility gate

The previous EVM Keccak/ABI digest and Solana SHA-256 concatenation were incompatible. No existing v1 deployment is live or should be treated as compatible. Deployments must start paused and use this exact encoding from their first deployment. Shared test vectors in `bridge/protocol/v1/test-vectors.json` are authoritative. Any change to field order, width, byte order, domain, or hash requires a new protocol version.
