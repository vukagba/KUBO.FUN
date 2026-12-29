create table if not exists public.kubo_fee_collection_runs (
  position_id bigint primary key,
  status text not null default 'idle'
    check (status in ('idle', 'collecting', 'confirmed', 'failed')),
  lease_until timestamptz not null default now(),
  last_tx_hash text,
  last_error text,
  attempts integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.kubo_fee_collection_history (
  id bigint generated always as identity primary key,
  position_id bigint not null,
  token_address text not null,
  token_symbol text,
  token_fees numeric(78, 0) not null default 0,
  quote_fees numeric(78, 0) not null default 0,
  tx_hash text unique,
  status text not null
    check (status in ('prepared', 'submitted', 'confirmed', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists kubo_fee_collection_history_position_idx
  on public.kubo_fee_collection_history(position_id, created_at desc);

alter table public.kubo_fee_collection_runs enable row level security;
alter table public.kubo_fee_collection_history enable row level security;

revoke all on public.kubo_fee_collection_runs from anon, authenticated;
revoke all on public.kubo_fee_collection_history from anon, authenticated;

grant all on public.kubo_fee_collection_runs to service_role;
grant all on public.kubo_fee_collection_history to service_role;
grant usage, select on sequence public.kubo_fee_collection_history_id_seq to service_role;

create or replace function public.claim_kubo_fee_collection(
  p_position_id bigint,
  p_lease_seconds integer default 600
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed_position bigint;
begin
  if exists (
    select 1
    from public.kubo_fee_collection_history h
    where h.position_id = p_position_id
      and h.status in ('prepared', 'submitted')
  ) then
    return false;
  end if;

  insert into public.kubo_fee_collection_runs (
    position_id, status, lease_until, attempts, updated_at
  )
  values (
    p_position_id,
    'collecting',
    now() + make_interval(secs => greatest(p_lease_seconds, 60)),
    1,
    now()
  )
  on conflict (position_id) do update
  set
    status = 'collecting',
    lease_until = now() + make_interval(secs => greatest(p_lease_seconds, 60)),
    attempts = public.kubo_fee_collection_runs.attempts + 1,
    last_error = null,
    updated_at = now()
  where public.kubo_fee_collection_runs.lease_until < now()
     or public.kubo_fee_collection_runs.status = 'failed'
  returning position_id into claimed_position;

  return claimed_position is not null;
end;
$$;

revoke all on function public.claim_kubo_fee_collection(bigint, integer) from public;
grant execute on function public.claim_kubo_fee_collection(bigint, integer) to service_role;
