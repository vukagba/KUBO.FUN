# KuboFun Solana Bridge Program

This is the Solana-side component of KuboFun's independently operated bridge. It is a separate Anchor program; it is not a third-party bridge integration.

## Intended flow

- Solana → other chains: a user deposits an allowlisted SPL asset into a program-controlled vault. The program emits a transfer event containing the unique transfer ID, source chain, destination chain, mint, amount, recipient, and protocol version. KuboFun validators observe Solana finality and authorize mint/release on the destination chain.
- Other chains → Solana: KuboFun validators independently verify the source-chain finality and authorize a release from the Solana vault. The program checks the configured threshold of distinct validator transaction signers, validates the transfer ID has not been used, checks the registered mint, and transfers the exact amount to the recipient.

## Security design

- Validator signatures are Solana transaction signatures over the complete transaction message, which includes all instruction data and account metas. The program must verify each supplied validator is a configured signer, is a transaction signer, and appears only once.
- Validator-set updates are delayed and emitted as events. The initial policy is 5-of-7; it must be configured and verified before use.
- Every inbound transfer has a replay-protected PDA derived from the transfer ID.
- Every mint is explicitly registered; Token-2022 assets with unsupported extensions are rejected.
- The vault authority is a PDA. No private key controls user funds.
- No admin sweep or arbitrary withdrawal instruction is permitted.
- Emergency pause blocks new outbound locks and inbound releases.
- Amounts use integer base units only. Decimal conversion is performed off-chain for display only and is never trusted by the program.

## Build and test

Requires Rust, Solana CLI, and Anchor CLI. Build with `anchor build`; run local validator tests with `anchor test`.

## Current status

Scaffolding only until the Anchor program, integration tests, and validator transaction verification are implemented and tested. Do not deploy or use this program with real funds.