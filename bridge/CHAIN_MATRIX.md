# KuboFun Native Bridge — Chain Matrix

This matrix defines the intended first network set. A chain is not enabled merely because a UI option exists; it must pass contract, finality, token-mapping, relayer, and end-to-end tests.

| Network | Program / verification model | Direction | Status |
|---|---|---|---|
| Starknet | Cairo escrow and native L1 messaging | Inbound / outbound | Architecture defined; contract not implemented |
| Ethereum | Solidity vault + official Starknet Core messaging | Inbound / outbound | Architecture defined; contract not implemented |
| Base | Solidity vault + KuboFun validator quorum | Inbound / outbound | Planned; finality adapter and contracts not implemented |
| Arbitrum | Solidity vault + KuboFun validator quorum | Inbound / outbound | Planned; finality adapter and contracts not implemented |
| Solana | Anchor program + KuboFun validator quorum | Inbound / outbound | Anchor project scaffolded; program not implemented |

## Solana-specific constraints

Solana assets are held in token accounts controlled by a program-derived vault authority. The program must derive and verify all PDAs, validate token program IDs, use checked token transfers, and reject unsupported Token-2022 extensions. The program must never trust caller-supplied PDA bumps or arbitrary CPI program IDs.

Validator authorization must cover the exact source chain, source bridge, destination chain, destination bridge, token mapping, amount, recipient, nonce, and protocol version. Validator signers must be unique, configured, and satisfy the current on-chain threshold. A source-chain finality watcher must not sign until the relevant chain's required finality is reached.

## Chain enablement gate

Each network remains disabled until: contracts compile; unit and invariant tests pass; local cross-chain simulation passes in both directions; replay and reorg cases pass; a validator quorum is operated independently; monitoring and emergency pause are exercised; and an external audit is complete.