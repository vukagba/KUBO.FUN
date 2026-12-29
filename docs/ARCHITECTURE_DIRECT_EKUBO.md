# Kubo.fun — Direct-to-Ekubo Launch Architecture

Status: historical architecture baseline. KuboFun's factory is now deployed and in use on Starknet Mainnet, and the factory has undergone an independent audit. This document is not a current deployment manifest or audit report; verify the exact deployed addresses, source commit and audit scope independently.

## Product invariants

- Kubo launches do not use a bonding curve or a graduation stage.
- A successful launch deploys the token, initializes its Ekubo pool at the configured opening price, and creates the initial liquidity position before public trading is enabled. These actions, including the separate 50 STRK creation fee, execute atomically.
- Target opening virtual market capitalization: 50,000 STRK. At a fixed 1,000,000,000-token supply, the initial price is 0.00005 STRK per token. Native USDC pools use the 19 Dec 2026 snapshot of $0.046 per STRK, equivalent to 2,300 USDC and 0.0000023 USDC per token.
- Fixed token supply: exactly 1,000,000,000 tokens per launch; no alternative supply presets.
- Neither Kubo treasury nor the creator contributes quote-asset capital at launch. Initial quote-side capital is exactly zero. The 50,000 STRK / 2,300 USDC valuation is virtual; it is not deposited, reserved, borrowed, or represented as pool backing.
- STRK and native USDC are supported quote assets for subsequent buyer-funded trades. SOL remains disabled until its Starknet representation, decimals, and pool route are independently verified.
- The full fixed supply is allocated through the launch pool flow, with a 100% target and at least 95% minimum initial-pool allocation. Creator first buy is not implemented and remains unavailable.
- No temporary opening-buy protection or 15-minute per-buy limit.
- The initial Ekubo liquidity position NFT is held by Kubo's position-custody contract. There is no creator- or factory-owner entrypoint to transfer the NFT, withdraw principal, or close the position.
- Existing StarkSwap factories, deployed tokens, and production data are out of scope and must remain untouched.

## Verified Ekubo Starknet integration facts

- Ekubo uses a singleton Core contract. Token-moving actions run inside Core's `lock` callback and settle net deltas before the lock closes.
- Kubo delegates LP NFT minting and liquidity deposits to Ekubo's canonical Positions manager. Its `deposit_amounts` implementation calls Core.lock and handles the `locked` callback internally; Kubo custody does not reimplement the LP accounting.
- Kubo's dedicated buyback burner implements `ILocker#locked` for creator-selected quote-fee buybacks. It reads a 30-minute time-weighted average tick from Kubo's own Ekubo extension, uses that TWAP as the reference for its 5% minimum-output guard, swaps through the same extension-enabled pool, returns the bought tokens to custody, and custody invokes the token's authorized burn function.
- Kubo's custom TWAP extension is passive: it validates the 1% fee and tick-spacing-1 pool configuration, records the initial observation after pool initialization, and accumulates the pre-swap tick once per distinct block timestamp with a nonzero swap. Zero-amount pool-price refreshes do not consume observation slots or advance history. It does not change swap deltas, fees, or liquidity math. Every Kubo pool uses the same factory-owned extension address; observations are isolated by the unique token/quote pair.
- The official Ekubo Oracle extension is not compatible with Kubo's current pool configuration: its pair-key conversion requires fee 0 and maximum tick spacing, and its position-update hook requires full-range bounds. Kubo therefore uses its own narrowly scoped extension rather than attaching the official Oracle to a concentrated 1%-fee pool.
- Pool identity includes token0, token1, fee, tick_spacing, and extension. Starknet uses a u128 0.128 fixed-point pool fee and u256 64.128 sqrt ratio.
- Starknet mainnet official addresses (verify again against the official docs at release time):
  - Core: `0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b`
  - Positions manager: `0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067`
  - Positions NFT: `0x07b696af58c967c1b14c9dde0ace001720635a660a8e90c565ea459345318b30`
