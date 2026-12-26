# KuboFun public token registry

KuboFun exposes a public, machine-readable directory of tokens launched through its Starknet factory. The registry combines verified factory launch records with optional creator profile metadata.

## Endpoints

- `GET https://kubo-fun.vercel.app/api/tokens` — newest verified launches first.
- `GET https://kubo-fun.vercel.app/api/tokens?limit=100&offset=0` — paginated list (limit 1–200).
- `GET https://kubo-fun.vercel.app/api/tokens/{contract-address}` — canonical lookup by Starknet contract address.
- `GET https://kubo-fun.vercel.app/api/tokens/{symbol}` — convenience lookup by symbol. If a symbol is duplicated, the API returns HTTP 409 and contract-address matches; integrations should use addresses.
- `GET https://kubo-fun.vercel.app/api/tokens/{contract-address}/logo` — stable KuboFun-hosted logo path that redirects to the verified token-media object.

The `logo_url` field is a relative path (for example, `/api/tokens/0x…/logo`). Resolve it against the registry URL you fetched. This avoids trusting the incoming request's Host header.

The API is read-only and public. No API key is required.

## Verification and provenance

A token is included only when it has a record in KuboFun's verified factory-launch index. Each record includes the launch transaction hash, block number, creator address, quote asset, and pool position reference. These fields describe the KuboFun factory event; they are not a statement that an external wallet, explorer, or DEX has approved the token.

The factory launch event is the source of token name and symbol. Creator profile fields (description, website, X, Telegram, and logo) are supplemental and may be absent. Consumers should treat the contract address as the identity key and never rely on a symbol alone.

## Response versioning

Collection and detail responses include `schema_version: "1.0.0"`. The JSON Schema is published at `/token-list.schema.json` in this repository's public assets. Raw token supply and pool amounts are decimal strings to avoid precision loss in JavaScript clients.

The per-token `metadata_version` currently starts at 1. `metadata_updated_at` indicates the most recent profile update, falling back to the verified launch-index timestamp when no profile exists.

## Example

```bash
curl https://kubo-fun.vercel.app/api/tokens
curl https://kubo-fun.vercel.app/api/tokens/0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4
```

## Integration guidance

1. Fetch the registry over HTTPS.
2. Key and cache tokens by `chain_id + contract_address`.
3. Use the returned logo URL; do not scrape token logos from social profiles.
4. Refresh periodically and respect HTTP cache headers.
5. Use the provenance transaction hash and block number for independent on-chain verification.
6. Apply your own risk checks and listing policies.

KuboFun provides canonical launch metadata and provenance. External wallets, explorers, indexers, and DEXs retain their own token review and listing decisions.
