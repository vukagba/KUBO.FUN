# KuboFun security review handoff

> **Current status — 29 December 2026:** This is a historical internal source-review handoff, not the live deployment record or audit report. KuboFun's Starknet Mainnet factory is deployed and in use at `0x07a88c82355665b3c104bcf2b7bd323789a66a629a188ec59c3d74c5e80b73dd`; the public launch registry currently reports four factory launches. The factory has since undergone an audit. The exact reviewed source commit, report and remediation mapping should be linked separately. Do not infer that the factory audit covers the frontend, indexer, API routes, wallet authentication, BuyBot, portfolio automation, TWAP extension, third-party Ekubo contracts or later code changes.

**Database and authentication posture checked 29 December 2026:** The public application tables are not directly granted to the `anon` or `authenticated` roles; token metadata reads and writes go through server-side routes using the Supabase service role. The tables flagged by the security advisor have row-level security enabled, with no public policies by design. Do not add public policies merely to clear advisor notices. The sign-in UI currently uses Starknet wallet authentication and email magic links, not password login. Supabase leaked-password protection is unavailable on the current Free plan; revisit this before introducing password-based sign-in.

Status: **internal source review only — not an audit**. This document records the scope and invariants for a separate reviewer. It does not certify the contracts as secure and does not authorize deployment.

## Scope

Review the exact release branch `feat/kubo-independent-product-cleanup` and its matching Cairo contract sources:

- `contracts/src/factory.cairo`
- `contracts/src/token.cairo`
- `contracts/src/position_custody.cairo`
- `contracts/src/buyback_burner.cairo`
- `contracts/src/rewards_distributor.cairo`
- `contracts/src/twap_extension.cairo`
- `contracts/src/twap_math.cairo`
- `contracts/src/tests.cairo`

Also review the wallet transaction and market-data paths:

- `app/components/CreateToken.tsx`
- `app/components/CreatorFeeSettings.tsx`
- `app/components/HolderRewardsManager.tsx`
- `app/components/HolderRewardsClaim.tsx`
- `app/swap/page.tsx`
- `app/api/launches/route.ts`
- `app/api/kubo/pool/route.ts`
- `app/api/trades/route.ts`
- `app/api/ekubo/verify-route/route.ts`

## Security invariants to verify

1. **Network and assets:** factory constructor rejects non-Mainnet chain IDs and pins canonical Ekubo Core, Positions, STRK, native USDC, and Pragma addresses. Launches accept only STRK and native USDC with their expected decimals.
2. **Launch accounting:** each token has fixed 1 billion supply and 18 decimals; the 50 STRK creation fee is separate from pool liquidity; the creator contributes no quote liquidity.
3. **Pool initialization:** token address is derived by the factory and sorted as token0; the pool uses the fixed 1% fee, tick spacing 1, and factory-owned TWAP extension. Custody measures the actual deposit and enforces the 95% minimum.
4. **LP custody:** canonical Positions mints the LP NFT to Kubo custody. Verify there is no public route to transfer the NFT or withdraw principal.
5. **Fee accounting:** Ekubo's 20% protocol share is deducted first; the remaining 80% is split 50/50 between creator pot and treasury. Creator allocation totals exactly 10,000 bps and cannot redirect the treasury share.
6. **Burn and buyback:** only custody can queue buybacks; pending balances are reserved per quote asset; the callback settles through the pinned Core; minimum output is at least 95% of TWAP-implied output; only actual quote spent is deducted; bought tokens are burned.
7. **TWAP:** only Core call points can write observations; only custody can initialize a Kubo pool; zero-amount price reads do not consume slots; same-timestamp swaps cannot rewrite elapsed history; interpolation, negative ticks, and 8,192-slot ring wrap are covered by tests.
8. **Rewards:** only custody registers funding; only creator starts epochs and sets allocations; finalized epochs cannot be changed; claims are account-bound and cannot be replayed; batch cursors cannot skip an open epoch.
9. **Wallet execution:** Mainnet-only wallet connection, exact launch-fee approval, fresh quote checks, Router quote parity, complete multicall simulation, on-chain minimum-output enforcement, and unused-input refund are all reviewed against the deployed Router ABI.
10. **Indexing:** launch events are decoded only from the configured Kubo factory and verified start block; trade events are filtered to the exact Core and Kubo pool; malformed timestamps/events are discarded; incomplete launch pagination fails closed.

## Current evidence and limitations

- Contract unit tests and Mainnet-fork scenarios have passed on earlier source revisions. The current TWAP ring helpers and extended holder-reward fork scenario require one new run; see `docs/DEPLOYMENT_DIRECT_EKUBO.md`.
- The fork tests exercise the pinned Mainnet dependencies and Router against a local Mainnet fork. They do not move funds or submit Mainnet transactions.
- At the time this historical handoff was first written, no Kubo factory or Kubo pool had yet been deployed on Mainnet. That statement is no longer current. The production factory and launch markets are now in use; live event indexing, pool metrics, trade decoding and wallet flows must be verified against the current production build and chain state.
- The current trade view is limited to the latest 30 swaps returned from Ekubo's recent 24-hour event feed. It is not an all-time Kubo-owned indexer. Sender attribution may be unavailable when Starknet RPC transaction lookup fails.
- Fork gas/resource reporting is still required. Fork estimates do not replace actual Mainnet receipt data.
- GitHub Actions has failed before producing job steps or logs in recent runs. Local validation is the available evidence; do not count those CI runs as passing.
- An independent reviewer must inspect the exact final source and generated Sierra/CASM artifacts, reproduce the tests, report findings with severity, and verify all remediations before production approval.

## Release boundary

No class declaration, factory deployment, production deployment, Mainnet transaction, launch enablement, or funds movement is authorized by this review handoff. Each production action still requires explicit user approval.