- Ekubo's Starknet positions are NFTs. Ownership controls who can manage a position. Therefore Kubo must ensure the NFT is minted to and remains owned by the Kubo custody contract, and must not expose a creator withdrawal or transfer entrypoint.
- Ekubo's official Cairo package is published as Scarb package `ekubo`; the integration guide references tag `v5.1.0` and Cairo >=2.15.0. Use the exact version compatible with Kubo's selected Scarb toolchain.
- Ekubo's range is half-open: Core adds active liquidity when `tick >= lower && tick < upper`. Its liquidity math requires only token0 when `sqrt_ratio <= sqrt_ratio_lower`, and only token1 when `sqrt_ratio >= sqrt_ratio_upper`. Therefore, token0-only liquidity is active immediately when the pool is initialized exactly at the position's lower tick.

Official references:
- https://ekubo.org/docs/integration-guides/starknet/
- https://ekubo.org/docs/reference/contracts/starknet/
- https://ekubo.org/docs/user-guides/add-liquidity/
- https://github.com/EkuboProtocol/starknet-contracts
- Native USDC on Starknet Mainnet: `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`. Source: https://www.circle.com/blog/now-available-native-usdc-cctp-on-starknet
- No launch-time USD oracle is required to deposit quote liquidity because the quote deposit is zero. USD pricing for the displayed market cap and analytics remains a separate market-data concern.
- Starknet SOL representation registry: https://docs.agentsonintents.com/resources/asset-support

## Required launch transaction flow

1. Validate metadata, supply, creator, quote asset, and launch parameters.
2. Deploy the ERC-20 token with the intended fixed supply and explicit allocation rules.
3. Derive the opening price from the fixed supply and selected quote-asset valuation: 50,000 STRK for STRK pools or 2,300 USDC for USDC pools using the recorded $0.046/STRK snapshot. This sets price only; it must not calculate or transfer quote reserves.
4. Initialize the Ekubo pool with the Kubo TWAP extension address in `PoolKey.extension`, the 1% fee, and tick spacing 1. The extension registers `after_initialize_pool` and `before_swap` call points before any Kubo pool is initialized.
5. Ensure the launched token address sorts numerically below the selected quote token. The factory searches deterministic deployment salts before deploying; this guarantees the launched token is token0 and the quote asset is token1.
6. Set tick spacing to 1, initialize the pool exactly at the position's lower tick, and use the maximum valid upper tick. At the inclusive lower boundary, Ekubo's position is active but requires only token0. Deposit the fixed token supply through an explicit-amount Positions call; no STRK or USDC is deposited by Kubo or the creator.
7. Mint the position NFT directly to Kubo custody. Clear only the unique launched token's unused rounding remainder back to custody; never clear the shared quote-token balance held by Ekubo Positions.
8. Verify on-chain that the pool exists, the current tick equals the lower bound, the position is active, quote-side liquidity is zero, at least 95% of the supply is deposited, the NFT owner is Kubo custody, and position liquidity is non-zero.
9. Only then emit/record the Kubo launch event and make the token tradable in Discover and token detail pages.

The sequence must be atomic where the chain and contract interfaces allow it. Any failure must revert the launch rather than leave a token advertised as live without its pool and position.

## Kubo trading fee model — Launchy-style, 40/40/20

