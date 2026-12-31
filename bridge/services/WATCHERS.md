# KuboFun Bridge Watcher Runtime — Step 10

## Added

- A transport-neutral watcher runner that scans bounded block ranges using a chain-specific scanner adapter.
- It independently asks a configured RPC finality verifier to validate each source transaction before trusting it.
- It checks chain identity, source/destination bridge addresses, token mapping, amount, nonce and source evidence through the validator core.
- It reserves verified transfers in a durable-journal interface before advancing the cursor.
- It supports replay-safe restarts: if a worker crashes after reservation but before checkpoint, the same event is observed again and the journal must reject the duplicate.
- It refuses to checkpoint a batch if any event fails verification.
- It keeps signing and destination submission outside the watcher process.

## Five chain deployments

Run separately configured watcher workers for Ethereum, Base and Arbitrum using the EVM scanner/finality adapter; a Solana worker using a program-log/signature scanner and finalized signature adapter; and a Starknet worker using a Starknet event scanner and L1-acceptance finality adapter. Starknet native L1/L2 messages also need a dedicated Core message lifecycle watcher. Each worker must use its own chain ID, bridge address, asset registry, finality policy and trusted deployment start block.

## Required production adapters

This package defines the watcher orchestration contract, not RPC-specific event decoders. Before production:
1. Implement and test scanner adapters that decode the exact deployed bridge events/instructions and verify program/contract emitters.
2. Implement a durable journal with a database unique constraint on (source chain, source transaction, event/instruction index) and transfer nonce.
3. Implement cursor compare-and-swap and worker leases/advisory locks.
4. Persist block hashes and reconcile/replay a configurable reorg window; do not use a single process's memory as canonical history.
5. Configure independent RPC providers and alert on lag, disagreement, RPC errors, reorgs and stalled cursors.
6. Add chain-specific integration tests on testnets before any signer consumes watcher output.

The included tests use injected scanner, finality and storage adapters. They prove orchestration and failure behavior only; they do not connect to live RPCs or establish that any watcher is running. The in-memory test harness is not production storage.

## Run

    cd bridge/services
    npm test
