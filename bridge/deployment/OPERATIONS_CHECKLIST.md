# Step 25 — testnet operational readiness checklist

Mark an item complete only when evidence is attached to the bridge release record.

## Validator and operator controls
- [ ] Seven independently administered operators enrolled.
- [ ] 5-of-7 signing succeeds; 4-of-7 cannot authorize.
- [ ] Duplicate, unknown, expired and wrong-epoch attestations are rejected.
- [ ] One/two unavailable operators do not stop quorum; three unavailable stops signing.
- [ ] Key rotation and validator removal are exercised on testnet.

## Chain and asset controls
- [ ] All five RPC endpoints pass the read-only chain identity preflight.
- [ ] Independent RPC cross-checks agree on source transaction and finality.
- [ ] Token mappings, decimals, limits and fee behavior are reviewed per asset.
- [ ] Solana program ID is generated, synchronized and verified.
- [ ] Starknet Core address and L1/L2 message selectors are verified from official sources.

## Transfer and recovery controls
- [ ] Every supported route completes deposits and withdrawals on testnet.
- [ ] Amounts and recipients match exactly.
- [ ] Duplicate and replay attempts are rejected.
- [ ] Source reorg/non-finalized event does not release destination funds.
- [ ] Destination timeout is reconciled without duplicate broadcast.
- [ ] Global pause blocks new reservations and releases.
- [ ] Stuck transfer and refund/recovery process is demonstrated.

## Operations and security
- [ ] Alert delivery, dashboards and on-call escalation tested.
- [ ] PostgreSQL backup/restore and worker lease recovery tested.
- [ ] Daily limits and concurrent reservations tested against shared PostgreSQL.
- [ ] Incident response and key compromise drills completed.
- [ ] Independent audit findings fixed and independently retested.

A blank checkbox is a blocker. Passing a code build or mocked test does not
satisfy a live testnet or security-audit requirement.
