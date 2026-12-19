# Kubo.fun — Direct-to-Ekubo Launch Architecture

Status: design baseline; not audited and not deployable.

## Product invariants

- Kubo launches do not use a bonding curve or a graduation stage.
- A successful launch creates the token, initializes its Ekubo pool at the configured opening price, and creates the initial liquidity position before public trading is enabled.
- Target opening market capitalization: approximately USD 4,000. The calculation must use a documented token supply and a fresh STRK/USD reference; do not hard-code a legacy factory's reserves or fee.
- Fixed token supply: exactly 1,000,000,000 tokens per launch; no alternative supply presets.
- Creators do not choose or calculate a separate quote-asset liquidity contribution. Kubo treasury funds the quote side, with a hard maximum budget of USD 4,000 per launch. The quote amount is derived from the selected asset's on-chain USD oracle price and token decimals. The amount is rounded down and the contract checks the USD cap using conservative fixed-point arithmetic.
- Treasury funding is limited to the approved STRK and native USDC assets. SOL remains disabled until its Starknet representation, decimals, price feed, and pool route are independently verified.
- The full fixed supply is allocated through the launch pool flow, with at least 95% reserved for the initial pool; an optional creator first buy may use up to 5% of supply.
- No temporary opening-buy protection or 15-minute per-buy limit.
- The initial Ekubo liquidity position is held by Kubo's factory/position-custody contract. There must be no creator-controlled transfer, withdrawal, or position-management path.
- Existing StarkSwap factories, deployed tokens, and production data are out of scope and must remain untouched.

## Verified Ekubo Starknet integration facts

- Ekubo uses a singleton Core contract. Token-moving actions run inside Core's `lock` callback and settle net deltas before the lock closes.
- A Cairo locker implements `ILocker#locked`; positive deltas are paid into Core and negative deltas are withdrawn to the chosen recipient.
- Pool identity includes token0, token1, fee, tick_spacing, and extension. Starknet uses a u128 0.128 fixed-point pool fee and u256 64.128 sqrt ratio.
- Starknet mainnet official addresses (verify again against the official docs at release time):
  - Core: `0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b`
  - Positions manager: `0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067`
  - Positions NFT: `0x07b696af58c967c1b14c9dde0ace001720635a660a8e90c565ea459345318b30`
- Ekubo's Starknet positions are NFTs. Ownership controls who can manage a position. Therefore Kubo must ensure the NFT is minted to and remains owned by the Kubo custody contract, and must not expose a creator withdrawal or transfer entrypoint.
- Ekubo's official Cairo package is published as Scarb package `ekubo`; the integration guide references tag `v5.1.0` and Cairo >=2.15.0. Use the exact version compatible with Kubo's selected Scarb toolchain.

Official references:
- https://ekubo.org/docs/integration-guides/starknet/
- https://ekubo.org/docs/reference/contracts/starknet/
- https://ekubo.org/docs/user-guides/add-liquidity/
- https://github.com/EkuboProtocol/starknet-contracts
- Native USDC on Starknet: https://www.circle.com/blog/now-available-native-usdc-cctp-on-starknet
- Pragma mainnet oracle: `0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b` (from the official Pragma repository deployment list).
- Pragma feed identifiers: `STRK/USD` = `6004514686061859652`; `USDC/USD` = `6148332971638477636` (ASCII pair IDs).
- Pyth's Starknet Core integration is no longer supported as of 2026-08-26; Kubo uses Pragma for the on-chain price check instead.
- Starknet SOL representation registry: https://docs.agentsonintents.com/resources/asset-support

## Required launch transaction flow

1. Validate metadata, supply, creator, quote asset, and launch parameters.
2. Deploy the ERC-20 token with the intended fixed supply and explicit allocation rules.
3. Derive the opening price from the selected supply and USD 4,000 target market cap; convert using a fresh, validated STRK/USD price.
4. Initialize the Ekubo pool using a reviewed fee tier, tick spacing, and extension configuration.
5. Approve and deposit the exact initial token/quote amounts into Ekubo through the supported Positions API.
6. Mint the position NFT directly to the Kubo custody contract.
7. Verify on-chain that the pool exists, price is within the configured bounds, the NFT owner is Kubo custody, and the position liquidity is non-zero.
8. Only then emit/record the Kubo launch event and make the token tradable in Discover and token detail pages.

The sequence must be atomic where the chain and contract interfaces allow it. Any failure must revert the launch rather than leave a token advertised as live without its pool and position.

## Kubo trading fee model — Launchy-style, 40/40/20

