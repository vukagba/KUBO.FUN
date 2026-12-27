# KuboFun market-data reliability

## One source of truth

- Official KuboFun token prices come from the token's exact factory-created Ekubo 1% pool.
- The Ekubo positions API is the fast path. If it is missing or unavailable, the API reads the exact pool price directly from Ekubo Core using the factory TWAP extension.
- USD conversion uses Ekubo token prices first, then CoinGecko, then a liquid Starknet STRK market on DexScreener. USDC uses its $1 peg only as a fallback.
- A successful live valuation is saved to the existing \`kubo_factory_launches\` row. If all live USD sources briefly fail, the last saved quote/USD rate may be reused for at most 15 minutes. It is marked as cached in API responses and the UI. Cached values are not refreshed as though they were live.
- Market cards for official KuboFun launches do not retain unrelated third-party pair prices when the exact KuboFun pool lookup fails.

## Charts and volume

- KuboFun charts use indexed trades from the exact token/quote pool and exact-pool swap events newer than the indexer checkpoint.
- Pair-level OHLC feeds are not mixed into official KuboFun charts.
- Quiet intervals carry the last verified close forward with zero volume. This is a display line, not a fabricated trade.
- Trade counts use actual swap timestamps. USD volume reports its valuation coverage; incomplete USD values are not presented as a complete total.
- A 24-hour percentage is shown only when a verified baseline trade exists close enough to the 24-hour boundary. Otherwise the percentage is unavailable rather than guessed.

## RPC resilience

- Application RPC reads use a bounded concurrency queue, retry transient rate limits/provider errors, and fail over between the configured primary and ZAN.
- The scheduled trade indexer uses ZAN as its primary endpoint and the configured application RPC as a fallback, keeping routine indexing away from the main Alchemy quota.
- Successful server-side failovers log provider hostnames only; API keys and full URLs are never logged.
- Swap quote and wallet-balance polling is slower and pauses while the browser tab is hidden.
- BuyBot performs one bounded 200-block scan per minute rather than repeating eight scans in one invocation. It caches token metadata in warm workers and has its own read-only RPC fallback.

## Freshness and monitoring

- The Metrics page reports the last successful indexer run, newest indexed trade, last scanned block, and whether the indexer is behind schedule or has reported an error.
- The indexer is considered behind after 45 minutes without a successful run. This allows for the Hobby Vercel schedule's 15-minute interval and jitter.
- Token charts disclose when indexed history is temporarily unavailable and when USD conversion is using a recent saved quote rate.
- Fee analytics do not use a token USD snapshot older than 15 minutes.

## Operational boundaries

- No new database migration is required for these changes; the existing launch price fields are reused.
- The 15-minute Vercel indexer schedule remains unchanged.
- These changes are prepared on \`fix/kubofun-market-data-reliability\`. They are not production until reviewed, tested, merged with approval, and deployed with approval.
