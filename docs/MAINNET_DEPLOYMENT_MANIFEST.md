# Kubo Mainnet deployment manifest

Status: **Mainnet contracts deployed; KuboFun launch application is live**. This manifest records the release artifacts, deployment transactions, live factory configuration, and pinned dependencies. It is an operational record, not an independent security audit or authorization for additional production actions.

## Confirmed deployment identities (user supplied)

- Owner: `0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066`
- Treasury: `0x01190c9b2a84d7cca6ff8acedccf05f9a3d0132cf550e752a3d3b857bab0f9aa`

The factory's live `get_owner` and `get_treasury` reads match these addresses. The deployed factory owner is the user's Braavos wallet.

## Build artifacts and class hashes

Package: `kubo_contracts`  
Scarb version used by the project: `2.22.0`  
Ekubo dependency: `EkuboProtocol/starknet-contracts@v5.1.0`

| Contract | Class hash |
|---|---|
| `KuboToken` | `0x3fd7496676ea4812d00b2fc7b10c179e7f24ec2a4425882d97c39f1f4cf3a11` |
| `KuboPositionCustody` | `0x2c52c270d93f5f4e25fb6e451054d0a29100ba99b1497fca54ce3bb2757dc96` |
| `KuboBuybackBurner` | `0x3ac53d5bacf009c4b9542459feaee92a99f47aa7b73da8e6a721134f062ee27` |
| `KuboRewardsDistributor` | `0x3f8974b9bd632c89e56ab3eb534d64b7244cbc345fc8d65c36f2b0cc413e1af` |
| `KuboTwapExtension` | `0x5111336719da9edb5886e9c586507766026855abb046c1e3832063120576e08` |
| `KuboFactory` | `0x6dd726fa1a5e8c5fe8d17b2eded9e3ad5d777aa33ca740ccd2a3d19fe0aa589` |

The factory constructor accepts Sierra class hashes for the five child classes; the factory itself is declared separately. All six classes were declared successfully from these artifacts; transaction hashes are recorded below.

## Release artifact fingerprints (source commit 431a6322f92febf98d3c31a15323c0ea2dfacfa8)

These values were generated from the release artifacts on the stated commit. Do not reuse after contract-source changes or rebuilding from another revision.

| Contract | Compiled class hash | Sierra SHA-256 | CASM SHA-256 |
|---|---|---|---|
| KuboFactory | `0x2d40526dabaad2e8a1185b19107551c7d15b3099770db3e6eabc02f35691519` | `1cb9296c300c41437259067b50d4f32f40d636b96cd5f87ba9212c80d2e4705e` | `02f70da793e21b926d3bf8b9bd5d3ec00a91a2c8c82c354e7b823fd1333ad4e7` |
| KuboToken | `0x6f823688dceec37e0a3b6f1196c20ed132b12dc97a2488c98f944419a0df426` | `4b741e593e479786e142be4d77eafb4f438bfe31c0cadbfb7a990fdeb064c56f` | `7df0079b47a26a9a5f8341143454780052efd37484ee500b530e6db11f3d3d6e` |
| KuboPositionCustody | `0x278d62683ef9093d6ecbe034a0e0a65affdec30dad57207bc899f6e438fd568` | `83b50f54e8b0fc4406b3bd9052d850d2d60804ac2034a4d94aadc31fb7cf7fc6` | `2c5a681cc8238419a3f80e72cc63b791c318592fc37d143edb00e4246658ff86` |
| KuboBuybackBurner | `0x7e8dc70ffcc3c86fbe509c9bdd4309fd9db35ec4199d6cf43c2a4e9822c56e2` | `1dbd3833e74f33aa7d0772f08fc8fc2a84c59d365fc6846f020ec04ebc1afb68` | `367ce992bb52e328b03ba8cbfe02992ee71959e94d9ada17c3f297c22d8ce10d` |
| KuboRewardsDistributor | `0x683e638bcbbb36a0ebb3118ba5fa3c4e33378bed534998f0bbfd2e1b6f26b16` | `b2945f737a615e173b0f98ec92dc2875561fb6a519e36b2c76fe8ad7ae858e1f` | `ad184b295e84f949de8d8315ed9acfff5dc6403dd1d85987be9ab34b255c8e94` |
| KuboTwapExtension | `0x754efd560580ec9d0639ca4ce0e978e07c91dca09e6289d1e3a6109c839a5cf` | `66bb7b23012b4bbc92b7de51734bb07719fd7211fb2e8394f267d91d6d7ceef2` | `75024b966853488a18ccf2059c65d5916a9eecf6131e860e77f0799a4fddf1e7` |

## Network constants

| Item | Mainnet value |
|---|---|
| Starknet chain ID | `0x534e5f4d41494e` |
| Ekubo Core | `0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b` |
| Canonical Ekubo Positions v5.1.0 | `0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067` |
| STRK | `0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d` |
| Native USDC | `0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb` |
| Pragma reference | `0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b` |

