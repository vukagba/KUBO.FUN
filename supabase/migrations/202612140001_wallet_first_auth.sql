-- Wallet-first Starknet authentication for StarkSwap.
-- Apply this migration in Supabase before enabling wallet sign-in.
-- All writes are server-only through the Supabase service-role key.

create table if not exists public.wallet_auth_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chain_id text not null,
  address text not null,
  address_normalized text not null,
  created_at timestamptz not null default now(),
  unique (chain_id, address_normalized),
  unique (user_id, chain_id, address_normalized)
);

create index if not exists wallet_auth_identities_user_idx
  on public.wallet_auth_identities (user_id, created_at desc);

create table if not exists public.wallet_auth_challenges (
  nonce text primary key,
  chain_id text not null,
  address text not null,
  address_normalized text not null,
  domain text not null,
  user_id uuid references auth.users(id) on delete cascade,
  typed_data jsonb not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists wallet_auth_challenges_expiry_idx
  on public.wallet_auth_challenges (expires_at);

alter table public.wallet_auth_identities enable row level security;
alter table public.wallet_auth_challenges enable row level security;

revoke all on public.wallet_auth_identities from anon, authenticated;
revoke all on public.wallet_auth_challenges from anon, authenticated;
grant all on public.wallet_auth_identities to service_role;
grant all on public.wallet_auth_challenges to service_role;

comment on table public.wallet_auth_identities is
  'Verified Starknet wallet identities mapped to Supabase Auth users.';
comment on table public.wallet_auth_challenges is
  'Short-lived, one-use SNIP-12 sign-in challenges. Service-role access only.';
