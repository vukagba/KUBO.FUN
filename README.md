# Kubo.fun

Kubo.fun is a Starknet Mainnet token launchpad and market interface built around direct Ekubo concentrated-liquidity pools.

## Product boundaries

- This repository is the standalone Kubo.fun application.
- It is separate from StarkSwap and StarkLaunch. Do not import their factories, deployed addresses, launch records, branding, or transaction flows.
- Kubo launches fixed-supply tokens and initializes a one-sided token0 position in an Ekubo pool. There is no bonding curve and no graduation flow.
- Supported launch quote assets are native STRK and native USDC on Starknet Mainnet.
- The launch creation fee is 50 STRK. Creators and Kubo do not contribute quote-asset liquidity.
- The pool swap fee is 1%, with the intended gross economics split 40% creator, 40% Kubo treasury and 20% Ekubo protocol.
- Bridge and Bundler features are not part of Kubo.fun.
- Mainnet only. Do not add Sepolia or other testnet configuration.

## Application areas

- Home and Discover: Kubo launchpad entry and verified Kubo factory launches.
- Markets: wider Starknet token discovery and indexer feeds.
- Token pages: Kubo Ekubo pool data, chart, trading and creator fee controls.
- Swap: routed external Ekubo market swaps.
- Portfolio: wallet token balances.
- Creator: launches belonging to the connected creator wallet.
- Metrics: verified Kubo factory launch metrics. Swap-level volume and fee analytics must not be inferred from retired bonding-curve data.

## Mainnet launch configuration

The browser launch flow remains disabled until the Kubo factory has been deployed, independently verified and explicitly approved for use.

Required variables:

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_KUBO_DIRECT_EKUBO_FACTORY_ADDRESS` | Kubo factory address used by the browser |
| `KUBO_DIRECT_EKUBO_FACTORY_ADDRESS` | Same factory address for server-side event indexing |
| `KUBO_FACTORY_START_BLOCK` | Verified factory deployment block |
| `NEXT_PUBLIC_KUBO_DIRECT_EKUBO_READY` | Keep `false` until Mainnet launch checks are approved |

Never place private keys, wallet credentials, JWTs, or service-role secrets in public environment variables. Keep the launch flag disabled and factory values unset until the approved Mainnet deployment is verified.

See [the direct-Ekubo deployment and verification checklist](docs/DEPLOYMENT_DIRECT_EKUBO.md). That checklist is not authorization to deploy or move funds.

## Local development

Requirements: Node.js 22+ and npm.

```bash
npm ci
npm run dev
```

Open http://localhost:3000.

## Quality checks

```bash
npm run lint
npm run test
npm run build
cd contracts
scarb --offline --release build
```

Compilation and local tests do not authorize Mainnet deployment or funds-moving transactions.
