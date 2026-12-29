
create table if not exists public.portfolio_auto_trade_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_key_id uuid not null references public.portfolio_session_keys(id) on delete restrict,
  chain_id text not null default 'SN_MAIN' check (chain_id = 'SN_MAIN'),
  account_address text not null,
  token_address text not null,
  side text not null default 'SELL' check (side = 'SELL'),
  amount_per_execution_raw numeric(78,0) not null check (amount_per_execution_raw > 0),
  max_total_raw numeric(78,0) not null check (max_total_raw > 0),
  successful_total_raw numeric(78,0) not null default 0 check (successful_total_raw >= 0),
  interval_seconds integer not null default 60 check (interval_seconds >= 60),
  min_strk_reserve_raw numeric(78,0) not null default 0 check (min_strk_reserve_raw >= 0),
  status text not null default 'paused' check (status in ('paused','active','completed','cancelled','needs_attention')),
  next_run_at timestamptz,
  last_status text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (successful_total_raw <= max_total_raw),
  check (amount_per_execution_raw <= max_total_raw)
);

create table if not exists public.portfolio_auto_trade_runs (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.portfolio_auto_trade_rules(id) on delete restrict,
  scheduled_for timestamptz not null,
  status text not null default 'queued' check (status in ('queued','processing','waiting','submitted','successful','failed','uncertain','skipped')),
  requested_amount_raw numeric(78,0) not null check (requested_amount_raw > 0),
  actual_sold_raw numeric(78,0) not null default 0 check (actual_sold_raw >= 0),
  transaction_hash text,
  error_code text,
  error_message text,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  request_id uuid,
  unique (rule_id, scheduled_for)
);

create unique index if not exists portfolio_auto_trade_runs_request_id_uidx
  on public.portfolio_auto_trade_runs(request_id) where request_id is not null;
create index if not exists portfolio_auto_trade_rules_due_idx
  on public.portfolio_auto_trade_rules(status, next_run_at) where status = 'active';
create index if not exists portfolio_auto_trade_runs_rule_status_idx
  on public.portfolio_auto_trade_runs(rule_id, status, created_at desc);

alter table public.portfolio_auto_trade_rules enable row level security;
alter table public.portfolio_auto_trade_runs enable row level security;
revoke all on public.portfolio_auto_trade_rules, public.portfolio_auto_trade_runs from anon, authenticated;
grant all on public.portfolio_auto_trade_rules, public.portfolio_auto_trade_runs to service_role;

create or replace function public.enqueue_due_portfolio_auto_trades()
returns integer
language plpgsql
set search_path = ''
as $function$
declare
  r record;
  v_count integer := 0;
  v_due timestamptz;
  v_amount numeric(78,0);
begin
  for r in
    select id, amount_per_execution_raw, max_total_raw, successful_total_raw,
           interval_seconds, next_run_at
    from public.portfolio_auto_trade_rules
    where status = 'active' and next_run_at is not null and next_run_at <= now()
    order by next_run_at
    for update skip locked
    limit 100
  loop
    if exists (
      select 1 from public.portfolio_auto_trade_runs run
      where run.rule_id = r.id
        and run.status in ('queued','processing','submitted','uncertain')
    ) then
      continue;
    end if;

    v_due := r.next_run_at;
    v_amount := least(r.amount_per_execution_raw, r.max_total_raw - r.successful_total_raw);
    if v_amount <= 0 then
      update public.portfolio_auto_trade_rules
      set status='completed', next_run_at=null, updated_at=now()
      where id=r.id;
      continue;
    end if;

    insert into public.portfolio_auto_trade_runs(rule_id, scheduled_for, requested_amount_raw)
    values (r.id, v_due, v_amount)
    on conflict (rule_id, scheduled_for) do nothing;

    update public.portfolio_auto_trade_rules
    set next_run_at = v_due + make_interval(secs => r.interval_seconds), updated_at=now()
    where id=r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

create or replace function public.claim_portfolio_auto_trade_runs(p_limit integer default 10)
returns setof public.portfolio_auto_trade_runs
language plpgsql
set search_path = ''
as $function$
begin
  if p_limit < 1 or p_limit > 25 then
    raise exception 'Claim limit must be between 1 and 25';
  end if;

  update public.portfolio_auto_trade_runs
  set status = case when request_id is null then 'failed' else 'uncertain' end,
      error_code = 'WORKER_INTERRUPTED',
      error_message = 'The previous worker stopped before recording a final result.',
      updated_at = now()
  where status = 'processing'
    and updated_at < now() - interval '5 minutes';

  return query
  with picked as (
    select id
    from public.portfolio_auto_trade_runs
    where status = 'queued'
    order by created_at
    for update skip locked
    limit p_limit
  )
  update public.portfolio_auto_trade_runs r
  set status = 'processing',
      attempt_count = attempt_count + 1,
      updated_at = now()
  from picked
  where r.id = picked.id
  returning r.*;
