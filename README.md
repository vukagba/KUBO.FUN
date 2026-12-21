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

## Development, deployment and security status

This repository is independent Kubo application and contract work. It must use Starknet Mainnet configuration only; do not introduce Sepolia or other testnet configuration.

**The Kubo factory is deployed on Starknet Mainnet, has completed an independent security audit, and is in active use.** The factory must not be described as undeployed or awaiting its initial audit.

The previously reviewed operational items are recorded as resolved:

1. Swap transaction checks run silently in the background after the user clicks Swap. There is no separate simulation button or simulation workflow in the user interface.
2. Gas estimation review is resolved.
3. Shared Ekubo router balance handling review is resolved.
4. Deployment documentation and production configuration reconciliation is resolved.
5. The independent contract security audit is completed.

These five items are not open audit findings or outstanding work. Reopen an item only if new evidence identifies a new problem.

Local compilation, static checks, and off-chain tests do not submit transactions. Contract deployment, production deployment, and any transaction that moves funds require explicit approval.

## Stack

- Next.js and React
- TypeScript
- Starknet.js
- Cairo / Scarb
- Ekubo concentrated liquidity
