# Kubo security review handoff

Status: **internal source review only — not an independent audit**. This document records the scope and invariants for a separate reviewer. It does not certify the contracts as secure and does not authorize deployment.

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

- The release contract suite passed (14/14), release build passed, and the updated Mainnet-fork suite passed (3/3). These results are test evidence, not an independent audit.
- The fork tests exercise the pinned Mainnet dependencies and Router against a local Mainnet fork. They do not move funds or submit Mainnet transactions.
- The Kubo factory is deployed on Mainnet, and subsequent KuboFun platform history records four token launches and associated pools. Live launch-event indexing, pool OHLC/TVL, trade-event decoding, and browser wallet flows should be verified against those deployed launches; fork simulations alone do not prove production behavior.
- The current trade view is limited to the latest 30 swaps returned from Ekubo's recent 24-hour event feed. It is not an all-time Kubo-owned indexer. Sender attribution may be unavailable when Starknet RPC transaction lookup fails.
- Fork gas/resource reporting is still required. Fork estimates do not replace actual Mainnet receipt data.
- GitHub Actions has failed before producing job steps or logs in recent runs. Local validation is the available evidence; do not count those CI runs as passing.
- An independent reviewer should inspect the exact deployed source and generated Sierra/CASM artifacts, reproduce the tests, report findings with severity, and verify remediations before future contract upgrades or other high-risk production changes.

## Release boundary

Six class declarations, factory deployment, four token launches, and the production website deployment have already occurred. This handoff does not authorize additional Mainnet transactions, launch-readiness changes, further funds movement, or another production deployment; each requires separate user approval.
