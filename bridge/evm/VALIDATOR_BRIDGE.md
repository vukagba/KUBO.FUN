# KuboFun validator bridge — Base and Arbitrum EVM endpoints

This workspace contains a shared EVM endpoint intended for separate deployments on Base and Arbitrum. It is KuboFun-operated code; it does not call a third-party bridge provider.

## Transfer flow

1. A user approves and calls `lock` on the source chain.
2. The endpoint escrows the allowlisted local ERC-20 and emits a transfer ID.
3. KuboFun's independent validator operators wait for the source chain's configured finality and independently verify the lock.
4. Validators sign the destination-domain transfer digest.
5. A relayer submits the signatures to `release` on the destination chain.
6. The destination endpoint verifies the validator quorum, checks the asset mapping and replay protection, then releases escrowed tokens.

Each chain must have its own deployed endpoint, remote bridge address, and matching asset mappings. Signatures are EIP-191 over a digest that binds the destination chain ID, destination contract, source chain ID and bridge, both token addresses, recipient, amount, and nonce.

## Current safeguards

- Validator allowlist and configurable quorum (initial target: 5 of 7).
- Signatures must be 65 bytes, low-s, valid v, from active validators, and sorted by signer address (prevents duplicates).
- Destination-chain and contract domain binding.
- Per-transfer replay protection.
- Pausing, two-step admin transfer, explicit remote bridge and token mappings.
- Exact-received amount check; fee-on-transfer assets rejected.

## Important limitations / release gates

- This is an EVM-to-EVM endpoint. The Starknet endpoint remains on native Starknet Core messaging; a separately designed Cairo validator-attestation endpoint is still required to route Base/Arbitrum assets into Starknet.
- The validator network, secure key custody, independent operators, relayer, finality policies, monitoring, slashing/incident response, and production governance are not yet deployed.
- The current admin is a single address in code; production must use a reviewed multisig/timelock governance design.
- No bridge endpoint should be deployed with real funds until integration tests cover both chains, signatures and finality; contracts receive independent audit; and operational readiness is proven on testnets.
