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
- The canonical opening valuation is 50,000 STRK against the fixed 1,000,000,000-token supply, giving an initial STRK price of 0.00005 STRK per token. This is a virtual market capitalization, not deposited liquidity.
- Native USDC pools use a fixed reference snapshot from 19 December 2026: STRK at $0.046, making 50,000 STRK equivalent to $2,300 or 2,300 USDC. The opening USDC price is 0.0000023 USDC per token. This USDC translation is intentionally fixed at the recorded snapshot and does not float with later STRK/USD changes.
- Pragma remains pinned as an optional oracle reference for future USD display/analytics only. The factory does not call Pragma when launching either STRK or USDC pools; missing, stale, expired, or unavailable oracle data cannot block token creation. Do not use off-chain prices to mutate the on-chain opening tick. SOL remains disabled until its Starknet token and Ekubo route are verified.
- The position starts at its inclusive lower tick with tick spacing 1 and token0-only liquidity. The upper bound is Ekubo's maximum valid tick. Ekubo v5.1.0 uses tick base 1.000001 (not 1.0001); expected opening ticks are -9,903,493 for STRK and -40,613,643 for native USDC.
- Custody passes only the explicit token0 amount to canonical Ekubo Positions v5.1.0 and never clears or sweeps the shared quote-token balance. Any token0 rounding remainder stays in the shared Positions contract; because every launch token is unique, that dust cannot be confused with another launch pool. The actual deposited amount is measured from the Positions balance delta and must be at least 95% of supply.
- At least 95% of the fixed supply must be in the position. The factory currently targets the full supply. Creator first-buy is not implemented and must remain unavailable in the UI.
- The LP NFT remains owned by Kubo custody. There is no creator or factory-owner method to transfer it or withdraw principal.
- The pool fee is 1%; Ekubo's canonical Positions protocol share is collected first. Kubo custody sends 50% of the remaining 80% to the treasury and reserves 50% for creator-controlled allocation, implementing the intended 40/40/20 gross economics.
- Only the creator can change the net-fee allocation, which must total 10,000 basis points across wallet, holder rewards, and burn/buyback. Fee collection is permissionless so a creator cannot block the treasury share; custody fixes all destinations. Execution of an already-queued buyback is also permissionless and its output is always burned.
- Launched-token fee allocations to burn call the token's custody-authorized burn function and reduce total supply. Quote-asset burn allocations are queued in the Kubo buyback burner. Buyback execution is permissionless; callers can execute the full pending amount or choose a maximum quote amount per chunk. Smaller chunks allow retrying when a full-size swap would breach the 5% TWAP output guard. Only the actual quote spent is deducted from pending, and acquired launched tokens are burned by custody. A reverted chunk leaves the queued balance unchanged and does not block fee collection.
- Holder fee allocations are transferred to a dedicated per-launch rewards distributor. The creator starts reward epochs and sets claimable amounts for holders; each holder claims their allocation on-chain.

## Verification status and remaining release gates

### Completed on 19 December 2026

The full Starknet Mainnet-fork suite passed **3 tests, 0 failures** against the production contract source at `a150044a8fed3e508a3fce15231fb46f1f59bee5`. The isolated fork-test branch is based directly on that commit and changes only fork-test files plus test debug settings. See [MAINNET_FORK_VALIDATION.md](./MAINNET_FORK_VALIDATION.md) for the exact result and scope.

The passing fork suite covers:
- Pinned Mainnet dependency reads.
- Factory deployment and STRK/native-USDC pool creation against real Ekubo Core in a fork.
- Buy and sell directions for STRK and native USDC.
- 30-minute TWAP readiness, history boundaries, and resistance to a short-lived spot manipulation.
- Buyback execution after the TWAP window, the 5% minimum-output guard, failed-buyback queue preservation, and chunked execution with correct pending-balance accounting.
- Launched-token burning after successful buyback.

The release contract package also passed `scarb test` (11 passed, 0 failed) and `scarb --release build` at the recorded release source commit. Do not rerun these successful checks unless a later contract-source change requires it.

### Still required before Mainnet

- Independently verify the Starknet contract-address derivation routine against official Starknet deployment-address test vectors.
- Verify the standard Ekubo Quoter and Router can quote and execute swaps against a newly initialized Kubo pool using the custom TWAP extension and exact pool key. This is not established by Core-level fork swaps.
- Review frontend launch, wallet signing, quote approvals, buy/sell, fee collection, creator allocation, holder rewards, charts, portfolio and token indexing end-to-end against the final factory ABI.
- Verify the factory event indexer, deployment start block handling, API failure behavior, and launch-discovery isolation when no factory address is configured.
- Benchmark TWAP extension storage writes, 30-minute reads, 8,192-observation ring behavior, and gas costs under realistic Mainnet activity.
- Complete an independent security review of factory authorization, token burn authority, custody NFT ownership, fee accounting, reward epochs, buyback accounting and TWAP manipulation assumptions.
- Rebuild the exact final release source and record Sierra class hashes, CASM hashes, artifact filenames and SHA-256 checksums in the deployment manifest. Never reuse hashes after any contract-source change.
- Confirm final owner and treasury addresses and verify all constructor calldata against the manifest.
- Confirm production RPC/indexer reliability, monitoring, alerting, and an incident-response procedure.

CI on GitHub has also been observed failing before any job steps or runner logs are created (runner allocation/account-level failure). This is not evidence of a code-test failure. The local contract and fork results above are separate evidence; the frontend test/lint/build gate must still be completed in a working environment or by a functioning CI runner.

Only after all remaining gates are resolved, and after explicit user approval, may declarations, factory deployment, Mainnet transactions, launch enablement or funds movement proceed.
