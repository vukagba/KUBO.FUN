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

## Starkscan preparation blocker

The repository snapshot inspected at source commit `431a6322f92febf98d3c31a15323c0ea2dfacfa8` contains `contracts/Scarb.toml` and the Cairo source files, but **does not contain `contracts/Scarb.lock`**. A root-level `Scarb.lock` is also absent. The December 19 local build used a lockfile, and Starkscan's exact-verification workflow requires that exact root lockfile for Git/registry dependencies.

Therefore, do not create or submit a Starkscan verification package from this GitHub snapshot yet. The next required action is to recover the exact lockfile used in the successful December 19 build and add it to the GitHub source branch, after confirming it is the same file (previously recorded SHA-256: `b175d58f79f06ab3c3d328327877224899a7155d98a2e698113b3b3222cf8713`). Do not regenerate a substitute lockfile or alter dependency versions to make the verification package pass.

## Next step

Recover and commit the exact December 19 `contracts/Scarb.lock`, then inspect the precise Scarb target selectors and run Starkscan's local `verify prepare --list` and `verify package-check` workflow. Hosted submission remains a separate step. Source publication requires separate explicit consent.
