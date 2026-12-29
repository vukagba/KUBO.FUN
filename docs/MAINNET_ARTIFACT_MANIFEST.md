# KuboFun Mainnet release artifact manifest

> **Historical artifact note — 29 December 2026:** This manifest records an earlier pre-deployment build and is not proof of the currently deployed Mainnet bytecode. KuboFun's factory is now deployed and in use at `0x7a88c82355665b3c104bcf2b7bd323789a66a629a188ec59c3d74c5e80b73dd`. Do not use the historical class hashes below to redeploy or upgrade production without matching them to the exact live contract and current reviewed source. The factory has since undergone an independent audit; this manifest does not contain the audit report or define its scope.

Historical status at the time this manifest was created: built and fingerprinted before deployment. The factory has since been deployed; the hashes below must be independently reconciled with the live contract before use.

- Repository: `vukagba/KUBO.FUN`
- Release branch: `feat/kubo-independent-product-cleanup`
- Contract source/build commit: `431a6322f92febf98d3c31a15323c0ea2dfacfa8`
- Build: `scarb --release build` (passed)
- Unit tests: `scarb test` (14 passed, 0 failed)
- Mainnet fork suite: 3 passed, 0 failed (separate fork-validation branch; simulation only)
- Production dependency audit: `npm audit --omit=dev` (0 vulnerabilities)
- Hash implementation: Starknet.js `hash.computeContractClassHash` and `hash.computeCompiledClassHash`
- Checksums: SHA-256 over the exact generated JSON files under `contracts/target/release/`

These hashes and checksums identify the exact contract artifacts from the source/build commit above. Any change to contract source, Scarb configuration, compiler/dependency versions, or generated artifacts requires regenerating and re-verifying this manifest.

| Contract | Sierra class hash | Compiled class hash |
|---|---|---|
| KuboFactory | `0x6dd726fa1a5e8c5fe8d17b2eded9e3ad5d777aa33ca740ccd2a3d19fe0aa589` | `0x2d40526dabaad2e8a1185b19107551c7d15b3099770db3e6eabc02f35691519` |
| KuboToken | `0x3fd7496676ea4812d00b2fc7b10c179e7f24ec2a4425882d97c39f1f4cf3a11` | `0x6f823688dceec37e0a3b6f1196c20ed132b12dc97a2488c98f944419a0df426` |
| KuboPositionCustody | `0x2c52c270d93f5f4e25fb6e451054d0a29100ba99b1497fca54ce3bb2757dc96` | `0x278d62683ef9093d6ecbe034a0e0a65affdec30dad57207bc899f6e438fd568` |
| KuboBuybackBurner | `0x3ac53d5bacf009c4b9542459feaee92a99f47aa7b73da8e6a721134f062ee27` | `0x7e8dc70ffcc3c86fbe509c9bdd4309fd9db35ec4199d6cf43c2a4e9822c56e2` |
| KuboRewardsDistributor | `0x3f8974b9bd632c89e56ab3eb534d64b7244cbc345fc8d65c36f2b0cc413e1af` | `0x683e638bcbbb36a0ebb3118ba5fa3c4e33378bed534998f0bbfd2e1b6f26b16` |
| KuboTwapExtension | `0x5111336719da9edb5886e9c586507766026855abb046c1e3832063120576e08` | `0x754efd560580ec9d0639ca4ce0e978e07c91dca09e6289d1e3a6109c839a5cf` |

## SHA-256 checksums

| Contract | Sierra JSON | CASM JSON |
|---|---|---|
| KuboFactory | `1cb9296c300c41437259067b50d4f32f40d636b96cd5f87ba9212c80d2e4705e` | `02f70da793e21b926d3bf8b9bd5d3ec00a91a2c8c82c354e7b823fd1333ad4e7` |
| KuboToken | `4b741e593e479786e142be4d77eafb4f438bfe31c0cadbfb7a990fdeb064c56f` | `7df0079b47a26a9a5f8341143454780052efd37484ee500b530e6db11f3d3d6e` |
| KuboPositionCustody | `83b50f54e8b0fc4406b3bd9052d850d2d60804ac2034a4d94aadc31fb7cf7fc6` | `2c5a681cc8238419a3f80e72cc63b791c318592fc37d143edb00e4246658ff86` |
| KuboBuybackBurner | `1dbd3833e74f33aa7d0772f08fc8fc2a84c59d365fc6846f020ec04ebc1afb68` | `367ce992bb52e328b03ba8cbfe02992ee71959e94d9ada17c3f297c22d8ce10d` |
| KuboRewardsDistributor | `b2945f737a615e173b0f98ec92dc2875561fb6a519e36b2c76fe8ad7ae858e1f` | `ad184b295e84f949de8d8315ed9acfff5dc6403dd1d85987be9ab34b255c8e94` |
| KuboTwapExtension | `66bb7b23012b4bbc92b7de51734bb07719fd7211fb2e8394f267d91d6d7ceef2` | `75024b966853488a18ccf2059c65d5916a9eecf6131e860e77f0799a4fddf1e7` |

## Mainnet deployment values still requiring confirmation

- Owner address: **not yet confirmed**
- Treasury address: **not yet confirmed**
- Deployment account/address and signing method: **not yet confirmed**
- Constructor calldata: must be independently assembled and reviewed against the constructor ABI and the verified addresses in `lib/kubo/network-config.ts`.
- The factory audit has since been completed. This manifest is not the audit report; verify the exact reviewed source commit and scope. It is not deployment authorization.

## Network constants recorded in the deployment runbook

- Ekubo Core: `0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b`
- Ekubo Positions: `0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067`
- STRK: `0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d`
- Native USDC: `0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb`
- Pragma oracle: `0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b`
