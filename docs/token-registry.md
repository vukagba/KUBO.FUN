# KuboFun Token Registry

KuboFun publishes a public, machine-readable registry for tokens launched by the verified KuboFun Starknet Mainnet factory.

## Public endpoints

- `GET https://kubofun.app/api/tokens` — list every indexed KuboFun launch.
- `GET https://kubofun.app/api/tokens/KUBO` — look up a token by symbol.
- `GET https://kubofun.app/api/tokens/{contract-address}` — look up a token by its Starknet contract address.

A symbol lookup returns HTTP 409 when more than one launch uses that symbol. Use the contract-address endpoint to identify the exact token.

## Source of truth and verification

Registry entries come from `public.kubo_factory_launches`, which is populated by KuboFun's factory-event indexer. The indexer records the factory's `TokenLaunched` event, transaction hash, block number, creator, token name and symbol, quote asset, and pool position. The API does not accept arbitrary public token submissions and does not label an unverified external token as a KuboFun launch.

Token profile fields are merged from `public.token_metadata`. Missing optional profile data is returned as `null`; it does not invalidate factory provenance.

## Token list schema

The response schema is published at:

- `https://kubofun.app/token-list.schema.json`

The registry response includes the chain ID (`SN_MAIN`), contract address, token name and symbol, decimals, logo URI, website and social links, factory transaction provenance, market-price status, metadata version, and update timestamp.

## Integration notes

Wallets, explorers, indexers, and DEX interfaces may consume the list or query individual token records. KuboFun provides launch provenance and metadata; each external provider remains responsible for its own token-review, safety, and listing policies. Inclusion in this registry is not an endorsement or guarantee of token safety.
