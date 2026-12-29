-- Idempotent, authenticated server-side submission records for restricted child trades.
create table if not exists public.portfolio_trade_executions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  chain_id text not null check (chain_id = 'SN_MAIN'),
  account_address text not null,
  input_token text not null,
  output_token text not null,
  gross_input text not null,
  min_output text not null,
  deadline bigint not null,
  transaction_hash text,
  status text not null default 'processing'
    check (status in ('processing', 'submitted', 'confirmed', 'reverted', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_id)
);

alter table public.portfolio_trade_executions enable row level security;
revoke all on public.portfolio_trade_executions from anon, authenticated;
grant all on public.portfolio_trade_executions to service_role;

create index if not exists portfolio_trade_executions_account_created_idx
  on public.portfolio_trade_executions (account_address, created_at desc);
