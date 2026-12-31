# KuboFun Solana Bridge Program

This is KuboFun's own Solana bridge endpoint, not an integration with an external bridge provider.

## Implemented in this branch

- Admin initialization with seven distinct validator keys and a configurable threshold; the program starts paused.
- Admin pause control and validator-set replacement.
- Explicit SPL mint registration. Registration creates a mint-specific PDA token vault.
- Solana outbound lock: transfers legacy SPL tokens from the user's token account into the PDA vault and emits a domain-separated transfer ID with destination chain, bridge, token, recipient, amount and nonce.
- Inbound release: checks the registered local asset, verifies the configured quorum of distinct validator transaction signers, transfers from the PDA vault, and creates a replay-record PDA atomically.
- All user amounts are integer base units. No arbitrary admin sweep exists.

## Security boundaries and remaining work

- This first implementation accepts the legacy SPL Token program only. Token-2022 is intentionally not accepted until extension compatibility is separately reviewed and tested.
- Validator authorization currently relies on Solana transaction signer privileges: every validator supplied in the remaining account list must be a configured signer, and keys must be strictly sorted and unique. Solana runtime verifies those transaction signatures. This is not an off-chain signature bundle verifier.
- The inbound source token is included in the signed transfer digest. Before production, the endpoint must additionally enforce a per-source-chain remote-token-to-local-mint registry and matching must be proven across all other bridge implementations.
- Source/destination chain identifiers and address encoding must be standardized across all KuboFun endpoints before any cross-chain route is enabled.
- The program ID remains a development placeholder (11111111111111111111111111111111). Generate a dedicated program keypair, update both the Rust declaration and Anchor config, and verify reproducible deployment artifacts before deployment.
- No Solana integration tests or independent security audit have been completed. The Rust CI compile check is a build gate, not proof of secure operation.

## Build

From the repository root:

    cd bridge/solana/programs/kubofun-bridge
    cargo check

Full Anchor local-validator tests and testnet end-to-end flows are still required. Do not deploy or use this program with real funds.