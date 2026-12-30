# Braavos and Ready X wallet integration

## How wallet token discovery works

Braavos and Ready X are listed as consumers of the AVNU Starknet Token API. Submit KUBO through the AVNU community token-review flow; acceptance there is the primary route for the token to propagate into both wallets. A KuboFun-hosted token list alone does not automatically add KUBO to either wallet.

## Verified KUBO token details

- Network: Starknet Mainnet (`SN_MAIN`)
- Name / symbol: KUBOFUN / KUBO
- Contract: `0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4`
- Decimals: 18
- Total supply: 1,000,000,000 KUBO
- Logo: `https://mfxywhpboodextevcpou.supabase.co/storage/v1/object/public/token-media/logos/362d7660f30636ffaa0c5a76eacf9d2d.png`
- Website: https://kubofun.app/
- X: https://x.com/Kubofun_app
- Telegram: https://t.me/kubofun

See `avnu-kubo-submission.json` for the submission data.

## Public KuboFun metadata and indexer endpoints

These endpoints are already implemented in the KuboFun application and read from the verified Factory launch registry:

- Token list: https://kubofun.app/api/tokens?limit=200&offset=0
- Token lookup: https://kubofun.app/api/tokens/0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4
- Token logo: https://kubofun.app/api/tokens/0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4/logo
- Factory launch event feed: https://kubofun.app/api/launches
- Token profile metadata: https://kubofun.app/api/launchpad/metadata?tokenAddress=0x2323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4

The token registry returns contract address, name, symbol, decimals, logo URL, description, website, social links, metadata version and Factory-event provenance. The launch feed reads the Factory's TokenLaunched events from Starknet Mainnet and enriches them with profile metadata.

## Braavos dApp Gallery listing

Braavos maintains a separate dApp metadata repository. The prepared entry is in `braavos/metadata.json`. The repository submission requires a project folder under `repository/kubofun/`, a square icon (up to 1 MB), a cover image (up to 1500x500), and a pull request.

Prepared assets:
- `braavos/icon.svg` — 256x256, self-contained
- `braavos/cover.svg` — 1500x500

Braavos' public guidance asks developers to contact the team to request dApp Gallery inclusion. A metadata PR is not itself a guarantee of gallery placement.

## Important distinction

AVNU token-directory approval is what can propagate KUBO's token details to Braavos and Ready X. Braavos dApp Gallery listing is a separate request for KuboFun as an application. Ready X's dApp connection support does not imply that it has the same public gallery or listing workflow.