end;
$function$;

create or replace function public.finalize_portfolio_auto_trade_run(
  p_run_id uuid,
  p_status text,
  p_actual_sold_raw numeric default 0,
  p_transaction_hash text default null,
  p_error_code text default null,
  p_error_message text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_run public.portfolio_auto_trade_runs%rowtype;
  v_rule public.portfolio_auto_trade_rules%rowtype;
  v_sold numeric(78,0);
begin
  if p_status not in ('successful','failed','uncertain','waiting','submitted') then
    raise exception 'Invalid execution status';
  end if;

  select * into v_run
  from public.portfolio_auto_trade_runs
  where id = p_run_id
  for update;

  if not found then
    raise exception 'Execution not found';
  end if;

  select * into v_rule
  from public.portfolio_auto_trade_rules
  where id = v_run.rule_id
  for update;

  if not found then
    raise exception 'Automation rule not found';
  end if;

  if v_run.status = 'successful' then
    return jsonb_build_object('status','already_finalized','successful_total_raw',v_rule.successful_total_raw,'rule_status',v_rule.status);
  end if;

  if p_status = 'successful' then
    if p_actual_sold_raw is null or p_actual_sold_raw <= 0 or p_actual_sold_raw > v_run.requested_amount_raw then
      raise exception 'Actual sold amount must be positive and cannot exceed requested amount';
    end if;

    v_sold := least(p_actual_sold_raw, v_rule.max_total_raw - v_rule.successful_total_raw);
    if v_sold <= 0 then
      update public.portfolio_auto_trade_rules
      set status = 'completed', next_run_at = null, updated_at = now()
      where id = v_rule.id;
      update public.portfolio_auto_trade_runs
      set status = 'skipped', error_code = 'LIMIT_REACHED', error_message = 'The successful sell limit has already been reached.', updated_at = now()
      where id = p_run_id;
      return jsonb_build_object('status','limit_reached','successful_total_raw',v_rule.successful_total_raw,'rule_status','completed');
    end if;

    update public.portfolio_auto_trade_rules
    set successful_total_raw = successful_total_raw + v_sold,
        status = case when successful_total_raw + v_sold >= max_total_raw then 'completed' else status end,
        next_run_at = case when successful_total_raw + v_sold >= max_total_raw then null else next_run_at end,
        last_status = 'successful',
        last_error = null,
        updated_at = now()
    where id = v_rule.id
    returning * into v_rule;

    update public.portfolio_auto_trade_runs
    set status = 'successful',
        actual_sold_raw = v_sold,
        transaction_hash = coalesce(p_transaction_hash, transaction_hash),
        error_code = null,
        error_message = null,
        updated_at = now()
    where id = p_run_id;
  else
    update public.portfolio_auto_trade_runs
    set status = p_status,
        transaction_hash = coalesce(p_transaction_hash, transaction_hash),
        error_code = p_error_code,
        error_message = left(p_error_message, 1000),
        attempt_count = attempt_count + case when p_status = 'failed' then 1 else 0 end,
        updated_at = now()
    where id = p_run_id;

    update public.portfolio_auto_trade_rules
    set last_status = p_status,
        last_error = left(p_error_message, 1000),
        updated_at = now()
    where id = v_rule.id;
  end if;

  return jsonb_build_object(
    'status', p_status,
    'successful_total_raw', v_rule.successful_total_raw,
    'max_total_raw', v_rule.max_total_raw,
    'rule_status', v_rule.status
  );
end;
$function$;

create or replace function public.verify_auto_trade_worker_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from vault.decrypted_secrets
    where name = 'kubofun_auto_trade_worker_secret'
      and decrypted_secret = p_secret
  );
$function$;

revoke all on function public.enqueue_due_portfolio_auto_trades() from public, anon, authenticated;
revoke all on function public.claim_portfolio_auto_trade_runs(integer) from public, anon, authenticated;
revoke all on function public.finalize_portfolio_auto_trade_run(uuid,text,numeric,text,text,text) from public, anon, authenticated;
revoke all on function public.verify_auto_trade_worker_secret(text) from public, anon, authenticated;
grant execute on function public.enqueue_due_portfolio_auto_trades() to service_role;
grant execute on function public.claim_portfolio_auto_trade_runs(integer) to service_role;
grant execute on function public.finalize_portfolio_auto_trade_run(uuid,text,numeric,text,text,text) to service_role;
grant execute on function public.verify_auto_trade_worker_secret(text) to service_role;

do $schedule$
begin
  if not exists (select 1 from cron.job where jobname = 'kubofun-portfolio-auto-trade-tick') then
    perform cron.schedule('kubofun-portfolio-auto-trade-tick', '* * * * *', 'select public.enqueue_due_portfolio_auto_trades();');
  end if;
end;
$schedule$;
