# Portfolio and Treasury Manager: Public Child Smart Accounts

## Status

Implementation is on `feat/portfolio-child-smart-accounts`. The latest GitHub Actions checkpoint passes the web tests, lint, production build, Cairo release build, and Cairo tests. The contracts, migrations, and UI are **not deployed**. This document does not authorize a contract deployment, account deployment, transaction, or movement of funds.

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

## Concrete authorization architecture

Use two deliberately separate authorization paths; do not make the Braavos platform admin the signer for every public user's account.

### User owner actions

- The public user who calls `PortfolioSmartAccountManager.create_wallet` becomes the immutable owner of that child account.
- Owner-only child functions (set/revoke session key, update session limits, and recover tokens) are called directly by that user's connected Starknet wallet.
- Each owner-only function checks `get_caller_address() == stored_owner`. No external signature-verification call is needed from `__validate__`.
- The child owner can rotate or revoke the session key at any time. The platform admin cannot call these functions on a user's behalf and cannot seize the child's balances.

### Session account transactions

- The child account's `__validate__` verifies the transaction signature locally against the active session public key stored in that child.
- `__execute__` must reject deprecated invoke-v0 execution and must not permit arbitrary targets, token approvals, arbitrary transfers, account self-calls, nested execution, session management, owner changes, or upgrades.
- The only accepted account-execution operation is the child account's dedicated trade entrypoint, with all trade arguments checked against the stored session policy.
- The trade entrypoint executes Ekubo Core calls from the child account address itself. Reuse and adapt the current Ekubo callback invariants; do not route through the legacy manager-owned vault.
- The user wallet signs only the owner-management calls. The automation signer is a separate Stark key and never receives owner privileges.

This avoids relying on a cross-contract owner signature check inside `__validate__`. Starknet explicitly prohibits calls to external contracts from account validation functions; account validation must be self-contained. The account protocol also requires `__validate__` and `__execute__` to use the standard `Array<Call>` flow for SNIP-6-compatible tooling.

### Wallet compatibility

- Onboarding must confirm the connected wallet can submit direct calls to child owner-management methods and display clear transaction prompts.
- Test the full flow with Braavos and at least one other supported Starknet wallet before public release.
- SNIP-9 outside execution may be added later for relayed owner actions, but is not required for the first safe version. SNIP-9 is not a session-key standard.
- SNIP-X remains a draft reference for restricted sessions, not a finalized standard.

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

The automation key is not an owner. Its authority is limited to the exact trade entrypoint, owner-allowlisted input/output tokens, and exact Ekubo pool keys explicitly approved by the owner. A pool permission binds token0, token1, fee, tick spacing, and extension. It must not be able to:
- transfer tokens directly;
- call ERC-20 approve/allowance methods;
- withdraw or recover funds;
- change owner signers;
- add, update, or revoke sessions;
- upgrade or replace account code;
- make arbitrary self-calls or nested account execution.

Every trade must enforce:
- configured input/output token allowlist;
- exact owner-approved Ekubo pool keys for every route hop;
- maximum input per trade;
- UTC calendar-day spend cap per input token (it resets at UTC midnight; it is not a rolling 24-hour window);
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

1. Owner-only child functions accept calls only from the stored owner address.
2. Session signer can trade only within its exact permissions and limits.
3. Session signer cannot withdraw, transfer, approve, change pool/token permissions, rotate owner, change sessions, upgrade, or self-call.
4. Revocation takes effect immediately on-chain.
5. Expiry, per-trade caps, UTC-day spend caps, and owner-approved pool keys are enforced.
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


## Implementation research update (24 December 2026)

The account-library source has now been checked against the exact OpenZeppelin Cairo v3.0.0 tag.

Confirmed:
- The package contains `AccountComponent` and `is_valid_stark_signature(message_hash, public_key, signature)`.
- The Stark signature helper accepts exactly two felt values (r and s) and uses Cairo's Stark-curve ECDSA checker.
- The default OpenZeppelin `__execute__` implementation loops through and executes every supplied call. It is therefore **not safe to embed unchanged** for a trade-only session account.
- The standard account call structure is `Call { to, selector, calldata }`; the account must block deprecated invoke-v0 execution.
- OpenZeppelin v3.0.0 declares Cairo 2.13.1 as its minimum; this repository targets Cairo >=2.18.0, so the versions overlap. The exact package must still be added and compiled in this repository before relying on it.