- Kubo uses one 1% Ekubo pool swap fee per trade. There is no additional 1% Kubo platform surcharge.
- The gross 1% pool fee is economically allocated as 40% creator / 40% Kubo treasury / 20% Ekubo protocol. On a $1,000 trade: $4 creator, $4 Kubo, and $2 Ekubo. This fee split is independent of launch liquidity funding.
- On canonical Starknet Ekubo Positions, the protocol fee is 20% of the swap fees earned by the liquidity position when those fees are collected. It is taken from LP-earned swap fees, not added as a second charge on the trader and not taken from deposited/withdrawn principal.
- For a $1,000 trade, the 1% pool fee is $10. Ekubo's Positions manager deducts 20% ($2) when LP fees are collected, leaving $8. Kubo custody sends half ($4) to the treasury and allocates the other half ($4) according to the creator's configured percentages. The creator allocation can be divided among the creator wallet, holder rewards, and burn/buyback; its three percentages must total 100%.
- The split applies to LP fees accrued by swaps through any interface against the Kubo-created pool, not only swaps routed through the Kubo website. A frontend-only surcharge is not equivalent.
- Holder rewards are funded into a dedicated distributor deployed for each launch. The creator opens distribution epochs and assigns claimable amounts to holders; holders claim directly from the distributor in bounded batches of at most 50 epochs, using a per-wallet/per-asset cursor. The current epoch is not passed until its allocations are complete, so later allocation transactions cannot be skipped. A production UI must generate those allocations from a verified holder snapshot.
- Creator token-fee burn allocations reduce the launched token's actual total supply. Creator quote-fee burn allocations are queued in the Core-lock buyback burner. The creator can execute the queued buyback separately; it acquires the launched token and custody burns the output. A failed or illiquid buyback therefore cannot block treasury/creator/holder fee collection.
- Do not configure an extra 0.2% trader surcharge for Ekubo. Ekubo Core charges no protocol fee on swaps; the canonical Starknet Positions contract takes its protocol share when LP fees are collected.
- The trader's costs are the pool swap fee (1% for the Kubo pool) and network gas. A route through additional pools can incur those pools' own fees; configured pool extensions may also add fees. Do not add an extension surcharge unless explicitly selected and disclosed.
- Show the single 1% pool fee and its 40/40/20 economic allocation clearly in the trade preview and analytics. Report Ekubo's protocol share separately from Kubo treasury revenue.
- Approved launch creation fee: 50 STRK, separate from pool trading fees and network gas.

## Security requirements

- No creator path to transfer, approve, withdraw, close, or alter the Kubo-owned LP NFT.
- No arbitrary external call or user-controlled token recipient in the launch path.
- Validate token ordering, decimals, fee encoding, tick spacing, sqrt price bounds, and both token amounts on-chain.
- Protect initialization from front-running and duplicate launch/pool creation.
- Buyback execution must fail closed until the pool has a complete 30-minute TWAP history. Its 5% minimum-output threshold is measured against the TWAP, never the current spot price. Test same-block manipulation, sustained manipulation, large price impact, stale/insufficient history, and failed swaps that must leave queued quote funds intact.
- Benchmark the TWAP extension's per-distinct-timestamp storage writes and binary-search reads. It retains a bounded ring of 8,192 observations per pool; if the oldest retained observation is newer than the requested 30-minute window, the query fails closed. Measure long-lived pool gas costs and confirm the capacity comfortably covers the expected Mainnet block cadence before approval.
- Enforce a single canonical Kubo factory and authenticated launch events.
- Explicitly define whether any admin can upgrade, pause, or recover funds; avoid hidden privileged paths.
- Test malicious callbacks, reentrancy, wrong token order, dust amounts, rounding, price manipulation, failed token transfers, duplicate launch, and NFT ownership changes.

## Implementation progress

