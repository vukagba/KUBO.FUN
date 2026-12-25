-- Server-encrypted restricted session keys for Portfolio and Treasury Manager.
-- Private keys are encrypted before persistence. Only service_role can access rows.

create table if not exists public.portfolio_session_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chain_id text not null check (chain_id = 'SN_MAIN'),
  owner_address text not null,
  account_address text,
  session_public_key text not null,
  encrypted_private_key jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'revoked', 'disabled')),
  expires_at timestamptz not null,
  setup_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop index if exists public.portfolio_session_keys_account_unique;
create unique index portfolio_session_keys_account_unique
  on public.portfolio_session_keys (chain_id, account_address)
  where account_address is not null and status = 'active';

create index if not exists portfolio_session_keys_user_status_idx
  on public.portfolio_session_keys (user_id, status, created_at desc);

create index if not exists portfolio_session_keys_expiry_idx
  on public.portfolio_session_keys (expires_at)
  where status = 'pending';

alter table public.portfolio_session_keys enable row level security;

revoke all on public.portfolio_session_keys from anon, authenticated;
grant all on public.portfolio_session_keys to service_role;

comment on table public.portfolio_session_keys is
  'Encrypted Starknet trade-only session keys. Service-role access only; never expose encrypted key material to browser clients.';
