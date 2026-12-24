# Portfolio and Treasury Manager: Child Smart Accounts

## Status

Design and implementation gate. This document does not authorize a contract deployment, account deployment, transaction, or movement of funds.

## Confirmed owner and admin wallet

The user explicitly directs that the **Braavos / BravoOS wallet is both the owner and admin authority for the new child smart accounts**:

- Wallet: `0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066`.
- Account type: Braavos API account, Cairo v2+.
- Class hash: `0x03957f9f5a1cbfe918cedc2015c85200ca51a5f7506ecb6de98a5207b759bf8a`.
- Public key: `0x11da7589481fe28db7d8d33729d4903dbdc6fce9a4fca7ed9cc73b08fa73970`.
- Signers: one Stark signer with that public key; no secp256r1 or WebAuthn signers.
- Multisig threshold: `0x0` (reported explorer output; do not infer additional multisig semantics from this value).

The user separately identified Ready X wallet `0x06Ea2057975f9d7f495EE70F5911fce1f402fD560CB29D575ff2a927EA013684`, but explicitly says **not** to use it as owner or admin for this feature. Do not substitute Ready X into the ownership design.

## Product requirements

- Every newly created child wallet must be a Starknet account contract so its address is the top-level transaction sender.
- The Braavos/BravoOS wallet above is the root owner and admin authority for each new child smart account.
- Each child account must verify owner-authorized transactions using the confirmed Stark-curve public key, or a rigorously verified compatible owner-signature flow. Do not assume the Braavos account address itself is a signing key.
- A separately generated session key may submit automated trades 24/7, but must not gain owner authority.
- The Braavos owner/admin authority must be able to authorize and revoke sessions and recover child balances at any time.
- The existing PortfolioManager and UserTradingWallet contracts remain available for already-created wallets.
- No existing balances are migrated or swept automatically.
- Preserve the existing 0.5% service fee, wallet tiers, continuous 1,000,000 KUBO eligibility for ordinary users' wallets 4-100, admin exemption, and unrestricted recovery.

## Required account model

Each new child is an account contract with:
1. Owner authority rooted in the confirmed Braavos Stark signer.
2. A session-key registry controlled only by the Braavos owner/admin authority.
3. A restricted execution path for Ekubo swaps.
4. On-chain spending limits and session expiry/revocation.
5. A recovery path available only to the Braavos owner/admin authority.

The account's own address must call Ekubo Core. A design that calls the existing UserTradingWallet from the account is insufficient because the downstream vault would remain the caller for the swap.

Implementation must carefully distinguish validating the Braavos Stark public-key signature from validating a transaction submitted by the Braavos account contract. The Braavos account address is not interchangeable with its public key. Confirm the intended owner-signature handoff and Starknet account execution flow against the actual Braavos account behavior before finalizing the contract interface.

## Session-key policy

The automation key is not an owner. Its authority must be limited to the exact trade entrypoint and approved Ekubo route data. It must not be able to:
- transfer tokens directly;
- call ERC-20 approve/allowance methods;
- withdraw or recover funds;
- change owner signers;
- add, update, or revoke sessions;
- upgrade or replace account code;
- make arbitrary self-calls or nested account execution.

Every trade must enforce:
- configured token allowlist (if enabled);
- maximum input per trade;
- rolling daily spend cap per input token;
- session expiry and revocation;
- KUBO eligibility and wallet-tier policy;
- minimum output and deadline;
- 0.5% service fee charged once per user trade.

Session validation must reject malformed signatures, expired/revoked keys, unapproved selectors/targets, and policy-limit violations. Call counters must be consumed only after signature verification succeeds. Spending accounting must be updated in execution so failed execution does not leave incorrect counters.

## Standards and implementation notes

- Implement Starknet account entrypoints and interfaces against the repository's pinned Cairo/Starknet versions, not copied snippets from a different release.
- SNIP-X (Session Keys for Smart Accounts) is currently a draft, not a finalized standard. It is a useful design reference, but its exact interface and security requirements must be independently reviewed before adoption.
- Use the repository's pinned Ekubo interfaces and preserve callback invariants from the existing UserTradingWallet.
- Do not add an OpenZeppelin account dependency until its version is confirmed compatible with the project's Cairo and Starknet versions.

## Test gates before any deployment proposal

1. Owner signer accepts valid Braavos-owner authorization and rejects invalid signatures.
2. Session signer can trade only within its exact permissions and limits.
3. Session signer cannot withdraw, transfer, approve, rotate owner, change sessions, upgrade, or self-call.
4. Revocation takes effect immediately on-chain.
5. Expiry and per-trade / rolling spend caps are enforced.
6. Ekubo callback can only run during an authorized trade.
7. Each swap's transaction sender is the child account address.
8. 0.5% fee is charged exactly once per trade.
9. KUBO eligibility and wallet limits match existing rules.
10. Recovery works below the KUBO threshold and is Braavos-owner-only.
11. Existing vaults and balances remain untouched.
12. Account deployment, funding, and migration require separate explicit approval.

## Current verified repository baseline

The inspected branch `fix/portfolio-rpc-balance-reads` contains:
- `contracts/src/portfolio_manager.cairo`: deploys ordinary child vault contracts using `deploy_syscall`.
- `contracts/src/user_trading_wallet.cairo`: manager-only trading and recovery; Ekubo callback logic lives in the vault.
- `contracts/Scarb.toml`: Cairo >=2.18.0, Starknet >=2.18.0, and Ekubo v5.1.0.

These existing contracts are the compatibility baseline; re-fetch them before implementation because this branch may change.
