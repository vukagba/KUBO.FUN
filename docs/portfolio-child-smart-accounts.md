# Portfolio and Treasury Manager: Public Child Smart Accounts

## Status

Design and implementation gate. This document does not authorize a contract deployment, account deployment, transaction, or movement of funds.

## Confirmed platform owner and admin

The user explicitly directs that the **Braavos / BravoOS wallet is the KuboFun platform owner and admin authority**:

- Wallet: `0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066`.
- Account type: Braavos API account, Cairo v2+.
- Class hash: `0x03957f9f5a1cbfe918cedc2015c85200ca51a5f7506ecb6de98a5207b759bf8a`.
- Public key: `0x11da7589481fe28db7d8d33729d4903dbdc6fce9a4fca7ed9cc73b08fa73970`.
- Signers: one Stark signer with that public key; no secp256r1 or WebAuthn signers.
- Multisig threshold: `0x0` (reported explorer output; do not infer additional multisig semantics from this value).

The user separately identified Ready X wallet `0x06Ea2057975f9d7f495EE70F5911fce1f402fD560CB29D575ff2a927EA013684`, but explicitly says **not** to use it as owner or admin for this feature.

## Public-user custody model (mandatory)

Braavos is the **platform-level owner/admin**, not the beneficial owner of every user's funds.

- Braavos administers platform-level contracts and privileged platform configuration.
- Each public user is the owner of their own child smart accounts and controls that user's funds, recovery, and session authorization.
- A user may authorize a restricted session key for that user's own 24/7 automated trades.
- Braavos must not have an arbitrary withdrawal, transfer, session-rotation, or ownership-takeover path into user child accounts.
- Platform admin functions must be separated from per-user custody functions. Emergency platform controls must not become a backdoor to user funds.
- No private user key, seed phrase, or signature is collected by the platform.
- Existing child vaults and balances remain untouched; no automatic migration or sweep.

This separation is required so the tool remains usable by everyone rather than only the platform administrator, while preserving non-custodial user control.

## Product requirements

- Every newly created child wallet must be a Starknet account contract so its address is the top-level transaction sender.
- Braavos is the platform owner/admin identity for platform contracts and platform-level settings.
- Each new child smart account is owned by the public user who creates it, not by the platform admin.
- Child-account owner authorization must be supported by a verified wallet-compatible signer handoff. Do not assume a Braavos account address is itself a signing key.
- A separately generated session key may submit automated trades 24/7, but must not gain owner authority.
- The child owner can authorize/revoke sessions and recover their own balances at any time.
- Preserve the existing 0.5% service fee, wallet tiers, continuous 1,000,000 KUBO eligibility for ordinary users' wallets 4-100, admin exemption for platform admin wallet limits, and unrestricted recovery.

## User authorization and public wallet compatibility

The owner-control path is SNIP-9 outside execution, with a separate session-key transaction path:

- At child creation, store the creating user's connected Starknet account address as the immutable child owner.
- For owner actions (session creation/revocation, policy changes, and recovery), the user signs a SNIP-12 typed outside-execution message in their own wallet. The message binds the child account, chain, caller/relayer policy, calls, nonce, and execution time window.
- The child account's `execute_from_outside_v2` entrypoint checks the typed-data hash and calls the stored owner's standard `is_valid_signature(hash, signature)` interface during normal execution. It must not make an external contract call from `__validate__`.
- The child enforces a strict owner-call allowlist, consumes a unique outside-execution nonce, enforces the time window and caller restriction, and prevents nested/reentrant outside execution.
- The 24/7 session key uses the child account's own account-validation path. It may call only the dedicated trade entrypoint, with route, token, amount, expiry, and rolling-spend checks enforced on-chain.
- At onboarding, detect whether the connected owner wallet exposes compatible signature verification and typed-data signing. If not, disable smart-account creation for that wallet with a clear explanation; do not silently weaken verification.
- Braavos is the platform owner/admin, but is not installed as every public user's child-account owner. It has no backdoor to user funds.

Important: SNIP-9 is the outside-execution mechanism; it is not itself a session-key system. SNIP-X remains a draft reference for restricted sessions. The account must implement and test the exact SNIP-9 revision and SNIP-12 typed-data encoding supported by the selected Cairo dependencies and wallet clients. Test with Braavos and at least one other supported public wallet before enabling creation.

## Required account model

Each new child is an account contract with:
1. Per-user owner authority established at child creation.
2. A session-key registry controlled only by that child owner.
3. A restricted execution path for Ekubo swaps.
4. On-chain spending limits and session expiry/revocation.
5. A recovery path available only to that child owner.
6. No platform-admin method that can withdraw user assets or silently replace the child owner.

The account's own address must call Ekubo Core. A design that calls the existing UserTradingWallet from the account is insufficient because the downstream vault would remain the caller for the swap.

Implementation must carefully distinguish validating a user's wallet signature from validating a transaction submitted by the user's account contract. The platform's Braavos public key is not a universal signer for all users and must not be installed as every user's child owner.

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
- Verify the actual supported wallet-standard flow for users to authorize transactions from child account addresses. Do not promise generic child-account signing until the browser wallet integration is proven.

## Test gates before any deployment proposal

1. A user's owner signer accepts valid owner authorization and rejects invalid signatures.
2. Session signer can trade only within its exact permissions and limits.
3. Session signer cannot withdraw, transfer, approve, rotate owner, change sessions, upgrade, or self-call.
4. Revocation takes effect immediately on-chain.
5. Expiry and per-trade / rolling spend caps are enforced.
6. Ekubo callback can only run during an authorized trade.
7. Each swap's transaction sender is the child account address.
8. 0.5% fee is charged exactly once per trade.
9. KUBO eligibility and wallet limits match existing rules.
10. Recovery works below the KUBO threshold and is child-owner-only.
11. Platform admin cannot withdraw or seize user child-account balances.
12. Existing vaults and balances remain untouched.
13. Account deployment, funding, and migration require separate explicit approval.

## Current verified repository baseline

The inspected branch `fix/portfolio-rpc-balance-reads` contains:
- `contracts/src/portfolio_manager.cairo`: deploys ordinary child vault contracts using `deploy_syscall`.
- `contracts/src/user_trading_wallet.cairo`: manager-only trading and recovery; Ekubo callback logic lives in the vault.
- `contracts/Scarb.toml`: Cairo >=2.18.0, Starknet >=2.18.0, and Ekubo v5.1.0.

These existing contracts are the compatibility baseline; re-fetch them before implementation because this branch may change.
