# Kubo.fun

Kubo is a Starknet Mainnet token-launch and trading application built around direct Ekubo concentrated liquidity.

## Product scope

- Fixed-supply token launches with a 1 billion token supply.
- 50,000 STRK target opening virtual market capitalization (0.00005 STRK per token at a 1 billion supply). Native USDC launches use a fixed $0.046/STRK reference snapshot: 2,300 USDC opening market cap and 0.0000023 USDC per token.
- The Pragma address is retained for optional future USD display/analytics only; launch pricing never calls the oracle, so oracle availability cannot block STRK or USDC launches.
- STRK and native USDC quote assets. SOL remains disabled until its Mainnet metadata and routing are verified.
- Direct one-sided Ekubo liquidity; no bonding curve and no graduation phase.
- 50 STRK launch creation fee, separate from liquidity and swap fees.
- Locked position custody, creator fee allocation, holder rewards, burn and buyback support.
- Mainnet-only wallet and RPC configuration.

## Fee model

The 1% Ekubo pool swap fee is allocated 40% to the creator, 40% to the Kubo treasury, and 20% to the Ekubo protocol. Creator allocation controls how the creator's 40% share is divided among creator wallet, holder rewards, and burn/buyback. The 50 STRK launch fee is separate.

## Development and safety

This repository is independent Kubo application and contract work. It must use Starknet Mainnet configuration only; do not introduce Sepolia or other testnet configuration.

Local compilation, static checks, and off-chain tests are permitted without submitting transactions. Contract deployment, production deployment, and any transaction that moves funds require explicit approval.

A successful frontend build does not mean the Kubo factory is deployed or configured. Set the verified Mainnet factory address and deployment start block only after the contract deployment has been separately approved and verified. Until then, launch discovery must remain empty rather than reading another project's factory or launch history.

## Stack

- Next.js and React
- TypeScript
- Starknet.js
- Cairo / Scarb
- Ekubo concentrated liquidity
