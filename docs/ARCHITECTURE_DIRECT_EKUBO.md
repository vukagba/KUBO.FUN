# Kubo.fun — Direct-to-Ekubo Launch Architecture

Status: design baseline; not audited and not deployable.

## Product invariants

- Kubo launches do not use a bonding curve or a graduation stage.
- A successful launch creates the token, initializes its Ekubo pool at the configured opening price, and creates the initial liquidity position before public trading is enabled.
- Target opening market capitalization: approximately USD 4,000. The calculation must use a documented token supply and a fresh STRK/USD reference; do not hard-code a legacy factory's reserves or fee.
- Fixed token supply: exactly 1,000,000,000 tokens per launch; no alternative supply presets.
- Creators do not choose or calculate a separate STRK liquidity contribution. The launch flow uses a simple platform-defined preset. The actual funding and allocation policy remains a product decision and must be explicit before implementation.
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

## Kubo trading fee denomination

- Buy fee is charged and collected in STRK.
- Sell fee is charged and collected in the token being sold.
- The fee denomination is a product invariant and must be reflected consistently in contract accounting, quote calculations, transaction previews, fee events, treasury balances, analytics, and UI labels.
- Do not silently convert either fee into the other asset. Exact fee rates and any creator/treasury split remain separate decisions and must be explicitly approved before implementation.

## Security requirements

- No creator path to transfer, approve, withdraw, close, or alter the Kubo-owned LP NFT.
- No arbitrary external call or user-controlled token recipient in the launch path.
- Validate token ordering, decimals, fee encoding, tick spacing, sqrt price bounds, and both token amounts on-chain.
- Protect initialization from front-running and duplicate launch/pool creation.
- Enforce a single canonical Kubo factory and authenticated launch events.
- Explicitly define whether any admin can upgrade, pause, or recover funds; avoid hidden privileged paths.
- Test malicious callbacks, reentrancy, wrong token order, dust amounts, rounding, price manipulation, failed token transfers, duplicate launch, and NFT ownership changes.

## Migration work still required

- Replace the inherited `CreateToken` call to the old `launch_token` factory entrypoint.
- Replace bonding-curve trading in token detail and Swap with Ekubo-only routing for Kubo launches.
- Replace old factory event/indexer assumptions in `/api/launches`, `/api/launchpad/token`, charts, history, and metrics.
- Keep external Ekubo swaps, Markets, Portfolio, wallet connection, USD pricing, and creator dashboard.
- Remove legacy curve math and components only after all live imports and API dependencies are replaced.
- Add Cairo unit/integration tests and end-to-end launch verification. A frontend build alone is not launch readiness.

## Decisions still required before contract implementation

- Allocation percentages for the fixed 1,000,000,000-token supply.
- Quote asset for launches (STRK or another approved asset).
- Initial liquidity funding source and amount under the simple preset model.
- Ekubo fee tier, tick spacing, and price-range width.
- Launch creation fee and Kubo/creator revenue split.
- Whether position custody is permanently locked or governed by a transparent timelock/DAO policy.
- Admin upgrade, pause, and emergency-recovery policy.

## Launchy reference observed 2026-12-19 (reference only; not Kubo defaults)

The current Launchy create flow exposes multiple supply presets and a temporary 15-minute per-buy limit. Kubo will not adopt those settings: Kubo supply is fixed at 1,000,000,000 tokens and has no 15-minute opening-buy protection. Kubo's buy fee is denominated in STRK; its sell fee is denominated in the token being sold. Launchy's other settings remain reference points only and are not Kubo defaults.

Kubo's confirmed target opening market cap is approximately $4,000, not Launchy's $5,000.

References:
- https://starklaunchy.fun/create
- https://starklaunchy.fun/token/0x754fd9bea3cb9c1e1c400faf11aa8d57a76293274cf49551a156e5ebf0af995
