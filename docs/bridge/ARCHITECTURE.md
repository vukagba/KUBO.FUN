# KuboFun Native Bridge — Architecture and Security Plan

Status: design baseline; implementation and deployment are not complete.

## Product objective

Build a KuboFun-owned, bidirectional bridge. Users initiate transfers from their own wallet on Starknet or a supported destination chain. KuboFun's application provides asset selection, quotes, wallet confirmation, transfer tracking, and clear finality status. KuboFun does not take custody through an application server.

This is not an integration with a third-party bridge provider. The on-chain contracts, validator policy, relayer software, asset registry, and monitoring are KuboFun-operated.

## Initial technical scope

- Starknet Mainnet: Cairo bridge escrow and wrapped-asset contracts.
- EVM networks: reusable Solidity bridge vault and wrapped-asset contracts. Each network is configured independently; do not assume identical security or finality rules.
- Initial EVM test target: Ethereum Sepolia plus Starknet Sepolia. Mainnet chain IDs and addresses must never be accepted by test deployments, or vice versa.
- Additional EVM networks (for example Base and Arbitrum) are added only after their finality adapters, token mappings, liquidity model, monitoring, and tests are ready.
- Non-EVM networks such as Solana require a separate program and validator/finality adapter; they are not implicitly supported by the EVM contracts.

## Transfer model

For a token native to Starknet:
1. User calls the Starknet bridge escrow and specifies destination chain, destination token mapping, recipient, amount, and a unique transfer nonce.
2. The bridge emits a domain-separated transfer event and accounts for the locked amount.
3. Independent KuboFun bridge validators observe the finalized Starknet event and sign the exact transfer payload.
4. A relayer submits the threshold certificate to the destination EVM bridge.
5. The destination bridge verifies the validator threshold, source/destination chain IDs, bridge addresses, token mapping, amount, recipient, nonce, and replay status before minting the mapped representation.
6. Return transfer burns the mapped representation on EVM; a threshold certificate authorizes release of the original locked asset on Starknet.

For assets native to an EVM chain, the direction is symmetric: escrow on the source EVM bridge, mint a mapped representation on Starknet, then burn and release on return.

No user balance is released based on an unfinalized event. The relayer is not trusted to invent transfers; it can only submit validator certificates accepted by the destination contract.

## Validator and trust model

- Initial policy target: 5-of-7 independent validator keys, held by separately operated signers. This is a design target, not an assertion that seven operators or keys currently exist.
- Validators independently verify source-chain finality and the complete transfer event before signing.
- Relayers are permissionless and replaceable; they do not hold bridge signing keys.
- Validator set changes require a delayed, on-chain governance action and an auditable event.
- Contracts enforce unique transfer IDs and per-source sequence/nonce replay protection.
- Signatures are domain-separated by protocol version, source chain ID, destination chain ID, source bridge, destination bridge, token IDs, recipient, amount, and nonce.
- Emergency pause stops new locks/mints/releases. It must not provide an owner-only arbitrary withdrawal path.
- Per-token and per-chain caps, rate limits, and circuit breakers are required before any mainnet activation.
- Validator compromise remains a material bridge risk. A quorum can authorize invalid releases; independent operation, key isolation, monitoring, and an external audit are mandatory.

## Asset and liquidity rules

- Only explicitly registered token mappings may move.
- Token decimals are recorded per chain and conversion uses checked integer arithmetic; no floating-point amounts on-chain.
- Fee, minimum amount, maximum amount, daily cap, and expected received amount are visible before wallet confirmation.
- The initial custody model is lock-and-mint, not a pooled instant-liquidity swap. Transfers complete only after source finality and destination execution.
- Do not advertise instant transfers or guaranteed liquidity.
- A token mapping must specify which chain holds the canonical asset. Wrapped representations must be clearly labelled and must not be confused with the canonical token.
- Native gas assets require explicit wrapped-token handling; no contract may accept an ambiguous zero token address as a generic asset.

## Required implementation components

1. Cairo contracts: Starknet escrow, wrapped-token mint/burn authority, validator quorum verification, replay protection, caps, pause, and events.
2. Solidity contracts: EVM escrow/vault, wrapped ERC-20, validator quorum verification, replay protection, caps, pause, and events.
3. Validator service: independent source-chain finality watchers, deterministic payload encoding, signing, key rotation, health checks, and audit logs. No private key in the Next.js app or Vercel client bundle.
4. Relayer: permissionless submission, retry handling, gas controls, idempotency, and destination receipt tracking.
5. App: Bridge page using the existing KuboFun wallet and theme systems; quote, confirm, progress, history, and explorer links.
6. Operations: metrics, alerting, reconciliation, incident runbook, pause procedures, validator key recovery, and liquidity/custody reconciliation.

## Security invariants

- Total wrapped supply per mapping must never exceed the corresponding finalized locked balance, adjusted only for explicitly accounted releases and burns.
- Every transfer certificate can be consumed at most once on every destination.
- No signature from fewer than the configured threshold is accepted.
- A signature from another protocol, version, chain, bridge, or token mapping is invalid.
- Amount conversion cannot overflow, underflow, round upward, or silently lose value.
- Unregistered tokens, unsupported chains, zero recipients, zero amounts, and invalid decimal mappings are rejected.
- Reentrancy protection and checks-effects-interactions apply to EVM asset movement.
- Token transfer return values and non-standard ERC-20 behavior are handled explicitly.
- Admin controls cannot seize user assets or bypass quorum verification.
- Pause/unpause and validator rotation are access-controlled and observable.
- Testnet and mainnet deployments use distinct chain allowlists and configuration.

## Delivery gates

A bridge is not production-ready until all of these are complete:
- Cairo and Solidity unit, fuzz, invariant, and cross-chain integration tests.
- Replay, duplicate delivery, reordered messages, reorg, validator threshold, signature malleability, decimal mismatch, fee-on-transfer token, malicious token, and pause tests.
- Independent validator operations and key custody are established.
- Testnet deployments and end-to-end transfers succeed in both directions.
- Mainnet configuration is independently reviewed and externally audited.
- Monitoring, incident response, and pause procedures are exercised.
- A deliberately limited mainnet pilot is approved after audit findings are closed.

## Explicit non-goals for the first release

- No third-party bridge SDK, bridge API, or hosted liquidity provider.
- No app-server custody of user funds.
- No promise of support for every token or chain.
- No mainnet deposits or withdrawals before independent audit and operational readiness.