The oracle address remains a constructor-pinned reference only. No launch path calls it.

## KuboFactory constructor calldata

Pass arguments in this exact order:

1. `owner: ContractAddress` = `0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066`
2. `treasury: ContractAddress` = `0x01190c9b2a84d7cca6ff8acedccf05f9a3d0132cf550e752a3d3b857bab0f9aa`
3. `KuboToken class hash: ClassHash`
4. `KuboPositionCustody class hash: ClassHash`
5. `KuboBuybackBurner class hash: ClassHash`
6. `KuboRewardsDistributor class hash: ClassHash`
7. `KuboTwapExtension class hash: ClassHash`
8. `Ekubo Core: ContractAddress`
9. `Ekubo Positions: ContractAddress`
10. `STRK: ContractAddress`
11. `native USDC: ContractAddress`
12. `Pragma reference: ContractAddress`

The constructor rejects non-Mainnet chain IDs and mismatched pinned Ekubo/quote-token/oracle addresses.

## Factory-created child contracts

The factory deploys these contracts atomically in its constructor. The deployer for all three is the factory contract address.

| Child | Constructor calldata, in order | Deployment salt |
|---|---|---|
| TWAP extension | `factory, Ekubo Core` | `0x4b55424f5f545741505f455854454e53494f4e` |
| Position custody | `factory, treasury, Ekubo Core, Ekubo Positions, TWAP extension` | `0x4b55424f5f504f534954494f4e5f435553544f4459` |
| Buyback burner | `owner, custody, Ekubo Core, TWAP extension` | `0x4b55424f5f4255594241434b5f4255524e4552` |

After deploying custody, the factory registers it once with the TWAP extension. After deploying the burner, the factory registers it once with custody.

## Per-launch deployments

- **KuboToken** constructor: `name: ByteArray, symbol: ByteArray, initial_holder: factory, authorized_burner: custody`. The factory mints exactly 1,000,000,000 tokens at 18 decimals, then transfers the supply to custody.
- **KuboRewardsDistributor** constructor: `factory: ContractAddress, creator: ContractAddress, custody: ContractAddress`. Its deployer is the factory and its salt is the Ekubo position ID.
- Token deployment salt is selected from the user salt by the factory's Starknet contract-address derivation routine until the predicted token address is lower than the quote-token address. This makes the launch token token0.

## Launch pool parameters

- Quote assets: STRK (18 decimals) and native USDC (6 decimals); SOL remains disabled.
- Supply: 1,000,000,000 tokens, 18 decimals.
- STRK opening valuation: 50,000 STRK; opening price 0.00005 STRK/token; exact opening tick **-9,903,493**.
- USDC opening valuation: 2,300 USDC fixed snapshot; opening price 0.0000023 USDC/token; exact opening tick **-40,613,643**.
- Exact Q128 opening square-root ratios: STRK `2406159691680045115450337724776250528`; USDC `516063760833704781729771573554`.
- Pool fee: `3402823669209384634633746074317682114` (1% in Ekubo 0.128 fixed-point).
- Tick spacing: `1`; bounds: opening tick through Ekubo maximum tick `88,722,883`.
- Extension: factory-deployed Kubo TWAP extension.
- Initial liquidity: token0-only; quote amount zero; custody NFT owner.
- Expected liquidity from the pinned Ekubo math: STRK `7,071,066,059,228,444,773,902,915`; USDC `1,516,574,980,955,801,032`.
- Ekubo deposit rounding: the deposit amount rounds up while the read-only principal view rounds down; these can differ by one base unit. Any unspent token0 remainder stays in the shared Positions contract. Custody measures the actual token0 balance delta and enforces at least 95% of supply in the position.
- Separate launch fee: 50 STRK. No creator or treasury quote liquidity.

## First-buyer single-pool swap math (Ekubo v5.1.0)

The regression test `first_strk_and_usdc_buyer_swaps_match_ekubo_v5_1_math` calls Ekubo's own `swap_result` function with the exact opening square-root ratio, calculated liquidity, 1% fee and token1-input direction. These are deterministic single-pool math simulations, not RPC/router transaction traces:

| First buyer input | Pool fee | Token0 output | Price impact vs spot output after fee |
|---|---:|---:|---:|
| 1 STRK | 0.01 STRK | 19,799.607967665070977159 tokens | approximately 0.00198% |
| 1 USDC | 0.01 USDC | 430,249.588207557551966655 tokens | approximately 0.04303% |

Both swaps consume the requested quote-token input, deduct the 1% fee in the quote asset, and return launched token0. The tests also assert the exact post-swap Q128 square-root ratios. These are deterministic math tests, not live Router/Quoter or wallet-transaction traces. KuboFun pools have since been created; live execution checks must be recorded separately against the actual deployed pools and transactions.

## Required final-build record (completed)

