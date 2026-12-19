# Kubo direct-Ekubo deployment configuration

This is a deployment checklist, not authorization to deploy. Do not deploy contracts or enable launches until the factory and custody contracts compile, pass tests, receive independent review, and complete testnet trading verification.

## Required environment

| Variable | Purpose |
|---|---|
| \`NEXT_PUBLIC_STARKNET_NETWORK\` | \`sepolia\` for testnet or \`mainnet\` for production |
| \`NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS\` | Factory address used by the browser wallet |
| \`KUBO_DIRECT_EKUBO_FACTORY_ADDRESS\` | Same factory address for server-side event indexing |
| \`KUBO_FACTORY_START_BLOCK\` | Block where the factory was deployed |
| \`STARKNET_RPC_URL\` | RPC endpoint for the selected network |
| \`NEXT_PUBLIC_KUBO_DIRECT_EKUBO_READY\` | Must remain \`false\` until all launch checks are approved |

Never put private keys, wallet credentials, or API secrets in public environment variables.

## Factory constructor arguments

Deploy the declared \`KuboToken\`, \`KuboPositionCustody\`, and \`KuboFactory\` classes in this order:

1. Declare \`KuboToken\`, \`KuboPositionCustody\`, and \`KuboFactory\` class hashes.
2. Deploy \`KuboFactory\` with:
   - owner address;
   - treasury address;
   - \`KuboToken\` class hash;
   - \`KuboPositionCustody\` class hash;
   - Ekubo Core address;
   - Ekubo Positions address;
   - STRK token address;
   - native USDC token address;
   - Pragma oracle address for the selected network.
3. The factory constructor deploys its own position-custody contract with the factory as its owner. No manually supplied custody address is required.
4. Record the factory deployment block and addresses in the deployment manifest. Set the server-side and public factory environment variables only after independent verification.
5. Keep the browser launch flag disabled until the end-to-end Sepolia launch and buy tests pass.

## Network addresses

Use the constants in \`lib/kubo/network-config.ts\`. The native USDC addresses are from Circle's official Starknet deployment notice. Do not substitute bridged USDC.e.

The factory constructor verifies STRK has 18 decimals and native USDC has 6 decimals. The launch function rechecks the selected quote token's decimals.

## Launch transaction invariants

- The user approves only the separate 50 STRK launch creation fee.
- The factory transfers no quote asset from the creator or treasury.
- The token supply is exactly 1,000,000,000 at 18 decimals.
- The factory chooses a deployment salt that makes the new token address lower than the selected quote asset, so the launch token is Ekubo token0.
- The opening price is derived from the $4,000 implied market capitalization. STRK uses a fresh Pragma STRK/USD median with at least two sources and a 120-second maximum age. USDC uses a nominal $1 peg.
- The position starts at its inclusive lower tick with tick spacing 1 and token0-only liquidity. The upper bound is Ekubo's maximum valid tick.
- The custody deposits only the explicit token0 amount and never clears or sweeps the shared quote-token balance in Ekubo Positions.
- At least 95% of the fixed supply must be in the position. The factory currently targets the full supply.
- The LP NFT remains owned by Kubo custody. There is no creator or factory-owner method to transfer it or withdraw principal.
- The pool fee is 1%; Ekubo's canonical Positions protocol share is collected first, then Kubo custody splits the net 50/50 between creator and treasury. This implements the intended 40/40/20 gross economics.

## Verification still required

- Compile all Cairo contracts with Scarb 2.22.0.
- Run Cairo tests, including address derivation test vectors against Starknet's deployment-address calculation.
- Verify Pragma STRK/USD feed address, pair configuration, source threshold, and freshness on Sepolia.
- Test the exact initial tick and token0-only position with Ekubo v5.1.0 on Sepolia.
- Execute first buyer swaps using STRK and native USDC, verify the quote asset enters the pool, and measure price impact.
- Verify fee collection in both directions: buy fees in quote asset, sell fees in launched token, 20% Ekubo protocol share, 40% creator, 40% Kubo.
- Verify custody NFT ownership, no principal withdrawal path, no quote-token dust sweep, and at least 95% supply deposited.
- Only after independent review and explicit production approval may the factory be deployed to mainnet and the launch flag enabled.