- Added a Scarb workspace under `contracts/` pinned to Ekubo Starknet contracts `v5.1.0` and Cairo `>=2.15.0`.
- Added a fixed-supply `KuboToken` using OpenZeppelin Cairo Contracts `openzeppelin_token` ERC20Component v4.0.1: exactly 1,000,000,000 tokens at 18 decimals, with the standard snake_case and camelCase ERC-20 selectors required by Ekubo Positions. Custody-only burning is added as a restricted extension.
- Added an initial `KuboFactory` Cairo contract draft. It deploys the fixed-supply token, finds a deterministic salt that makes the token address sort before the selected quote asset, calculates the opening tick from the fixed 50,000 STRK / 2,300 USDC quote-asset valuations, collects the independent 50 STRK launch fee, and invokes Kubo custody in the same transaction.
- The factory uses fixed quote-denominated opening values: exactly 50,000 STRK for STRK-quoted launches and 2,300 native USDC for USDC-quoted launches, based on the recorded $0.046/STRK snapshot. Pragma is retained only as an optional future USD display/analytics reference; the factory never calls it in the launch path, so oracle availability cannot block either asset.
- A three-source count is only a minimum safeguard, not proof of independent upstream data. Before enabling STRK launches, verify the live feed, publisher/source composition, and price sanity against an independent Mainnet reference; do not treat source count alone as an oracle audit.
- The initial range uses tick spacing 1, starts exactly at its inclusive lower boundary, and extends to Ekubo's maximum valid tick. This is the token0-only active configuration: buyers bring token1 quote assets to buy token0 launch tokens.
- Kubo custody uses `mint_v2` plus `deposit_amounts` with an explicit token0 amount and zero token1 amount. It clears only the unique launch token's leftover balance back to custody and verifies the shared quote-token balance in Ekubo Positions is unchanged. This avoids sweeping another LP's quote-token dust.
- Kubo custody verifies the pool tick, position amounts, non-zero liquidity, at least 95% supply allocation, and NFT ownership. The NFT is held by custody, which exposes no transfer or principal-withdrawal method.
- The custody contract deliberately has no entrypoint for NFT transfer, position withdrawal, or principal recovery. These are initial implementation drafts and have not yet been compiled or independently audited.
- Added exact 0.128 fixed-point fee encoding and unit tests for the net fee split and creator wallet/holder/burn allocation math in the TypeScript configuration layer.
- Added a custody-authorized burn method to KuboToken; the factory includes custody in each token's constructor calldata as its only burn controller.
- Added a dedicated Kubo buyback burner that uses Ekubo Core.lock/locked to spend quote fees buying the launch token, and a per-launch rewards distributor with creator-managed claim epochs.
- Added `KuboTwapExtension`, registered by the factory and embedded in every Kubo pool key. It snapshots cumulative pre-swap ticks, exposes a fixed 30-minute geometric TWAP, and keeps a bounded 8,192-observation ring per pool. The buyback burner now derives its 5% minimum-output reference from this TWAP and fails closed until a complete history window is available. This is an unreviewed implementation draft, not an audit or deployment approval.
- Kubo custody now fixes treasury to 50% of net collected LP fees and lets each creator configure the remaining 50% across wallet, holder rewards, and burn/buyback. Allocation changes are restricted through the factory to the launch creator; fee collection and execution of already-queued buybacks are permissionless because all recipients are fixed by custody and buyback output is burned.
- Removed the rejected treasury quote-budget calculator, vault contract, and treasury budget tests. Pragma is retained only as an optional read-only STRK/USD reference for future display/analytics; it is not queried during launch and does not fund or transfer quote liquidity. No treasury-funded launch path remains in this branch.
- The replacement launch path must be compiled, independently audited, and validated through local simulations before any explicitly approved Starknet Mainnet deployment. Mainnet verification must confirm a token-only concentrated position establishes the target initial price and accepts buyer-funded quote assets without hidden quote reserves.

## Migration work still required

- Replace the inherited `CreateToken` call to the old `launch_token` factory entrypoint.
- Replace bonding-curve trading in token detail and Swap with Ekubo-only routing for Kubo launches.
- Replace old factory event/indexer assumptions in `/api/launches`, `/api/launchpad/token`, charts, history, and metrics.
- Keep external Ekubo swaps, Markets, Portfolio, wallet connection, USD pricing, and creator dashboard.
- Remove legacy curve math and components only after all live imports and API dependencies are replaced.
- Add Cairo unit/integration tests and end-to-end launch verification. A frontend build alone is not launch readiness.

## Approved Kubo launch settings

- Fixed supply: exactly 1,000,000,000 tokens; no other supply presets.
- Target opening virtual market capitalization: 50,000 STRK; initial price is 0.00005 STRK per token at a 1 billion fixed supply. Native USDC uses a fixed 2,300 USDC snapshot (0.0000023 USDC per token) based on $0.046/STRK on 19 Dec 2026. Neither valuation is deposited liquidity.
- Supported quote assets in the current factory draft: STRK and native USDC. The factory receives the verified Starknet Mainnet token addresses at deployment and verifies their decimals (STRK 18, USDC 6). Native USDC is `0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`. SOL remains disabled pending token metadata, decimals, and live Ekubo route verification. Do not label USDC.e as native USDC.
- Launch creation fee: 50 STRK.
- Creator first-buy is not implemented; the current factory deposits the full fixed supply through the launch pool flow. Do not expose or advertise first-buy until a real funded swap is implemented and verified.
- Initial pool allocation: at least 95% of supply; the current factory targets 100%.
- Single Ekubo pool swap fee: 1%; Ekubo takes 20% of LP fees at collection, Kubo treasury receives 50% of the remaining 80%, and the creator controls the other 50% of that net pot (40% of gross fees).
- Buy-side LP fees are denominated in the pool quote asset; sell-side LP fees are denominated in the launched token. No second Kubo 1% surcharge. The creator can send their net share to their wallet, holders, or burn/buyback.
- No 15-minute opening-buy protection and no per-buy cap.
- No bonding curve and no graduation; trading begins directly on Ekubo after pool and custody verification.
- LP position custody: Kubo factory/custody contract; creator cannot withdraw principal.

