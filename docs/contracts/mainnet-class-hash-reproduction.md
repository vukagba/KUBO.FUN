# Mainnet Contract Class-Hash Reproduction

**Status:** Local reproduction passed for all three deployed contracts.  
**Network:** Starknet Mainnet  
**Verification scope:** Reproduce Sierra class hashes from the December 19 contract source snapshot. This is not an audit and does not itself constitute explorer source verification.

## Build environment

- Scarb: `2.22.0` (Cairo `2.22.0`, Sierra `1.10.0`)
- Starkli: `0.4.2`
- Build: `scarb build`
- Build location: isolated temporary copy of the December 19 contract source, manifest, and lockfile. The original checkout was not modified.
- Result: build completed successfully and generated six Sierra contract artifacts.

## Deployed contracts reproduced

| Contract | Mainnet address | Reproduced Sierra class hash | Recorded deployed class hash | Result |
|---|---|---|---|---|
| KuboFactory | `0x07a88c82355665b3c104bcf2b7bd323789a66a629a188ec59c3d74c5e80b73dd` | `0x06dd726fa1a5e8c5fe8d17b2eded9e3ad5d777aa33ca740ccd2a3d19fe0aa589` | `0x6dd726fa1a5e8c5fe8d17b2eded9e3ad5d777aa33ca740ccd2a3d19fe0aa589` | Exact match |
| KuboTwapExtension | `0x02338c7029194894f231793e5d561110d794c4b8016e2554c3a6b50786014323` | `0x05111336719da9edb5886e9c586507766026855abb046c1e3832063120576e08` | `0x5111336719da9edb5886e9c586507766026855abb046c1e3832063120576e08` | Exact match |
| KuboToken (official KUBO) | `0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4` | `0x03fd7496676ea4812d00b2fc7b10c179e7f24ec2a4425882d97c39f1f4cf3a11` | `0x03fd7496676ea4812d00b2fc7b10c179e7f24ec2a4425882d97c39f1f4cf3a11` | Exact match |

The leading zeroes shown in the locally calculated hashes are hexadecimal formatting only; they do not change the numeric values.

## Additional build outputs

The same successful build produced Sierra artifacts for:

- `KuboBuybackBurner`
- `KuboPositionCustody`
- `KuboRewardsDistributor`

Their class hashes are recorded in the local build output but are outside the three-contract verification scope above.

## Interpretation and limitations

All three reproduced class hashes exactly match the recorded deployed class hashes. This strongly supports that the selected December 19 source snapshot and its compiler/dependency inputs reproduce the deployed Sierra classes.

This record does **not** claim:
- that Starkscan or another explorer has verified/published the source;
- that the contracts have undergone a new security audit;
- that the three additional contracts are deployed;
- that any contract was redeployed or changed on-chain.

## Recovered dependency lockfile

The exact December 19 `contracts/Scarb.lock` has now been restored on this PR branch. Its original local SHA-256 is `b175d58f79f06ab3c3d328327877224899a7155d98a2e698113b3b3222cf8713`. The GitHub copy is 4,236 characters and was fetched successfully from this branch. The original source snapshot commit `431a6322f92febf98d3c31a15323c0ea2dfacfa8` did not contain this lockfile; this PR adds it alongside the reproduction record without changing that historical source commit.

Do not regenerate a substitute lockfile or alter dependency versions to make a verification package pass.

**Important source-snapshot boundary:** this PR branch is based on the current `main` branch; it is not itself the December 19 source checkout. A direct comparison confirms that `contracts/src/twap_extension.cairo` and `contracts/Scarb.toml` differ between the historical source commit above and this PR branch, while the factory and token files checked are identical. Therefore, do not prepare a verification package from the PR branch's current `contracts/` tree. The exact historical source at commit `431a6322f92febf98d3c31a15323c0ea2dfacfa8` must be paired with the recovered lockfile. Keep the lockfile in the package root alongside that snapshot's `Scarb.toml`.

## Remaining verification work

The class-hash reproduction is documented and the exact dependency lockfile has been recovered. The remaining preparation work is to confirm the precise Scarb target selectors and run the appropriate local Starkscan preparation/package checks against the December 19 source snapshot plus this lockfile. Those checks have not yet been run. Hosted submission and source publication remain separate steps and require explicit consent.
