# KuboFun EVM bridge workspace

This workspace contains the Ethereum escrow endpoint for KuboFun's native
Ethereum <-> Starknet route. It is isolated from the existing application and
does not change the current KuboFun token or deployed contracts.

## Current implementation

- ERC-20 escrow on Ethereum through `lockToStarknet`.
- Native Starknet Core L1 -> L2 message dispatch.
- Starknet Core L2 -> L1 message consumption before escrow release.
- Explicit one-to-one L1/L2 token mapping.
- Exact-received-amount check (fee-on-transfer assets are rejected).
- Per-asset locked/released accounting and monotonically increasing deposit nonce.
- Admin handover, asset configuration and emergency pause.
- Reentrancy guard on both asset-moving entry points.
- Self-contained Foundry tests with mocked ERC-20 and Starknet Core endpoints.

## Message format contract

Ethereum -> Starknet deposit payload:

`[l1TokenAddress, starknetTokenAddress, starknetRecipient, amount, nonce]`

Starknet -> Ethereum withdrawal payload consumed by this contract:

`[l1TokenAddress, starknetTokenAddress, evmRecipient, amount, nonce]`

The L2 bridge must use the exact field order and integer representation. The L2
implementation must validate the configured L1 bridge sender in its
`#[l1_handler]`, validate the token mapping and recipient, and make the
withdrawal message only after it has irreversibly burned/escrowed the bridged
representation. Do not deploy one side with a different payload schema.

## Build and test

Install Foundry, then run:

```sh
cd bridge/evm
forge fmt --check
forge test -vvv
```

The tests use local mocks. They do **not** prove compatibility with a live
Starknet Core deployment or complete a cross-chain testnet transfer.

## Deployment blockers

- Obtain and independently verify the official Starknet Core address for the
  selected Ethereum network at deployment time.
- Deploy and verify the matching Starknet bridge contract and confirm its L1
  handler selector and payload schema.
- Configure only audited token pairs; do not assume equal decimals.
- Complete cross-chain finality, stuck-message recovery and monitoring runbooks.
- Complete independent security review and end-to-end testnet verification.

No production addresses, token mappings, private keys, or live-fund switches are
embedded here. This workspace is not production-ready and must not be used to
bridge real assets.
