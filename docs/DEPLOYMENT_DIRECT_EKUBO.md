# KuboFun direct-Ekubo deployment configuration

> **Current status — 29 December 2026:** This is a historical deployment checklist, not the live deployment state. KuboFun's factory is already deployed and in use on Starknet Mainnet at `0x7a88c82355665b3c104bcf2b7bd323789a66a629a188ec59c3d74c5e80b73dd`. Do not use this checklist to redeploy or change production configuration. Verify the live factory, start block and contract class hashes against the current production environment and Starknet before any future maintenance. The factory has undergone an independent audit; this document is not the audit report.

This is a Mainnet-only historical deployment checklist, not authorization to deploy. The factory is already deployed and launches are enabled in production. For any future redeployment or upgrade, require reproducible builds, automated tests, simulations, independent review of the exact source and explicit project-owner approval.

## Required environment

| Variable | Purpose |
|---|---|
| \`NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS\` | Factory address used by the browser wallet |
| \`KUBO_DIRECT_EKUBO_FACTORY_ADDRESS\` | Same factory address for server-side event indexing |
| \`KUBO_FACTORY_START_BLOCK\` | Block where the factory was deployed |
| \`NEXT_PUBLIC_KUBO_DIRECT_EKUBO_READY\` | Production is currently \`true\`; only change it for an explicitly approved maintenance or incident response after verifying the live factory |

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

### Completed validation — 19 December 2026

**Production contract source**
- Historical `scarb test`: **13 passed, 0 failed** at release branch commit `69594a323d5d24209b6248b0814982accefe0e8a`.
- The suite includes Pedersen hash-on-elements and contract-address derivation checks; the Cairo result was cross-checked against the installed Starknet.js runtime.
- The production TWAP source has since been updated to use explicit, unit-tested 8,192-observation ring-index helpers. A new wraparound/boundary test was added, so the current contract suite and `scarb --release build` must both be rerun against the latest source. The earlier release build at `a150044a8fed3e508a3fce15231fb46f1f59bee5` is historical and does not validate the new TWAP source.

**Mainnet-fork integration**
- Historical `snforge test`: 3 passed, 0 failed, 0 ignored on fork-test branch commit `d77838a`.
- The fork-test branch has now been synchronized with the TWAP ring-index changes and extended to exercise native-USDC holder-reward funding, creator allocation, and batch claims. Rerun the updated fork suite with detailed resource and gas reporting before marking this gate complete.
- The isolated fork-test branch is based directly on production contract source `a150044a8fed3e508a3fce15231fb46f1f59bee5`; it changes only fork-test files and test/debug configuration.
- Covers pinned Mainnet dependencies, factory deployment, STRK and native-USDC pool creation, Core buy/sell, TWAP history and manipulation resistance, buyback guard and queue preservation, chunked buybacks, and launched-token burns.
- **Ekubo Router V3.0.13 integration is now PASS:** the advanced fork scenario quotes and executes both buy and sell directions against the newly created Kubo custom-extension pool, then clears output with a 95% minimum and checks token/quote balance deltas. This closes the prior Router fork gate.
- This is fork simulation evidence only. At the time this historical checklist was recorded, no Mainnet declaration, deployment, or funds movement had occurred. The factory has since been deployed and is in use.

**Frontend**
- `npm test`: 14 passed, 0 failed, on release branch source before the final type-only swap selector correction.
- `npm run lint`: 0 errors, 85 warnings on that same source state. Warnings include existing React hook, unused-variable, `any`, and image optimization warnings.
- After the final swap selector type correction in commit `a2f02d79eb7339049ee88ae423f466306aafbf58`, `npm run build` passed: TypeScript completed and all 39 pages generated.
- That build predates the later pool-specific chart/TVL and swap-history UI/API changes. It is historical validation evidence, not a passing build of the current branch head; rerun frontend validation once against the consolidated current head.

### Code-review observations

The current source review confirms:
- The factory pins Starknet Mainnet chain ID and the canonical Ekubo Core, Positions, STRK, native USDC, and Pragma addresses; it checks quote-token decimals.
- The factory only accepts STRK and native USDC as launch quote assets. SOL remains pending verification and is not launch-enabled.
- Factory owner authorization is checked before treasury updates and creator allocation changes; custody privileged operations are callable only by the factory.
- Fee collection and queued buyback execution are permissionless, while fee destinations and buyback output/burn routing are fixed by custody and burner contracts.
- The LP NFT is minted to custody; the inspected custody interface exposes no principal-withdrawal or NFT-transfer method.
- Buyback queue accounting reserves aggregate balances by quote token, and failed atomic swaps do not consume pending amounts.

The frontend now has a Kubo-specific market-data path under implementation review:
- `/api/kubo/pool` discovers the launch's exact pool using the factory TWAP extension, token0/token1, 1% fee and tick spacing 1, then reads pool-level OHLC from Ekubo's `/pools/{chainId}/{coreAddress}/{poolId}/price/history` endpoint and TVL from the pair TVL endpoint filtered by the same Core and pool ID. This avoids mixing other pools for the same pair into Kubo's chart, liquidity and volume. The 24-hour percentage remains unavailable unless an actual candle covers the baseline interval.
- `/api/trades` discovers that same pool and reads Ekubo pair events filtered by both canonical Core and the exact pool ID. Ekubo event type 0 is a Core swap; type 1 is a position update and is excluded from trade history. Positive pool deltas are amounts paid into the pool, so Kubo token0-negative/quote-token1-positive events are buys and the reverse are sells.
- The trade UI shows the latest 30 indexed swaps in the API's recent 24-hour window, with the fixed 1% pool fee. Trader addresses are resolved from the Starknet transaction sender where RPC transaction lookup succeeds; unresolved attribution is shown as unavailable rather than guessed. Wallet trades and top-trader views use the same pool-specific event feed.
- This is implementation progress, not yet a passing end-to-end UI validation. The release gate below remains open until the final branch is built and these paths are exercised against a live indexed Kubo pool or a controlled fork fixture.

These are source-review observations, not an independent audit or proof against all vulnerabilities.

### Still required before Mainnet

1. **End-to-end wallet/UI review:** test launch, exact 50 STRK approval, launch signing, quote approvals, Router execution and slippage protection, fee collection, creator allocation, holder rewards, charts, portfolio, and token indexing against the final ABI. Use fork/local simulations; do not submit Mainnet transactions.
2. **Indexer/API review:** verify factory event decoding, pagination under RPC failures, start-block validation, no-factory behavior, and that Kubo discovery cannot fall back to another project's factory or historical launches.
3. **TWAP/gas review:** benchmark extension storage writes, 30-minute reads, 8,192-observation ring behavior, factory deployment, launch, fee collection, and Router/buyback execution under realistic Mainnet resource bounds. The ring-buffer indexing now has a dedicated boundary/wraparound unit test. For reproducible fork resource measurements, run from `contracts/fork-tests`:

   ```bash
   snforge test --detailed-resources --gas-report
   ```

   Record per-test L1 gas, L1 data gas, L2 gas, Sierra gas, syscall counts, and the per-contract/per-selector gas table. These are fork-simulation estimates, not a substitute for a wallet transaction estimate or actual Mainnet receipt.
4. **Independent security review:** obtain a separate review of factory authorization, token address derivation, token burner authority, custody NFT ownership, fee accounting, reward epochs/cursors, buyback accounting, and TWAP manipulation assumptions. Use the scope and invariants in [the security review handoff](./SECURITY_REVIEW_HANDOFF.md); an internal source review is not a substitute for an independent auditor.
5. **Final artifacts and deployment manifest:** rebuild the exact final release contract source, then record Sierra and CASM class hashes, artifact filenames, SHA-256 checksums, dependency versions, and the exact constructor calldata. Existing class hashes are historical build outputs and must not be reused after any contract-source change.
6. **Owner/treasury and operations:** confirm the final owner and treasury addresses, independently verify constructor calldata, and prepare production RPC/indexer reliability checks, monitoring, alerts, and an incident-response procedure.

The current GitHub CI runner has previously failed before job steps or runner logs were created. Treat that as an infrastructure issue, not a passing CI result. The successful local frontend and Cairo/fork checks above are the available validation evidence.

No declarations, factory deployment, production deployment, Mainnet transactions, launch enablement, or funds movement may proceed without explicit user approval.
