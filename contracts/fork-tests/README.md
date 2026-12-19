# Kubo Mainnet Fork Integration Tests

This is a separate, opt-in Starknet Foundry package. It does not change the production contract package's test runner or deployment configuration.

## Safety boundary

- Uses a pinned Starknet Mainnet fork at block 18,402,000.
- All deployments, test balances, approvals, launches and swaps occur in the Foundry fork state only.
- No Sepolia, Devnet, Mainnet declarations, signed transactions, or real wallet funds are used.
- The production factory's Mainnet chain-ID and official Ekubo/token address checks remain enabled.

The fork RPC is PublicNode's Starknet Mainnet endpoint. If that endpoint is unavailable or rate-limited, change only the URL under the Foundry fork configuration to another archive-capable Starknet Mainnet RPC. Keep the block number pinned for repeatability.

## Toolchain

The package pins snforge_std 0.65.0. Use Starknet Foundry 0.65.0 with the repository's Scarb 2.22.0 toolchain.

Check the installed version:

    snforge --version

If needed, install the matching Foundry version with asdf:

    asdf plugin add starknet-foundry
    asdf install starknet-foundry 0.65.0
    asdf set --home starknet-foundry 0.65.0

## Run

From the repository root:

    cd contracts/fork-tests
    snforge test

The suite checks the pinned Mainnet chain ID and real STRK/USDC metadata; deploys the complete Kubo factory stack; launches both quote-asset pools; verifies launch fees and locked one-sided positions; and executes real Ekubo Core swaps. The advanced scenario additionally tests STRK buy and sell balance deltas, a short-lived spot-price shock against the 30-minute TWAP, insufficient-history rejection, the 5% buyback minimum-output revert with queue preservation, successful full buyback and token burning after the TWAP window rolls forward, chunked buyback accounting, and native USDC buy/sell execution. These are fork-only tests using simulated balances and timestamps.

The first run downloads dependencies and populates Foundry's fork cache. Later runs at the same pinned block can reuse cached RPC state.