- Kubo uses one 1% Ekubo pool swap fee per trade. There is no additional 1% Kubo platform surcharge.
- The gross 1% pool fee is economically allocated as 40% creator / 40% Kubo treasury / 20% Ekubo protocol. On a $1,000 trade: $4 creator, $4 Kubo, and $2 Ekubo.
- On canonical Starknet Ekubo Positions, the protocol fee is 20% of the swap fees earned by the liquidity position when those fees are collected. It is taken from LP-earned swap fees, not added as a second charge on the trader and not taken from deposited/withdrawn principal.
- Under the intended 40/40/20 accounting, the position's gross 1% swap-fee accrual is $10 per $1,000 trade; Ekubo's 20% protocol share is $2, leaving $8 net LP fees. The remaining $8 is split equally: $4 creator and $4 Kubo. This assumes the Kubo position/custody and fee-claim contracts can direct the net LP proceeds to those two beneficiaries. Verify this exact flow against deployed Starknet contracts before implementation.
- The split must apply to swaps executed through any interface against the Kubo-created pool, not only swaps routed through the Kubo website. A frontend-only surcharge is not equivalent.
- Do not configure an extra 0.2% trader surcharge for Ekubo. Ekubo Core charges no protocol fee on swaps; the canonical Starknet Positions contract takes its protocol share when LP fees are collected.
- The trader's costs are the pool swap fee (1% for the Kubo pool) and network gas. A route through additional pools can incur those pools' own fees; configured pool extensions may also add fees. Do not add an extension surcharge unless explicitly selected and disclosed.
- Show the single 1% pool fee and its 40/40/20 economic allocation clearly in the trade preview and analytics. Report Ekubo's protocol share separately from Kubo treasury revenue.
- Approved launch creation fee: 50 STRK, separate from pool trading fees and network gas.

## Security requirements

- No creator path to transfer, approve, withdraw, close, or alter the Kubo-owned LP NFT.
- No arbitrary external call or user-controlled token recipient in the launch path.
- Validate token ordering, decimals, fee encoding, tick spacing, sqrt price bounds, and both token amounts on-chain.
- Protect initialization from front-running and duplicate launch/pool creation.
- Enforce a single canonical Kubo factory and authenticated launch events.
- Explicitly define whether any admin can upgrade, pause, or recover funds; avoid hidden privileged paths.
- Test malicious callbacks, reentrancy, wrong token order, dust amounts, rounding, price manipulation, failed token transfers, duplicate launch, and NFT ownership changes.

## Implementation progress

- Added a Scarb workspace under `contracts/` pinned to Ekubo Starknet contracts `v5.1.0` and Cairo `>=2.15.0`.
- Added an initial fixed-supply `KuboToken` ERC-20 contract: exactly 1,000,000,000 tokens at 18 decimals, with both snake_case Starknet and camelCase ERC-20 selectors required by Ekubo Positions.
- Added an initial `KuboPositionCustody` contract that initializes a 1% pool, mints the position NFT to Kubo custody, deposits liquidity, and lets anyone trigger fee collection with fixed 50/50 net distribution to creator and treasury.
- The custody deposit path checks that the shared Positions contract has no pre-existing balances for either token, funds only the launch's approved budgets, uses Ekubo's `mint_and_deposit_and_clear_both` helper, returns unused amounts to the factory, and verifies that no token balance remains in Positions. This avoids consuming or stranding another position owner's dust.
- The custody contract deliberately has no entrypoint for NFT transfer, position withdrawal, or principal recovery. These are initial implementation drafts and have not yet been compiled, audited, or testnet-tested.
- Added exact 0.128 fixed-point fee encoding and unit tests for net fee splitting in the TypeScript configuration layer.
- Added a quote-budget calculator that converts a maximum USD 4,000 treasury allocation into STRK or USDC base units using a fresh price, validates timestamps and decimals, and rounds down so token-unit precision cannot exceed the cap.
- Added TypeScript tests for STRK/USDC conversions, lower budget limits, stale/future prices, unsupported decimals, and conservative rounding.
- Added an initial `KuboTreasuryVault` Cairo contract using Pragma's median on-chain price feeds. Only the configured factory can reserve funds; it accepts only the configured STRK and native USDC contracts, verifies on-chain decimals, requires at least two aggregated sources, rejects prices older than 120 seconds, normalizes prices conservatively, and enforces the USD 4,000 cap on-chain before transferring quote tokens to the factory.
- The vault has an owner-controlled UTC-day aggregate spend cap and starts with that cap set to zero, pausing all launch funding until the treasury owner configures a limit. The treasury owner can withdraw only to the configured treasury address.

## Migration work still required

- Replace the inherited `CreateToken` call to the old `launch_token` factory entrypoint.
- Replace bonding-curve trading in token detail and Swap with Ekubo-only routing for Kubo launches.
- Replace old factory event/indexer assumptions in `/api/launches`, `/api/launchpad/token`, charts, history, and metrics.
- Keep external Ekubo swaps, Markets, Portfolio, wallet connection, USD pricing, and creator dashboard.
- Remove legacy curve math and components only after all live imports and API dependencies are replaced.
- Add Cairo unit/integration tests and end-to-end launch verification. A frontend build alone is not launch readiness.

