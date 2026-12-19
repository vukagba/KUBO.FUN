-- Short-lived, single-use challenges for chain-specific bridge wallet ownership proof.
-- All writes and reads are performed by trusted server routes using service_role.

create table if not exists public.bridge_wallet_challenges (
  nonce text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  chain_id text not null,
  network_id text not null,
  address text not null,
  address_normalized text not null,
  origin text not null,
  message text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists bridge_wallet_challenges_expiry_idx
  on public.bridge_wallet_challenges (expires_at);
create index if not exists bridge_wallet_challenges_owner_idx
  on public.bridge_wallet_challenges (user_id, created_at desc);

alter table public.bridge_wallet_challenges enable row level security;
revoke all on public.bridge_wallet_challenges from anon, authenticated;
grant all on public.bridge_wallet_challenges to service_role;

comment on table public.bridge_wallet_challenges is
  'Five-minute, single-use, origin-, user-, chain- and address-bound bridge wallet signature challenges; service-role access only.';
