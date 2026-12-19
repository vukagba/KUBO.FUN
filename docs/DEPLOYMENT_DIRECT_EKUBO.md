# Kubo direct-Ekubo deployment configuration

This is a Mainnet-only deployment checklist, not authorization to deploy. Do not deploy contracts or enable launches until the factory and custody contracts compile, pass automated tests and simulations, receive independent review, and you explicitly approve Mainnet deployment.

## Required environment

| Variable | Purpose |
|---|---|
| \`NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS\` | Factory address used by the browser wallet |
| \`KUBO_DIRECT_EKUBO_FACTORY_ADDRESS\` | Same factory address for server-side event indexing |
| \`KUBO_FACTORY_START_BLOCK\` | Block where the factory was deployed |
| \`NEXT_PUBLIC_KUBO_DIRECT_EKUBO_READY\` | Must remain \`false\` until all launch checks are approved |

Never put private keys, wallet credentials, or API secrets in public environment variables.

## Factory constructor arguments

Declare these contract classes before deploying the factory:

- `KuboToken`
- `KuboPositionCustody`
- `KuboBuybackBurner`
- `KuboRewardsDistributor`
- `KuboTwapExtension`
- `KuboFactory`

Deploy `KuboFactory` with constructor arguments in this exact order:

1. owner address;
2. treasury address;
3. `KuboToken` class hash;
4. `KuboPositionCustody` class hash;
5. `KuboBuybackBurner` class hash;
6. `KuboRewardsDistributor` class hash;
7. `KuboTwapExtension` class hash;
8. Ekubo Core address;
9. Ekubo Positions address;
10. STRK token address;
11. native USDC token address;
12. Pragma Starknet Mainnet oracle address: `0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b`.

The factory constructor deploys its own Kubo TWAP extension, position-custody contract, and shared buyback burner. The TWAP extension registers its Ekubo call points during construction; custody and burner receive its deployed address, and every Kubo pool uses that address in `PoolKey.extension`. Each successful launch deploys a dedicated holder rewards distributor. The token constructor receives the factory as its initial holder and the custody contract as its only authorized burner.

After independent verification, record the factory deployment block and all contract addresses in the deployment manifest. Set the server-side and public factory environment variables only then. Keep the browser launch flag disabled until compilation, automated tests, simulations and independent review pass, and Mainnet deployment is explicitly approved.

## Network addresses

Use the constants in \`lib/kubo/network-config.ts\`. The native USDC addresses are from Circle's official Starknet deployment notice. Do not substitute bridged USDC.e.

The factory constructor is Mainnet-only and pins Ekubo Core, canonical Ekubo Positions, STRK, native USDC, and the Pragma oracle to the verified Starknet Mainnet addresses in `lib/kubo/network-config.ts`; it also verifies STRK has 18 decimals and native USDC has 6 decimals. The TWAP extension independently enforces the Mainnet chain ID and official Ekubo Core address. The launch function rechecks the selected quote token's decimals.

## Launch transaction invariants

- The user approves only the separate 50 STRK launch creation fee.
- The factory transfers no quote asset from the creator or treasury.
- The token supply is exactly 1,000,000,000 at 18 decimals.
- The factory chooses a deployment salt that makes the new token address lower than the selected quote asset, so the launch token is Ekubo token0.
- The opening price is derived from the $4,000 implied market capitalization. STRK uses a fresh Pragma STRK/USD median with at least three sources and a 120-second maximum age. If that quorum is unavailable, STRK-quoted launches revert; native USDC launches use the nominal $1 peg and remain independent of Pragma.
- A three-source count is not proof of independent upstream data. Confirm live feed status, publisher/source composition and price sanity against an independent Mainnet reference before enabling STRK launches.
- Current release gate (19 December 2026): Pragma's public Starknet Mainnet feed explorer reports STRK/USD unavailable. The UI and launch configuration therefore keep STRK launches disabled; the factory independently fails closed on stale, expired, future-dated or fewer-than-three-source readings. Chainlink's current Starknet feed directory lists Starknet Sepolia feeds, not a Mainnet STRK/USD deployment; Pyth Core's official documentation says it no longer supports Starknet. Do not substitute Sepolia, an off-chain API response, or an unverified spot quote. Mainnet launch may proceed with native USDC only if all other gates pass; re-enable STRK only after a supported on-chain Mainnet oracle is deployed and independently verified.
- The position starts at its inclusive lower tick with tick spacing 1 and token0-only liquidity. The upper bound is Ekubo's maximum valid tick.
- The custody deposits only the explicit token0 amount and never clears or sweeps the shared quote-token balance in Ekubo Positions.
- At least 95% of the fixed supply must be in the position. The factory currently targets the full supply. Creator first-buy is not implemented and must remain unavailable in the UI.
- The LP NFT remains owned by Kubo custody. There is no creator or factory-owner method to transfer it or withdraw principal.
- The pool fee is 1%; Ekubo's canonical Positions protocol share is collected first. Kubo custody sends 50% of the remaining 80% to the treasury and reserves 50% for creator-controlled allocation, implementing the intended 40/40/20 gross economics.
- Only the creator can change the net-fee allocation, which must total 10,000 basis points across wallet, holder rewards, and burn/buyback. Fee collection is permissionless so a creator cannot block the treasury share; custody fixes all destinations. Execution of an already-queued buyback is also permissionless and its output is always burned.
- Launched-token fee allocations to burn call the token's custody-authorized burn function and reduce total supply. Quote-asset burn allocations are queued in the Kubo buyback burner. Buyback execution is permissionless; callers can execute the full pending amount or choose a maximum quote amount per chunk. Smaller chunks allow retrying when a full-size swap would breach the 5% TWAP output guard. Only the actual quote spent is deducted from pending, and acquired launched tokens are burned by custody. A reverted chunk leaves the queued balance unchanged and does not block fee collection.
- Holder fee allocations are transferred to a dedicated per-launch rewards distributor. The creator starts reward epochs and sets claimable amounts for holders; each holder claims their allocation on-chain.

## Verification still required

- Compile all Cairo contracts with Scarb 2.22.0.
- Run Cairo tests, including address derivation test vectors against Starknet's deployment-address calculation.
- Verify the Pragma STRK/USD feed address, pair configuration, source threshold, and freshness against Starknet Mainnet.
- Simulate the exact initial tick and token0-only position with Ekubo v5.1.0 locally; after explicit approval, verify it on Starknet Mainnet.
- After explicit Mainnet deployment approval, execute small first-buyer swaps using STRK and native USDC, verify the quote asset enters the pool, and measure price impact.
- Test TWAP initialization and observation accumulation against known tick/time vectors, including multiple swaps at one timestamp, a swap after a long idle period, and a price change immediately before buyback. Verify the buyback reverts before 30 minutes of history exists and that its 5% minimum-output check uses the 30-minute TWAP rather than spot price.
- Verify Ekubo's Quoter API returns Kubo pools with the custom extension address and that the standard router executes swaps against that exact pool key. The extension must remain passive and must not require a Kubo-only swap callback path.
- Test queued buyback execution both as a full-pending swap and as caller-bounded chunks; exercise chunk sizes above and below the 5% TWAP guard, partial fills, realistic price impact, TWAP manipulation over short and sustained windows, and custody-authorized burning. Verify a failed chunk leaves pending quote funds intact, successful chunks decrement only actual quote spent, and buyback failure does not revert LP fee collection.
- Benchmark extension storage writes and TWAP reads for high-activity pools. The extension retains a bounded ring of 8,192 observations per pool and fails closed if that ring no longer covers the full 30-minute window. Verify this capacity against observed Mainnet block cadence and measure gas before deployment approval.
- Verify fee collection in both directions: buy fees in quote asset, sell fees in launched token, 20% Ekubo protocol share, 40% creator-controlled allocation, 40% Kubo.
- Verify creator allocation validation (the three percentages must total 100%), holder funding/epoch claims, launched-token burns, and quote-token buyback-and-burn swaps.
- Verify custody NFT ownership, no principal withdrawal path, no quote-token dust sweep, and at least 95% supply deposited.
- Only after independent review and explicit production approval may the factory be deployed to mainnet and the launch flag enabled.
