# KuboFun

KuboFun is a Starknet Mainnet token-launch, market-discovery and trading application built around direct Ekubo concentrated liquidity.

**Production application:** https://kubofun.app  
**Source repository:** https://github.com/vukagba/KUBO.FUN

## Product scope

- Fixed-supply token launches with a 1 billion token supply.
- 50,000 STRK target opening virtual market capitalization (0.00005 STRK per token at a 1 billion supply). Native USDC launches use a fixed $0.046/STRK reference snapshot: 2,300 USDC opening market cap and 0.0000023 USDC per token.
- STRK and native USDC quote assets. SOL remains disabled until its Mainnet metadata and routing are verified.
- Direct one-sided Ekubo liquidity; no bonding curve and no graduation phase.
- 50 STRK launch creation fee, separate from liquidity and swap fees.
- Locked position custody, creator fee allocation, holder rewards, burn and buyback support.
- Starknet market discovery, swap routing, portfolio tools, creator analytics and platform metrics.

## Fee model

The 1% Ekubo pool swap fee is allocated 40% to the creator, 40% to the Kubo treasury, and 20% to the Ekubo protocol. Creator allocation controls how the creator's 40% share is divided among creator wallet, holder rewards, and burn/buyback. The 50 STRK launch fee is separate.

## Architecture and operations

- [Direct Ekubo architecture](docs/ARCHITECTURE_DIRECT_EKUBO.md)
- [Deployment guide](docs/DEPLOYMENT_DIRECT_EKUBO.md)
- [Mainnet artifact manifest](docs/MAINNET_ARTIFACT_MANIFEST.md)
- [Mainnet deployment manifest](docs/MAINNET_DEPLOYMENT_MANIFEST.md)
- [Frontend theme standard](docs/FRONTEND_THEME_STANDARD.md)
- [Token registry](docs/token-registry.md)

## Production safety

- Use Starknet Mainnet only. Do not introduce Sepolia or another testnet into production configuration.
- Verify the current factory, router, token and Ekubo extension addresses against the deployed Mainnet contracts and the repository's network configuration before changing them.
- Never redirect launch discovery to another project's factory or import another project's launch history as KuboFun activity.
- Never submit an on-chain transaction that moves funds, deploys or upgrades contracts, or changes treasury custody without explicit project-owner approval.
- Production deployments and database migrations must be reviewed and verified. A successful frontend build alone does not establish contract correctness or on-chain safety.

## Development

- Next.js and React
- TypeScript
- Starknet.js
- Cairo / Scarb
- Ekubo concentrated liquidity

Run the web quality checks with `npm ci`, `npm test`, `npm run lint`, and `npm run build`. Cairo contracts are built and tested from the `contracts` directory using the versions pinned in the CI workflow.
