# Kubo.fun

Kubo.fun is a Starknet token launch and trading application.

## Product direction

- Direct-to-Ekubo token launches: no bonding curve and no graduation phase.
- Launch flow initializes the token's Ekubo pool and initial liquidity before trading opens.
- Discover lists Kubo launches; Markets covers the wider Starknet token market.
- Swap supports external Ekubo markets.
- Portfolio, creator dashboard, metrics, wallet connection, and account features are retained.
- Bridge and Bundler are not part of Kubo.fun.

## Current migration status

This repository starts from the separate StarkSwap redesign UI and integration baseline. Legacy launch-factory and curve-dependent routes are migration work, not production-ready Kubo launch infrastructure.

The Kubo launch factory and its Ekubo position custody model must be designed, reviewed, tested, and separately approved before any deployment or funds movement. Existing StarkSwap factories and launched tokens are out of scope and must remain untouched.

## Local development

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Environment

Create a local `.env.local` from the documented example variables. Never commit secrets, service-role keys, wallet credentials, or provider tokens.

## Quality checks

```bash
npm run lint
npm run build
```

See [the direct-Ekubo deployment and verification checklist](docs/DEPLOYMENT_DIRECT_EKUBO.md). Add contract and integration tests as the launch architecture is implemented. A successful build alone is not sufficient for launch readiness.