Completed before declaration: all six class hashes, compiled class hashes, and artifact SHA-256 fingerprints above correspond to release source commit `431a6322f92febf98d3c31a15323c0ea2dfacfa8`. Cairo tests passed (14/14), release build passed, and all six declarations succeeded.

From the `contracts` directory, after the final source has been pulled and compiled, enumerate the artifacts and calculate each Sierra class hash with the documented Starknet Foundry command:

```bash
find target -type f -name '*.contract_class.json' -print
sncast utils class-hash --sierra-file <path-to-contract_class.json>
sha256sum <path-to-contract_class.json>
```

Run the hash command for the six named Kubo contracts only. Keep the matching `.compiled_contract_class.json` artifact beside each Sierra artifact and record its SHA-256 as well. Do not declare anything as part of this hash-generation step.

Declarations and factory deployment were explicitly authorized by the user and completed. Token launches, pool creation, production website deployment, launch enablement, and any further funds movement remain separate actions and are not authorized by this record.


## Recorded release validation (19 December 2026)

- Cairo contract tests: 14 passed, 0 failed.
- Cairo release build: passed.
- Mainnet fork scenarios: 3 passed, 0 failed (fork simulation only).
- Frontend tests: 14 passed, 0 failed; lint: 0 errors (89 warnings); production build passed on the previously validated frontend revision.
- `npm audit --omit=dev`: 0 vulnerabilities.
- GitHub Actions run 535 was retried after both jobs failed without steps or downloadable logs. Retry was accepted and queued; green CI is still pending.
- Internal source review only; independent security audit remains outstanding.

## Mainnet deployment record (19 December 2026)

- Factory: `0x07a88c82355665b3c104bcf2b7bd323789a66a629a188ec59c3d74c5e80b73dd`
- Factory deployment transaction: `0x00d1b4b1a3c9c1a7b0ee90e71c41cf82aaa25f5d696ee5d21645094fe541d1ff`
- Factory deployment block: `19764173` (Accepted on L2; execution succeeded).
- Factory owner (live read): `0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066`
- Treasury (live read): `0x01190c9b2a84d7cca6ff8acedccf05f9a3d0132cf550e752a3d3b857bab0f9aa`
- Position custody: `0x043e6b4ea6bcf56d26749e455ac34af27df6f409c0bd7e88d25dc1bb350c68d0`
- Buyback burner: `0x52f6539b28f3bae0dc1de5da7f39178aa529b5b60263991cc8fd652c83db699`
- TWAP extension: `0x2338c7029194894f231793e5d561110d794c4b8016e2554c3a6b50786014323`
- Factory launch count at the deployment snapshot: `0` (live read on 19 December 2026). Subsequent platform history records four KuboFun token launches; use the current factory event index for authoritative token addresses and position IDs.
- Live storage reads confirmed custody, burner, and TWAP links, approved treasury, canonical Ekubo Core and Positions, and intended owner.
- Deployment block number: **19764173** (receipt: Accepted on L2; execution succeeded). The indexer must begin scanning from this block.

Supporting declaration transactions:

| Contract | Declaration transaction |
|---|---|
| KuboToken | `0x357d0a7614eba92c5d26189cf9389fa93a4a40d96afc5d8b793b257b0399557` |
| KuboPositionCustody | `0x3350411fdf664e32168cf94cfdde1d0a0f688ff1b0d07a6f424d56285db51bb` |
| KuboBuybackBurner | `0x4a447a45c4d226d3589a7be6fd9ba6bfd340182c674460832e626c74056f278` |
| KuboRewardsDistributor | `0x248724ad96739ba4b5cde32c5746e34b591b61cf51d4d423f373231bf5e1b20` |
| KuboTwapExtension | `0x25c1b05023a30f43437a2ec608cfc77bc51b2573840772d12af2d09ed4beb43` |
| KuboFactory | `0x275c905dc6f8e0635fe44104f837698f71f7cd64278f9be324d6b66bd1ab571` |

## Remaining operational gates

1. Keep `KUBO_FACTORY_START_BLOCK=19764173` configured in server and public environments; monitor the factory event index from that block and reconcile it against all subsequent launches.
2. Maintain monitoring, indexer, incident-response, and frontend integration checks; record verified status rather than treating this historical manifest as proof of current operational health.
3. Obtain an independent security review when sponsorship is available; current evidence is internal source review and tests, not an audit.
4. Maintain separate live quote/router and wallet-transaction verification records for the deployed Kubo pools. The deterministic math table above is not evidence of live router execution.
5. Keep the example environment default set to `false`; production launch readiness is controlled separately in the live Vercel environment and must not be changed without explicit approval.
6. Further production deployments, launch-readiness changes, and additional on-chain actions require separate explicit approval.

Six contract classes have been declared and the Kubo factory has been deployed on Mainnet. The zero-launch count above is the original deployment snapshot, not the current state: subsequent KuboFun platform history records four token launches and associated pools. Consult the live factory event index for current addresses, positions, and transaction receipts.