## Approved Kubo launch settings

- Fixed supply: exactly 1,000,000,000 tokens; no other supply presets.
- Target opening market capitalization: approximately USD 4,000.
- Supported quote assets: STRK, native USDC on Starknet (`0x033068F6539f8e6e6b131e6B2B814e6c34A5224bC66947c47DaB9dFeE93b35fb`), and the Starknet ERC-20 representation of SOL (`0x0752c64c8430f1a81a8f87e6252a8853cb9428352d585d90b4151cfe3702dcfe`). The SOL address is listed as a Starknet ERC-20 in the NEAR Intents supported-asset registry and appears in live Ekubo SOL pools; still verify token metadata, decimals, and live pool routing directly on Starknet before enabling it. Do not label USDC.e as native USDC.
- Launch creation fee: 50 STRK.
- Optional creator first buy: up to 5% of supply.
- Initial pool allocation: at least 95% of supply; full supply participates in the launch allocation model.
- Single Ekubo pool swap fee: 1%, economically allocated 40% creator / 40% Kubo / 20% Ekubo.
- Buy-side fee is denominated in the pool quote asset; sell-side fee is denominated in the launched token. No second Kubo 1% surcharge.
- No 15-minute opening-buy protection and no per-buy cap.
- No bonding curve and no graduation; trading begins directly on Ekubo after pool and custody verification.
- LP position custody: Kubo factory/custody contract; creator cannot withdraw principal.

## Remaining engineering/security decisions before launch-factory integration

- Connect the treasury vault to the final launch factory so quote reservation, token deployment, pool creation, custody minting, and launch verification execute in one atomic transaction. If any step fails, the Starknet transaction must revert the treasury transfer.
- Verify the configured Pragma STRK/USD and USDC/USD feeds are currently publishing fresh observations on mainnet and testnet. If the feed is missing, stale, or has fewer than two sources, treasury funding must fail closed; no Dexscreener or browser price may override the contract check.
- Treasury funding source and per-launch cap are approved: Kubo treasury, maximum USD 4,000 per launch.
- The vault also has a UTC-day aggregate spend cap. It defaults to zero, which pauses all treasury-funded launches until the treasury owner configures the daily limit. This is required because a per-launch cap alone would allow repeated permissionless launches to drain the vault.
- Verify the SOL token's on-chain metadata, decimals, holder/bridge representation, and available Ekubo pool route against the Starknet RPC before enabling launches against it. Native Solana SPL SOL cannot be used directly as an ERC-20-style Starknet Ekubo pool token.
- Ekubo pool fee encoding, tick spacing, extension, and price-range width for each supported quote asset; the total pool swap fee is the single 1% Launchy-style fee.
- Verify the current deployed Ekubo Positions class against the reviewed v5.1.0 source; compile and test Kubo's new custody contract; then test the creator/Kubo/Ekubo 40/40/20 collection flow on Starknet testnet without double-charging.
- Exact handling of the optional creator first buy so the supply allocation, 95% minimum pool allocation, and $4,000 opening market cap remain mathematically consistent.
- The Pragma mainnet feed explorer was checked during implementation, but its listed USD feeds were showing “Price unavailable” at that time. The vault therefore fails closed until the on-chain STRK/USD and USDC/USD observations are fresh and populated; do not enable production launches based only on the existence of the oracle contract.
- Confirm whether LP principal is permanently locked or governed by a transparent timelock/DAO policy; creator withdrawal remains prohibited either way.
- Admin upgrade, pause, and emergency-recovery policy, including protection against admin withdrawal of user funds or LP principal.
- Verified Starknet token address/route and pricing source for SOL; do not assume a Solana-native asset can be used as a Starknet Ekubo pool token without a supported Starknet representation.

## Launchy reference observed 2026-12-19 (reference only; not Kubo defaults)

The current Launchy create flow was used as a reference only. Kubo has explicitly approved the settings listed above, with its own 1,000,000,000 fixed supply, $4,000 opening market cap, STRK/USDC/SOL quote assets, 50 STRK launch fee, one 1% pool fee economically allocated 40/40/20, and no opening-buy restriction. Do not import other Launchy behavior unless it appears in the approved Kubo settings.

Kubo's confirmed target opening market cap is approximately $4,000, not Launchy's $5,000.

References:
- https://starklaunchy.fun/create
- https://starklaunchy.fun/token/0x754fd9bea3cb9c1e1c400faf11aa8d57a76293274cf49551a156e5ebf0af995
