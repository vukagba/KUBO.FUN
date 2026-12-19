-- StarkSwap bridge identity and history foundation.
-- Apply only after reviewing the schema against the deployed Supabase project.
-- Client roles receive read-only access to rows owned by auth.uid().
-- Trusted server routes must perform writes after validating the Supabase session
-- and a fresh, chain-specific wallet signature. Never trust a client-supplied address.

create extension if not exists pgcrypto;

create table if not exists public.bridge_wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chain_id text not null,
  address text not null,
  address_normalized text not null,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (chain_id, address_normalized),
  unique (user_id, chain_id, address_normalized)
);

create index if not exists bridge_wallets_user_idx
  on public.bridge_wallets (user_id, created_at desc);

create table if not exists public.bridge_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'near-intents',
  provider_quote_id text,
  status text not null default 'preview'
    check (status in ('preview', 'committed', 'expired', 'cancelled', 'completed', 'failed', 'refunded')),
  from_chain text not null,
  from_asset text not null,
  to_chain text not null,
  to_asset text not null,
  amount_in numeric(78, 0) not null check (amount_in > 0),
  amount_out_estimate numeric(78, 0),
  recipient_wallet_id uuid references public.bridge_wallets(id) on delete set null,
  refund_wallet_id uuid references public.bridge_wallets(id) on delete set null,
  quote_expires_at timestamptz,
  provider_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_quotes_user_created_idx
  on public.bridge_quotes (user_id, created_at desc);
create index if not exists bridge_quotes_status_expiry_idx
  on public.bridge_quotes (status, quote_expires_at);

create table if not exists public.bridge_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  quote_id uuid references public.bridge_quotes(id) on delete set null,
  provider text not null default 'near-intents',
  provider_deposit_address text,
  provider_deposit_memo text,
  deposit_tx_hash text,
  destination_tx_hash text,
  status text not null default 'awaiting_deposit'
    check (status in (
      'awaiting_deposit', 'known_deposit', 'processing',
      'incomplete_deposit', 'completed', 'refunded', 'failed'
    )),
  status_detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists bridge_transactions_user_created_idx
  on public.bridge_transactions (user_id, created_at desc);
create index if not exists bridge_transactions_status_idx
  on public.bridge_transactions (status, updated_at);

alter table public.bridge_wallets enable row level security;
alter table public.bridge_quotes enable row level security;
alter table public.bridge_transactions enable row level security;

-- Users may read only their own linked wallets and bridge history.
-- Deliberately no authenticated INSERT/UPDATE/DELETE policies are created.
drop policy if exists "Users read own bridge wallets" on public.bridge_wallets;
create policy "Users read own bridge wallets"
  on public.bridge_wallets for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users read own bridge quotes" on public.bridge_quotes;
create policy "Users read own bridge quotes"
  on public.bridge_quotes for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users read own bridge transactions" on public.bridge_transactions;
create policy "Users read own bridge transactions"
  on public.bridge_transactions for select to authenticated
  using (user_id = (select auth.uid()));

grant select on public.bridge_wallets to authenticated;
grant select on public.bridge_quotes to authenticated;
grant select on public.bridge_transactions to authenticated;

comment on table public.bridge_wallets is
  'Wallets linked to Supabase users only after server-verified chain-specific signature proof.';
comment on table public.bridge_quotes is
  'User-owned NEAR Intents quote previews and committed quote metadata; server writes only.';
comment on table public.bridge_transactions is
  'User-owned bridge lifecycle records; server writes only after provider status validation.';
