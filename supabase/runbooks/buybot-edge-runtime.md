# KuboFun BuyBot — Supabase Edge Runtime

The BuyBot scans Ekubo swaps, verifies monitored tokens against the KuboFun Factory registry, attributes buyers from transaction receipts, and sends Telegram alerts.

## Market-data priority

- Token identity, decimals and total supply: deployed token contract and KuboFun Factory launch record.
- Token USD price: DexScreener first, Ekubo's official Starknet token USD price feed second, and the actual swap execution price as a clearly labelled fallback.
- Market cap: DexScreener when supplied; otherwise a clearly labelled FDV estimate using Factory-recorded total supply and the verified price.
- Liquidity: DexScreener when supplied; otherwise Ekubo pair TVL valued using official USD prices. If either non-zero reserve cannot be priced, liquidity remains unavailable rather than being understated.
- Buyer balance and holding percentage: Starknet RPC at the event block. If the receipt or RPC cannot prove the buyer, the bot labels the field unverified.

Only enabled tokens matching a KuboFun Factory launch and an Ekubo pool are monitored.

## Runtime functions

- `buybot-scan`: bounded scanner invocation, protected by the database lease and checkpoint.
- `buybot-telegram`: Telegram webhook, private management commands and queued alert delivery.
- `buybot-setup`: protected one-time Telegram webhook registration.

## Scheduling and secrets

The existing Supabase Function Secrets, Vault entries and `kubofun-buybot-scan` Cron job are retained. The Cron job runs every minute. Do not rotate secrets, recreate Cron, reset the checkpoint or run historical replay for a normal market-data upgrade.

## Safety

This upgrade does not change Factory contracts, launched tokens, database schema, migrations, BuyBot history, Telegram group settings or the live scan checkpoint.