Implementation consequence:
- Reuse only the vetted Stark signature verification helper (or a narrowly scoped internal equivalent).
- Write a custom `__validate__` and custom `__execute__` that accept exactly one call to the child account's own trade entrypoint. Never use the default arbitrary-call execution loop for session transactions.
- Do not yet add the account dependency or alter the existing manager/wallet contracts until the custom account compiles and has negative tests for every forbidden action.
- The current manager creates the legacy child wallet with constructor arguments `(owner, manager)`; it does not yet create an account contract. A separate account class hash and deployment path are required. Existing legacy wallets must continue using their current code.
- The current legacy trade implementation is manager-only and executes Ekubo from the legacy wallet. Its callback checks and fee math are useful references, but the new account must execute those operations itself so Ekubo sees the child account as caller.

No contract source, deployment, or user funds were changed in this research step.


## Confirmed mainnet protocol addresses (24 December 2026)

The user reconfirmed that the following addresses are correct for the new smart-account implementation:

- KUBO token: `0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4`
- KuboFun treasury: `0x01190c9b2a84d7cca6ff8acedccf05f9a3d0132cf550e752a3d3b857bab0f9aa`
- Ekubo Core: `0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b`

These are approved as implementation constants for this feature. This confirmation does not authorize a transaction, deployment, or movement of funds.

## Additional implementation finding: manager deployment boundary

The current `PortfolioManager` constructor stores one immutable-in-practice child class hash in its storage. Its public ABI has no method to set a second child-account class hash, and its current `create_wallet` always deploys the legacy `UserTradingWallet` with `(owner, manager)` constructor calldata.

Consequently, adding a smart-account class to the repository alone will not make the existing deployed manager create it. Do not silently change the existing child class hash or constructor semantics. The new account flow must use a separately deployed manager/version (or a separately verified migration mechanism) while leaving the legacy manager and existing wallets operational. The new manager must preserve the existing three-free-wallet and 1,000,000 KUBO eligibility rules, admin exemption, and owner-only recovery.

The new manager's deployment and any on-chain class-hash configuration remain gated behind explicit user approval.




## Implementation snapshot (24 December 2026)

The current feature branch now contains:

- `contracts/src/restricted_child_account.cairo`: custom Starknet account validation/execution, session public-key verification, a single self-call trade entrypoint, owner-only token permissions/session management/recovery, Ekubo callback handling, 0.5% fee, per-token trade caps and UTC-day spend accounting.
- `contracts/src/portfolio_smart_account_manager.cairo`: a separate manager for the new account class. It keeps legacy wallets untouched, deploys accounts under owner-scoped salts, preserves the three-free-wallet rule and 1,000,000 KUBO threshold for additional wallets, and exempts the platform admin.
- Server session-key preparation, activation, revocation and rotation endpoints. The private key is encrypted with AES-256-GCM, bound to user/account/chain/public key, and never returned to the browser.
- `app/api/portfolio-treasury/session-trades/route.ts`: authenticated, idempotent server-side signing for a restricted child-account trade. If an RPC error occurs after broadcast begins, the execution record stays `processing` or `submitted` rather than being marked retryable, reducing duplicate-trade risk.
- A dedicated Smart Accounts page for account creation, owner-funded deposits, token permissions, exact pool-key approval/revocation, spending limits, session-key trades, session rotation/revocation and owner recovery.
- Supabase migrations `202612240001_portfolio_session_keys.sql` and `202612240002_portfolio_trade_executions.sql`.

### Current CI checkpoint

Latest fully green workflow run: `51660350725` on commit `97e90d9edb67142ae539d00b70ead418ab430599`. This checkpoint includes exact owner-approved pool-key enforcement, pool approval/revocation UI, and safer handling of ambiguous transaction broadcasts.

- Web unit tests: passed.
- ESLint: passed.
- Next.js production build: passed.
- Cairo release build: passed.
- Cairo tests: passed.

### Required server configuration

Before enabling the feature in a deployed environment, configure:

- `KUBOFUN_SESSION_KEY_ENCRYPTION_ACTIVE_ID`: active key ID, for example `v1`.
- `KUBOFUN_SESSION_KEY_ENCRYPTION_KEYS`: JSON object mapping key IDs to 64-character hex-encoded AES-256 keys. Generate a key with `openssl rand -hex 32`; keep it only in server-side environment secrets. Retain old keys while encrypted records still use them.
- `KUBOFUN_CHILD_ACCOUNT_CLASS_HASH`: the declared restricted child-account class hash.
- `NEXT_PUBLIC_PORTFOLIO_SMART_ACCOUNT_MANAGER_ADDRESS`: deployed smart-account manager address.
- The existing `NEXT_PUBLIC_PORTFOLIO_MANAGER_ADDRESS`: legacy manager address supplied to the new manager constructor.

Apply both Supabase migrations before enabling session setup or trade execution. Do not put encryption keys or private session keys in `NEXT_PUBLIC_*` variables.

### Remaining launch blockers and known limits

1. No account class or manager has been declared/deployed; no user child account has been created; no transaction or fund movement has occurred.
2. The session trade endpoint supports an explicit trade request. A separate always-on strategy/trigger worker is not implemented; a session key enables unattended signing but does not itself decide when to trade.
3. The on-chain policy now requires owner approval for each exact Ekubo pool key (token pair, fee, tick spacing, extension). The UI can approve or revoke the exact keys used by a quoted route.
4. The contract enforces the submitted minimum output and a short deadline. The server derives that minimum from an Ekubo quote, but the account does not independently verify the quote against an on-chain fair-price oracle. A compromised running signer could choose a weak minimum output while remaining inside the token and spend caps. Do not describe this as a complete on-chain slippage guarantee.
5. Wallet compatibility has not yet been proven end-to-end with Braavos and a second independent Starknet wallet.
6. The new account contracts need an independent security review and live Mainnet test plan before public use. CI success is not an audit.
7. The daily spend cap resets at UTC midnight; it is not a rolling 24-hour cap.
8. Configure production encryption-key secrets, verify log redaction, apply migrations, and test key rotation/revocation before enabling the endpoints.

These blockers must be resolved before proposing production deployment. The user has not authorized deployment, declaration, account creation, transactions, migration, or movement of funds.


## Approved server-held session-key model (24 December 2026)

The user explicitly approved a separate server-held session key to support 24/7 automated trading while the user is offline. This approval applies only to the restricted session key; it does not authorize deployment, account creation, transactions, or movement of funds.

Required implementation controls:

- Generate a fresh Starknet session keypair independently for each child account. Never derive it from, request, or reuse the owner's wallet key or recovery phrase.
- Show the session public key and the exact permissions to the user before the user authorizes it on-chain through the child owner's direct management function.
- Encrypt the session private key with authenticated encryption (AES-256-GCM or a reviewed KMS envelope-encryption flow) before persistence. Keep encryption keys outside the database and outside client bundles; use a versioned key identifier to support rotation.
- Never return the session private key to the browser after setup, write it to logs, telemetry, error messages, or analytics, or store it in plaintext in Supabase.
- Bind each encrypted key record to the authenticated KuboFun user, child account address, chain ID, and session public key. Enforce ownership server-side on every read/use operation.
- Decrypt only inside the server-side trade signer immediately before signing. Do not expose a general-purpose signing endpoint.
- The server signer may sign only a transaction that calls the child account's dedicated trade entrypoint. On-chain validation remains the final authority and enforces session status, expiry, approved tokens, exact approved pool keys, per-trade maximum, UTC-day cap, minimum output, and deadline.
- The session cannot transfer tokens, approve allowances, recover balances, change owner, manage sessions, change token or pool permissions, upgrade code, or execute arbitrary calls.
- Provide an owner-controlled on-chain revoke operation. Also support an application-level pause/disable switch, but never treat it as a replacement for on-chain revocation.
- Add key rotation and incident-response procedures. A compromised database without the encryption key must not reveal session secrets; a compromised server may use only the limited on-chain session permissions until the owner revokes the session.
- Use least-privilege database access and RLS/service-role boundaries. Do not expose encrypted key rows to ordinary browser clients.
- Before production, document the hosting encryption-key provisioning/rotation method and verify that production logs and error reporting redact all session-key material.

Security boundary: a compromised session signer can still perform trades within the on-chain policy. Therefore trade routes must be constrained to approved token paths, minimum output must be enforced, and spend caps must be conservative. Never claim the session key is harmless or that encryption alone protects against a fully compromised running server.
