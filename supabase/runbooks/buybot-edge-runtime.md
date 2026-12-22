# Kubofun BuyBot — Supabase Edge Runtime

This branch moves the existing scanner and Telegram manager to Supabase Edge Functions. It does not change the deployed Kubofun factory or launched tokens.

## Functions

- `buybot-scan`: one bounded Ekubo scan cycle, protected by the existing database lease and checkpoint.
- `buybot-telegram`: Telegram webhook for private management commands, group registration, and queued alert delivery. Group chats only accept `/start`; management remains in private DMs.
- `buybot-setup`: one-time Telegram webhook registration.

The scanner preserves the existing scope: Kubofun factory launches only, Ekubo BUY events only, minimum USD threshold, receipt-based buyer attribution, and DexScreener-only token price / market-cap / liquidity. If DexScreener has not indexed the token or provides no usable liquidity, those fields remain unavailable.

## Required Supabase Edge Function secrets

In Supabase Dashboard → Project → Edge Functions → Secrets, add:

- `BUYBOT_TELEGRAM_BOT_TOKEN`: the Telegram bot token.
- `BUYBOT_TELEGRAM_WEBHOOK_SECRET`: a random 32–64 character string using only letters, digits, underscore, and hyphen.
- `BUYBOT_INTERNAL_SECRET`: a separate random 32–64 character string.
- `STARKNET_RPC_URL`: a Starknet mainnet RPC URL. If omitted, the scanner uses the existing public ZAN endpoint.

Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions automatically. Do not put secrets in GitHub.

Use the same value for `BUYBOT_INTERNAL_SECRET` in Supabase Function Secrets and the Vault secret below.

## Deploy

Deploy these three functions from this branch with JWT verification disabled because each endpoint verifies its own secret header:

- `buybot-scan`
- `buybot-telegram`
- `buybot-setup`

The source imports shared files under `supabase/functions/_shared/buybot`.

## Configure Vault and Cron

The migration enables `pg_cron` and `pg_net`. After deploying the functions and adding the Function Secrets, run this in the Supabase SQL Editor. The project's Vault was empty at the time this runbook was prepared.

```sql
select vault.create_secret('https://mfxywhpboodextevcpou.supabase.co', 'project_url');
select vault.create_secret('PASTE_THE_SAME_BUYBOT_INTERNAL_SECRET_HERE', 'buybot_internal_secret');

select cron.schedule(
  'kubofun-buybot-scan',
  '* * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
        || '/functions/v1/buybot-scan',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-buybot-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'buybot_internal_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $job$
);
```

This invokes one scan every minute. The existing checkpoint and lease prevent overlapping workers from advancing the same scan cursor. The scanner triggers Telegram delivery after a successful scan; failed deliveries remain in the database retry queue. Scanner and delivery workers use separate database leases so overlapping Edge Function invocations do not process the same checkpoint or alert batch concurrently.

## Register Telegram webhook

After the three functions and secrets are in place, invoke:

`POST https://mfxywhpboodextevcpou.supabase.co/functions/v1/buybot-setup`

with header:

`x-buybot-cron-secret: YOUR_BUYBOT_INTERNAL_SECRET`

The setup function registers `buybot-telegram` as the Telegram webhook and restricts updates to messages. It does not drop pending Telegram updates.

## Verify

1. Check the Supabase Cron job history for `kubofun-buybot-scan`.
2. Check Edge Function logs for `buybot-scan` and `buybot-telegram`.
3. In the bot's private DM, run `/help` and `/groups`.
4. In a Kubofun Telegram group, run `/start` as an administrator with the bot promoted to administrator.
5. Add a Kubofun-launched token and set only its minimum USD buy threshold.
6. Make a qualifying real buy and verify one alert row transitions from `pending` to `sent`.

Do not run a historical replay during cutover. The live checkpoint is retained. Do not run the old long-polling Telegram process once webhook mode is enabled.
