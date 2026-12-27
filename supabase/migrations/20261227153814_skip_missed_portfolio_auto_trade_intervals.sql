-- Skip missed automatic-trade intervals instead of building a backlog.
-- At most one run is queued per rule per scheduler tick; delayed intervals are
-- advanced to the next future slot and are never replayed in a burst.

create or replace function public.enqueue_due_portfolio_auto_trades()
returns integer
language plpgsql
set search_path to ''
as $function$
declare
  r record;
  v_count integer := 0;
  v_due timestamptz;
  v_next_due timestamptz;
  v_steps bigint;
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
    v_due := r.next_run_at;

    -- Advance to the first scheduled slot strictly after now(). This skips
    -- missed slots while preserving the configured interval cadence.
    v_steps := greatest(
      1::bigint,
      floor(extract(epoch from (now() - v_due)) / r.interval_seconds)::bigint + 1
    );
    v_next_due := v_due + make_interval(
      secs => (v_steps * r.interval_seconds)::double precision
    );

    -- Never stack another sale behind a run that is already queued,
    -- processing, submitted, or awaiting uncertain-transaction recovery.
    if exists (
      select 1
      from public.portfolio_auto_trade_runs run
      where run.rule_id = r.id
        and run.status in ('queued','processing','submitted','uncertain')
    ) then
      update public.portfolio_auto_trade_rules
      set next_run_at = v_next_due, updated_at = now()
      where id = r.id;
      continue;
    end if;

    v_amount := least(
      r.amount_per_execution_raw,
      r.max_total_raw - r.successful_total_raw
    );

    if v_amount <= 0 then
      update public.portfolio_auto_trade_rules
      set status = 'completed', next_run_at = null, updated_at = now()
      where id = r.id;
      continue;
    end if;

    insert into public.portfolio_auto_trade_runs(
      rule_id, scheduled_for, requested_amount_raw
    )
    values (r.id, v_due, v_amount)
    on conflict (rule_id, scheduled_for) do nothing;

    update public.portfolio_auto_trade_rules
    set next_run_at = v_next_due, updated_at = now()
    where id = r.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;
