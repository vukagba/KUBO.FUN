# Step 21 — independent testnet operator rollout

## Hard boundary
This rollout is for isolated testnets only. Do not use mainnet RPCs, mainnet keys,
production databases, or real user assets. The repository contains operator
transport and quorum interfaces, not a fully packaged operator daemon. Do not
represent an operator as provisioned until its independent administrator has
deployed it, verified its identity, and passed the health checks.

## Seven-operator inventory
Each operator must have:
- A distinct validator ID matching the active validator set.
- A different administrator and independently controlled infrastructure.
- A separate mTLS client identity and CA trust policy.
- A dedicated KMS/HSM key for each chain-signing capability.
- Its own RPC provider account or independently operated node.
- A monitored health endpoint, audit log, paging contact and recovery owner.

Do not run all seven identities as containers on one host or under one cloud
account and call them independent. That defeats the 5-of-7 trust assumption.

## Enrollment sequence
1. Generate the validator identity and key inside the operator KMS/HSM boundary.
2. Exchange certificate signing requests out-of-band; verify fingerprints separately.
3. Add the public identity to the testnet validator set using a controlled epoch change.
4. Test authenticated health checks and rejection of expired, replayed and wrong-epoch requests.
5. Verify the operator signs only the canonical protocol-v1 digest after source finality.
6. Confirm one unavailable operator still allows quorum with the remaining six.
7. Confirm three unavailable operators prevent signing (fail closed).

## Current status
No independent operator hosts, administrators, certificates or KMS/HSM keys are
provisioned by this repository change. Deployment remains blocked until all
seven operator records are real and independently verified.