## Remaining engineering/security decisions before Mainnet deployment

- Compile the new factory and custody contracts with Scarb 2.22.0 and run Cairo unit/integration tests. The code in this branch is still an uncompiled draft.
- Verify both fixed opening tick calculations against Ekubo's price/tick math in Cairo tests and simulations. The Pragma address may be verified for optional future USD display/analytics, but it must never be a launch prerequisite or change the fixed STRK/USDC opening ticks.
- Add tests proving deterministic address prediction matches `deploy_syscall` and that salt search always yields `token0 < quote token` without leaving orphan deployments.
- Verify the SOL token's on-chain metadata, decimals, holder/bridge representation, and available Ekubo pool route against the Starknet RPC before enabling launches against it. Native Solana SPL SOL cannot be used directly as an ERC-20-style Starknet Ekubo pool token.
- Verify the fixed Ekubo pool configuration in compiled artifacts and simulations: 1% fee, tick spacing 1, Kubo TWAP extension address, token0 ordering, and the one-sided position bounds for both STRK and native USDC pairs.
- Verify the current deployed Ekubo Positions class against the reviewed v5.1.0 source; compile and test Kubo's factory, custody, buyback, rewards, and TWAP extension contracts; then validate the creator/Kubo/Ekubo 40/40/20 collection flow and TWAP observations in local simulations before Mainnet deployment. Verify the live flow on Mainnet only after explicit deployment approval.
- The quote-fee buyback burner queues quote allocations and executes them separately. It now calculates the 5% minimum-output guard from a fixed 30-minute geometric TWAP maintained by Kubo's custom Ekubo extension, not from spot price. Buyback remains unavailable until a full 30-minute observation window exists. This implementation is a security improvement but is not audited; test realistic price impact and adversarial same-block/sustained manipulation before enabling buyback-and-burn.
- The creator token page now exposes wallet/holder/burn allocation settings and a holder reward distribution tool. The creator pastes verified snapshot rows as `address, amount`; the tool opens or continues a reward epoch and submits claimable amounts. The app does not yet generate the holder snapshot automatically, so the creator must supply a verified holder list.
- Exact handling of any future creator first buy so the supply allocation, 95% minimum pool allocation, and 50,000 STRK opening valuation remain mathematically consistent.
- The current custody design permanently locks LP principal because it exposes no withdrawal, NFT transfer, or close method. Verify this invariant with deployed-contract tests and independent review.
- Admin upgrade, pause, and emergency-recovery policy, including protection against admin withdrawal of user funds or LP principal.
- Verified Starknet token address/route and pricing source for SOL; do not assume a Solana-native asset can be used as a Starknet Ekubo pool token without a supported Starknet representation.

## Launchy reference observed 2026-12-19 (reference only; not Kubo defaults)

The current Launchy create flow was used as a reference only. Kubo has explicitly approved the settings listed above, with its own 1,000,000,000 fixed supply, 50,000 STRK opening valuation, STRK/native USDC quote assets, 50 STRK launch fee, one 1% pool fee economically allocated 40/40/20, and no opening-buy restriction. Do not import other Launchy behavior unless it appears in the approved Kubo settings.

Kubo's confirmed target opening valuation is 50,000 STRK, not a USD-denominated market cap. It is an implied valuation, not deposited STRK or USDC liquidity.

References:
- https://starklaunchy.fun/create
- https://starklaunchy.fun/token/0x754fd9bea3cb9c1e1c400faf11aa8d57a76293274cf49551a156e5ebf0af995
