# Steps 21–25 — testnet infrastructure and route verification

These steps are limited to the bridge workspace. They do not change the KuboFun
website, application routes, frontend, existing token contract or production
deployment.

## Step 21 — Independent operator rollout
Prepare seven separately administered testnet operators, separate mTLS identities,
KMS/HSM-backed keys, health checks, epoch enrollment and 5-of-7 availability tests.
See OPERATOR_ROLLOUT.md. The repository has no live operator hosts or keys; this
step is not complete until they are actually enrolled.

## Step 22 — RPC provider connection
Connect HTTPS RPC endpoints for Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia,
Starknet Sepolia and Solana Devnet. Run node bridge/deployment/testnet-preflight.mjs
with the five *_RPC_URL variables. The script performs read-only chain identity
checks and fails closed on missing, insecure or wrong-network endpoints. Use
separate providers where possible; do not embed credentials in URLs or source.

## Step 23 — Testnet deployment preparation
Before deployment, replace the Solana development program ID with a generated,
verified program keypair and synchronize the Rust declare_id! and Anchor.toml.
Confirm the official Starknet Sepolia Core address from official network
documentation, compile Cairo contracts, run Foundry tests, build the Anchor
program, and record reproducible artifact hashes. Deploy only to testnets with
test-only wallets after preflight and governance checks pass. This preparation
does not deploy anything.

## Step 24 — Cross-chain testnet verification
Run both directions for every supported route: Starknet↔Ethereum (native Core
messaging), Starknet↔Base, Starknet↔Arbitrum, and Starknet↔Solana (validator
quorum routes). Verify exact amount/decimal mapping, source finality, 5-of-7
quorum, destination receipt/finality, replay rejection, duplicate submission,
reorg handling, paused route, unavailable operator and stuck-transfer recovery.
The current route harness uses test doubles; it is not evidence of live transfers.

## Step 25 — Operational readiness
Verify pause authority, key rotation, validator removal, operator outage recovery,
daily limits, reconciliation, alert delivery, backup/restore, incident response
and safe testnet shutdown. Record evidence and unresolved findings per route.

## Status and safety gates
- Step 21: rollout specification prepared; real independent operators not enrolled.
- Step 22: read-only preflight script and tests added; no RPC endpoints supplied.
- Step 23: deployment checklist prepared; no contracts/programs deployed.
- Step 24: test plan prepared; no live testnet transfer claimed.
- Step 25: operational checklist prepared; no production controls activated.

No database migrations were applied. No private keys, seed phrases, credentials,
or funds were used. Mainnet deployment and user-fund support remain disabled
pending completed testnet evidence and independent security audit.
