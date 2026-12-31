# KuboFun bridge deployment toolkit

This directory contains testnet-only preparation and verification assets. It is
not part of the KuboFun website build and is not imported by the Next.js app.

## Read-only RPC preflight
Set these environment variables in a secure shell or deployment secret store:
- ETHEREUM_SEPOLIA_RPC_URL
- BASE_SEPOLIA_RPC_URL
- ARBITRUM_SEPOLIA_RPC_URL
- STARKNET_SEPOLIA_RPC_URL
- SOLANA_DEVNET_RPC_URL

Run from the repository root:

    node bridge/deployment/testnet-preflight.mjs

The script only calls chain-identity RPC methods. It never submits transactions,
requests wallet signatures, prints endpoint URLs, or reads secret files. It
requires HTTPS endpoints and checks each endpoint against the intended testnet.

## Automated tests

    node --test bridge/deployment/*.test.mjs

See STEP_21_TO_25.md, OPERATOR_ROLLOUT.md and OPERATIONS_CHECKLIST.md before
any testnet deployment.
