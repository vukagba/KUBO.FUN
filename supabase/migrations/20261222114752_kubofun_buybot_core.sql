-- Kubofun BuyBot
-- Additive migration: does not modify existing Kubofun tables.
-- All access is restricted to the server-side service_role.

create table if not exists public.buybot_groups (
  id uuid primary key default gen_random_uuid(),
  telegram_chat_id bigint not null unique,
  telegram_chat_type text,
  telegram_chat_title text,
  telegram_chat_username text,
  enabled boolean not null default true,
  min_buy_usd numeric(20, 8) not null default 0
    check (min_buy_usd >= 0),
  alert_new_holders boolean not null default true,
  created_by_telegram_user_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.buybot_monitored_tokens (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null
    references public.buybot_groups(id) on delete cascade,
  chain text not null default 'starknet',
  dex text not null,
  token_address text not null,
  token_name text,
  token_symbol text,
  token_decimals smallint not null default 18
    check (token_decimals between 0 and 255),
  min_buy_usd numeric(20, 8)
    check (min_buy_usd is null or min_buy_usd >= 0),
  enabled boolean not null default true,
  added_by_telegram_user_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, chain, dex, token_address)
);

create table if not exists public.buybot_alerts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null
    references public.buybot_groups(id) on delete cascade,
  chain text not null default 'starknet',
  dex text not null,
  token_address text not null,
  token_name text,
  token_symbol text,
  transaction_hash text not null,
  event_index integer not null default 0,
  block_number bigint not null,
  block_timestamp timestamptz,
  buyer_address text,
  token_amount numeric(78, 0),
  quote_token_address text,
  quote_amount numeric(78, 0),
  buy_amount_usd numeric(20, 8),
  token_price_usd numeric(30, 18),
  market_cap_usd numeric(30, 8),
  liquidity_usd numeric(30, 8),
  is_new_holder boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sent', 'failed')),
  telegram_message_id bigint,
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (
    group_id,
    chain,
    dex,
    token_address,
    transaction_hash,
    event_index
  )
);

create table if not exists public.buybot_monitor_state (
  adapter_id text primary key,
  chain text not null default 'starknet',
  last_scanned_block bigint not null default 0,
  last_success_at timestamptz,
  last_error text,
  lease_owner text,
  lease_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists buybot_groups_enabled_idx
  on public.buybot_groups (enabled);

create index if not exists buybot_tokens_group_enabled_idx
  on public.buybot_monitored_tokens (group_id, enabled);

create index if not exists buybot_tokens_lookup_idx
  on public.buybot_monitored_tokens
  (chain, dex, token_address)
  where enabled = true;

create index if not exists buybot_alerts_delivery_idx
  on public.buybot_alerts (delivery_status, created_at);

create index if not exists buybot_alerts_group_created_idx
  on public.buybot_alerts (group_id, created_at desc);

create index if not exists buybot_alerts_transaction_idx
  on public.buybot_alerts (transaction_hash);

alter table public.buybot_groups enable row level security;
alter table public.buybot_monitored_tokens enable row level security;
alter table public.buybot_alerts enable row level security;
alter table public.buybot_monitor_state enable row level security;

revoke all on public.buybot_groups from anon, authenticated;
revoke all on public.buybot_monitored_tokens from anon, authenticated;
revoke all on public.buybot_alerts from anon, authenticated;
revoke all on public.buybot_monitor_state from anon, authenticated;

grant all on public.buybot_groups to service_role;
grant all on public.buybot_monitored_tokens to service_role;
grant all on public.buybot_alerts to service_role;
grant all on public.buybot_monitor_state to service_role;

-- Additional Telegram group settings and persistent bot update position.
ALTER TABLE public.buybot_groups
  ADD COLUMN IF NOT EXISTS alert_name text;

CREATE TABLE IF NOT EXISTS public.buybot_bot_state (
  state_key text PRIMARY KEY,
  state_value bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.buybot_bot_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buybot_bot_state FROM anon, authenticated;
GRANT ALL ON public.buybot_bot_state TO service_role;

-- Schedule delayed retries for failed Telegram alert deliveries.
ALTER TABLE public.buybot_alerts
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz;
