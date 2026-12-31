# KuboFun Native Bridge — Architecture and Security Plan

Status: design baseline; implementation and deployment are not complete.

## Product objective

Build a KuboFun-owned, bidirectional bridge. Users initiate transfers from their own wallet on Starknet or a supported destination chain. KuboFun's application provides asset selection, quotes, wallet confirmation, transfer tracking, and clear finality status. KuboFun does not take custody through an application server.

This is not an integration with a third-party bridge provider. The on-chain contracts, validator policy for non-Ethereum routes, relayer software, asset registry, and monitoring are KuboFun-operated.

## Initial technical scope

- Starknet Mainnet: Cairo bridge escrow and wrapped-asset contracts.
- Ethereum: Solidity bridge vault and wrapped-asset contracts, using Starknet's native L1-L2 messaging for the direct Starknet ↔ Ethereum route.
- Additional EVM networks (such as Base and Arbitrum): reusable Solidity bridge vaults, each with a chain-specific finality adapter and KuboFun validator verification. Do not assume identical security or finality rules.
- Initial development/test target: Starknet Sepolia plus Ethereum Sepolia. Test and mainnet chain IDs/configurations must be strictly separated.
- Non-EVM networks such as Solana require a separate program and finality adapter; they are not implicitly supported by EVM contracts.

## Transfer and verification model

### Starknet ↔ Ethereum

Use Starknet's native L1-L2 messaging protocol rather than adding a Kubo-controlled validator quorum to this direct route.
- Starknet → Ethereum: the Cairo bridge emits an L2-to-L1 message to the KuboFun Ethereum bridge. The Ethereum bridge consumes it through the official Starknet Core messaging contract. The Core contract validates that the message was emitted by the configured Starknet bridge and is included in a proven state update.
- Ethereum → Starknet: the Ethereum bridge sends an L1-to-L2 message through the official Starknet Core contract. The Cairo bridge accepts the L1 handler only from the configured Ethereum bridge address.
- Messages are asynchronous. The UI must show source confirmation, message availability/finality, destination execution, and failure/retry states separately. Never label a source transaction as a completed bridge transfer.
- Message payloads bind protocol version, source and destination chain IDs, bridge addresses, asset mapping, amount, recipient, and unique nonce. Replay protection is required in addition to the Core message-consumption check.

### Starknet ↔ other EVM networks

For networks without native Starknet Core messaging, use a KuboFun-operated threshold validator network:
1. User locks the canonical asset or burns its mapped representation on the source chain.
2. Independent KuboFun validators observe source-chain finality and verify the exact bridge event.
3. A relayer submits the threshold certificate to the destination bridge.
4. Destination contract checks threshold signatures, source/destination chain IDs, bridge addresses, token mapping, amount, recipient, nonce, and replay status before minting or releasing.
5. Return transfers burn the representation and require verified source-chain finality before release of the canonical asset.

The relayer is not trusted to invent transfers. It can only submit native messages or validator certificates accepted by the destination contract.

## Validator and trust model for non-native routes

- Initial policy target: 5-of-7 independent validator keys, held by separately operated signers. This is a design target, not an assertion that seven operators or keys currently exist.
- Validators independently verify source-chain finality and the complete transfer event before signing.
- Relayers are permissionless and replaceable; they do not hold bridge signing keys.
- Validator set changes require a delayed, on-chain governance action and an auditable event.
- Signatures are domain-separated by protocol version, source chain ID, destination chain ID, source bridge, destination bridge, token IDs, recipient, amount, and nonce.
- Emergency pause stops new locks/mints/releases. It must not provide an owner-only arbitrary withdrawal path.
- Per-token and per-chain caps, rate limits, and circuit breakers are required before any mainnet activation.
- Validator compromise remains a material risk on non-native routes. A quorum can authorize invalid releases; independent operation, key isolation, monitoring, and an external audit are mandatory.

## Asset and liquidity rules

- Only explicitly registered token mappings may move.
- Token decimals are recorded per chain and conversion uses checked integer arithmetic; no floating-point amounts on-chain.
- Fee, minimum amount, maximum amount, daily cap, and expected received amount are visible before wallet confirmation.
- Initial custody model is lock-and-mint, not a pooled instant-liquidity swap. Transfers complete only after source finality and destination execution.
- Do not advertise instant transfers or guaranteed liquidity.
- A token mapping must specify which chain holds the canonical asset. Wrapped representations must be clearly labelled and must not be confused with the canonical token.
- Native gas assets require explicit wrapped-token handling; no contract may accept an ambiguous zero token address as a generic asset.

## Required implementation components

1. Cairo contracts: Starknet escrow, native L1 message send/receive, wrapped-token mint/burn authority, replay protection, caps, pause, and events.
2. Solidity contracts: Ethereum bridge using Starknet Core messaging; reusable EVM vault and wrapped ERC-20 contracts for other networks, with validator quorum verification where native messaging is unavailable.
3. Validator service for non-native routes: independent source-chain finality watchers, deterministic payload encoding, signing, key rotation, health checks, and audit logs. No private key in the Next.js app or Vercel client bundle.
4. Relayer: permissionless message/certificate submission, retry handling, gas controls, idempotency, and destination receipt tracking.
5. App: Bridge page using existing KuboFun wallet and theme systems; quote, confirm, progress, history, and explorer links.
6. Operations: metrics, alerting, reconciliation, incident runbook, pause procedures, validator key recovery, and liquidity/custody reconciliation.

## Security invariants

- Total wrapped supply per mapping must never exceed the corresponding finalized locked balance, adjusted only for explicitly accounted releases and burns.
- Every native message or validator certificate can be consumed at most once on every destination.
- Native L1-L2 messages must be consumed through the official Starknet Core contract; never trust a relayer-supplied claim that a message exists.
- No signature from fewer than the configured threshold is accepted on non-native routes.
- A signature/message from another protocol, version, chain, bridge, or token mapping is invalid.
- Amount conversion cannot overflow, underflow, round upward, or silently lose value.
- Unregistered tokens, unsupported chains, zero recipients, zero amounts, and invalid decimal mappings are rejected.
- Reentrancy protection and checks-effects-interactions apply to EVM asset movement.
- Token transfer return values and non-standard ERC-20 behavior are handled explicitly.
- Admin controls cannot seize user assets or bypass native message verification / validator quorum verification.
- Pause/unpause and validator rotation are access-controlled and observable.
- Testnet and mainnet deployments use distinct chain allowlists and configuration.

## Delivery gates

A bridge is not production-ready until all of these are complete:
- Cairo and Solidity unit, fuzz, invariant, and cross-chain integration tests.
- Replay, duplicate delivery, reordered messages, reorg/finality, validator threshold, signature malleability, decimal mismatch, fee-on-transfer token, malicious token, and pause tests.
- Independent validator operations and key custody are established for non-native routes.
- Testnet deployments and end-to-end transfers succeed in both directions.
- Mainnet configuration is independently reviewed and externally audited.
- Monitoring, incident response, and pause procedures are exercised.
- A deliberately limited mainnet pilot is approved after audit findings are closed.

## Explicit non-goals for the first release

- No third-party bridge SDK, bridge API, or hosted liquidity provider.
- No app-server custody of user funds.
- No promise of support for every token or chain.
- No mainnet deposits or withdrawals before independent audit and operational readiness.