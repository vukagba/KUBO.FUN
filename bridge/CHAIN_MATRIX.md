# KuboFun Native Bridge — Chain Matrix

This matrix defines the intended first network set. A chain is not enabled merely because a UI option exists; it must pass contract, finality, token-mapping, relayer, and end-to-end tests.

| Network | Program / verification model | Direction | Status |
|---|---|---|---|
| Starknet | Cairo endpoint + native L1 messaging | Inbound / outbound | Initial contracts compile; bridge-specific tests and L1/L2 E2E remain |
| Ethereum | Solidity escrow + official Starknet Core messaging | Inbound / outbound | Initial endpoint implemented; 4 Foundry tests pass; testnet E2E and audit remain |
| Base | Solidity escrow + KuboFun validator quorum | Inbound / outbound | Shared EVM validator endpoint uses canonical protocol v1; Foundry tests pass; EVM finality adapter implemented; independent watcher, operator network and chain-specific deployment config remain |
| Arbitrum | Solidity escrow + KuboFun validator quorum | Inbound / outbound | Shared EVM validator endpoint added; tests running; operator network and finality adapter remain |
| Solana | Anchor program + KuboFun validator quorum | Inbound / outbound | SPL vault, outbound lock, inbound quorum release, remote asset mapping and replay PDA implemented; Rust compile CI passed on the corrected Solana commit; Anchor tests, testnet E2E and audit remain |

## Solana-specific constraints

The current Anchor implementation accepts legacy SPL Token only and creates mint-specific token vault PDAs. Inbound release checks the registered local mint and requires a quorum of distinct configured transaction signers, with signer keys sorted and unique. Each release creates a replay-record PDA. Token-2022 is not enabled. The program ID is still a development placeholder and must be replaced before any deployment.

The transfer digest binds protocol version, source and destination chain identifiers, bridge addresses, token addresses, recipient, amount, and nonce. All validator-based endpoints now use the canonical SHA-256 protocol v1 encoding defined in `docs/bridge/PROTOCOL_V1.md`; the Node reference, Solidity and Rust tests are being aligned to the same shared vector. Native Starknet ↔ Ethereum still uses Starknet Core message authentication. Validator signers must not authorize a transfer until source-chain finality is reached.

## Chain enablement gate

Each network remains disabled until: contracts compile; unit and invariant tests pass; local cross-chain simulation passes in both directions; replay and reorg cases pass; a validator quorum is operated independently; monitoring and emergency pause are exercised; and an external audit is complete.
## Validator and relayer services

The transport-neutral validator core and relayer state machine are in `bridge/services/`. It enforces finalized-source status, configured confirmation thresholds, chain/bridge/token allowlists, idempotent reservation and destination-finality confirmation. Step 9 adds tested RPC finality adapters for EVM, Solana and Starknet. These are not autonomous watchers or a production relayer. Durable storage, independent RPC watchers, KMS/HSM signing, destination submission workers and chain-specific operations remain outstanding. Canonical protocol v1 is implemented in the EVM validator endpoint and Solana program; keep all routes disabled until the complete cross-chain test suite and security gates pass.
