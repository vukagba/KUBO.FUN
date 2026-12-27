-- Invoke the authenticated Edge Function after enqueueing due auto-trade runs.
-- Apply only after portfolio-auto-trade-worker has been deployed with verify_jwt=false.
-- The worker independently authenticates the Vault secret through
-- public.verify_auto_trade_worker_secret(); no service-role key is sent over HTTP.

create or replace function public.run_portfolio_auto_trade_tick()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, net, vault, pg_temp
as $$
declare
  v_secret text;
  v_request_id bigint;
begin
  perform public.enqueue_due_portfolio_auto_trades();

  select decrypted_secret
    into v_secret
    from vault.decrypted_secrets
   where name = 'kubofun_auto_trade_worker_secret'
   limit 1;

  if v_secret is null or btrim(v_secret) = '' then
    raise exception 'Automatic trade worker secret is not configured in Vault.';
  end if;

  select net.http_post(
    url := 'https://mfxywhpboodextevcpou.supabase.co/functions/v1/portfolio-auto-trade-worker',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-kubofun-auto-trade-secret', v_secret
    ),
    timeout_milliseconds := 140000
  )
  into v_request_id;

  return v_request_id;
end;
$$;

revoke all on function public.run_portfolio_auto_trade_tick() from public, anon, authenticated;
grant execute on function public.run_portfolio_auto_trade_tick() to postgres, service_role;

do $$
declare
  v_job record;
begin
  for v_job in
    select jobid
      from cron.job
     where jobname = 'kubofun-portfolio-auto-trade-tick'
  loop
    perform cron.unschedule(v_job.jobid);
  end loop;
end;
$$;

select cron.schedule(
  'kubofun-portfolio-auto-trade-tick',
  '* * * * *',
  'select public.run_portfolio_auto_trade_tick();'
);
