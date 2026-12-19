# Kubo Starknet Mainnet-fork validation report

Status: **PASS — 3 tests, 0 failures**. This is simulation evidence only, not a Mainnet deployment or production approval.

## Exact source relationship

The production/release source branch `feat/kubo-independent-product-cleanup` was at commit:

`a150044a8fed3e508a3fce15231fb46f1f59bee5`

The isolated fork-test branch `test/kubo-mainnet-fork-suite` was compared against that exact commit. GitHub reported:

- Base commit: `a150044a8fed3e508a3fce15231fb46f1f59bee5`
- Merge base: `a150044a8fed3e508a3fce15231fb46f1f59bee5`
- Production branch behind test branch: 0 commits
- Test branch ahead: 29 commits
- Changed files: only the fork-test package, its test trader, the fork-test README, and debug/backtrace settings in `contracts/Scarb.toml`.

No production contract source file was changed by the fork-test branch. This ties the fork results to the production contract source at the base commit above.

## Full fork-suite result

Command:

```bash
cd contracts/fork-tests
snforge test
```

Result on 19 December 2026:

```
Collected 3 test(s)
[PASS] mainnet_probe::pinned_mainnet_fork_reads_real_kubo_dependencies
[PASS] advanced_mainnet_scenarios::advanced_mainnet_buyback_twap_sell_and_usdc_scenarios
[PASS] factory_mainnet_launch::factory_deploys_and_launches_strk_and_usdc_pools_on_real_ekubo
Tests: 3 passed, 0 failed, 0 ignored, 0 filtered out
```

## Coverage demonstrated

- Reads the pinned Mainnet dependencies on a Starknet Mainnet fork.
- Deploys the Kubo factory stack in the fork and launches both STRK and native USDC pools against real Ekubo Core.
- Exercises real Core buy and sell directions and verifies quote/token balance changes.
- Confirms TWAP history is unavailable before the full 30-minute window.
- Exercises the 30-minute TWAP and verifies a short-lived spot-price manipulation does not move the TWAP by the same amount.
- Exercises the 5% minimum-output guard; an unsafe buyback reverts and queued quote funds remain unchanged.
- Executes a buyback after the TWAP window and verifies the launched-token supply decreases by the amount burned.
- Executes a bounded buyback chunk and verifies only the actual quote spent is deducted from pending funds.
- Exercises a native USDC pool swap in both directions.

All timestamp changes, simulated token funding, and contract deployments in this suite occur only in the local fork simulation. No Mainnet transaction, declaration, deployment, or fund movement was performed.

## Limits — still required before Mainnet

This suite does not prove:

- The deployed production factory exists or is configured.
- A live browser wallet can execute the launch flow.
- The standard Ekubo Quoter/Router route resolves and executes through the custom TWAP extension for a newly created pool.
- Frontend/API indexing, charts, price display, portfolio, creator tools, holder-reward UI, or production monitoring work end-to-end.
- The contracts have passed an independent security audit.
- Mainnet gas and extension storage costs are acceptable under real network conditions.

Those items remain separate release gates. Do not treat fork success as authorization to declare, deploy, enable launches, or move funds.
