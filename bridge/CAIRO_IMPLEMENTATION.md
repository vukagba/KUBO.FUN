# Starknet endpoint implementation status

The Starknet-side native Ethereum route is now scaffolded in the existing Cairo
workspace without changing the existing KUBO token contract or its deployment.

## Added Cairo contracts

- `contracts/src/bridge.cairo` — `KuboFunStarknetBridge`
  - Authenticated `#[l1_handler]` accepts deposits only from the configured
    Ethereum bridge address.
  - Checks the L1/L2 token mapping, recipient, amount and deposit nonce.
  - Mints the mapped Starknet representation after validation.
  - For withdrawals, takes the mapped token from the user, burns it from bridge
    custody, and sends an L2 -> L1 message to the configured Ethereum bridge.
  - Includes one-to-one asset mappings, pause control and replay protection.
  - Starts paused; an administrator must configure mappings and deliberately
    unpause after both endpoints are deployed and verified.

- `contracts/src/bridge_wrapped_token.cairo` — `KuboBridgeWrappedToken`
  - Separate ERC-20 representation for bridge assets.
  - Only the configured bridge can mint or burn.
  - Does not alter the existing fixed-supply KUBO token.
  - Admin can rotate the bridge authority; this must be governed by a secure
    multisig and operational controls before any production use.

## Cross-chain payload agreement

Ethereum -> Starknet deposit payload, consumed by the Cairo L1 handler:

`[l1TokenAddress, starknetTokenAddress, starknetRecipient, amount, nonce]`

Starknet -> Ethereum withdrawal payload:

`[l1TokenAddress, starknetTokenAddress, evmRecipient, amount, nonce]`

The withdrawal message destination is the configured Ethereum bridge contract.
The Ethereum endpoint must consume the exact payload through Starknet Core.

For compatibility with the one-felt amount encoding used by the Solidity
endpoint, the Cairo contract rejects amounts above the Starknet felt range.
This is a conservative initial limit, not an assertion that every ERC-20 asset
uses the same decimals. Token decimals and conversion rules must be configured
and audited per asset pair.

## Important limitations

This is an initial implementation, not a verified bridge release. The existing
KUBO token is not automatically bridgeable and is not modified here. Each
supported asset requires a dedicated, audited mapping and compatible wrapped
representation. The wrapped token's bridge authority must be set to the exact
deployed bridge contract.

The code has not yet passed a Scarb/Snforge compile-and-test run in this
environment. There is no testnet deployment or end-to-end transfer proof.
Do not unpause, deploy to mainnet, or accept user funds until compilation,
security tests, exact Starknet Core compatibility checks, testnet end-to-end
verification and an independent audit are complete.
