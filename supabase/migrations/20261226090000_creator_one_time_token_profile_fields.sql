-- Track creator's one-time field fills independently of current values.
-- Admin edits may replace or clear values without reopening creator editing.
create table if not exists public.token_metadata_creator_field_locks (
  token_address text not null,
  field_key text not null check (field_key in ('logo_url', 'description', 'website_url', 'x_url', 'telegram_url')),
  locked_at timestamptz not null default now(),
  primary key (token_address, field_key)
);

alter table public.token_metadata_creator_field_locks enable row level security;
revoke all on public.token_metadata_creator_field_locks from anon, authenticated;
grant all on public.token_metadata_creator_field_locks to service_role;

-- Backfill existing populated fields so creators cannot overwrite previously saved data.
insert into public.token_metadata_creator_field_locks (token_address, field_key)
select token_address, field_key
from public.token_metadata tm
cross join lateral (values
  ('logo_url', tm.logo_url),
  ('description', tm.description),
  ('website_url', tm.website_url),
  ('x_url', tm.x_url),
  ('telegram_url', tm.telegram_url)
) as fields(field_key, field_value)
where fields.field_value is not null
on conflict (token_address, field_key) do nothing;

create or replace function public.lock_populated_creator_token_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.token_metadata_creator_field_locks (token_address, field_key)
  select new.token_address, field_key
  from (values
    ('logo_url', new.logo_url),
    ('description', new.description),
    ('website_url', new.website_url),
    ('x_url', new.x_url),
    ('telegram_url', new.telegram_url)
  ) as fields(field_key, field_value)
  where fields.field_value is not null
  on conflict (token_address, field_key) do nothing;
  return new;
end;
$$;

drop trigger if exists token_metadata_lock_creator_fields on public.token_metadata;
create trigger token_metadata_lock_creator_fields
after insert or update of logo_url, description, website_url, x_url, telegram_url
on public.token_metadata
for each row execute function public.lock_populated_creator_token_fields();

-- Allow a verified factory creator to fill only previously empty token profile fields.
-- The API verifies the launch event and creator wallet signature before calling this service-role-only RPC.
create or replace function public.creator_fill_missing_token_profile(
  p_token_address text,
  p_profile jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current public.token_metadata%rowtype;
  v_allowed text[] := array['logo_url', 'description', 'website_url', 'x_url', 'telegram_url'];
  v_key text;
begin
  if p_profile is null or jsonb_typeof(p_profile) <> 'object' or p_profile = '{}'::jsonb then
    raise exception 'Choose at least one missing profile field';
  end if;

  for v_key in select jsonb_object_keys(p_profile)
  loop
    if not (v_key = any(v_allowed)) then
      raise exception 'Unsupported creator profile field: %', v_key;
    end if;
  end loop;

  select * into v_current
  from public.token_metadata
  where lower(token_address) = lower(p_token_address)
  for update;

  if not found then
    raise exception 'Token profile does not exist';
  end if;

  if exists (
    select 1
    from public.token_metadata_creator_field_locks l
    where lower(l.token_address) = lower(p_token_address)
      and l.field_key = any(array(select jsonb_object_keys(p_profile)))
  ) then
    raise exception 'A saved profile field is locked. Only the platform admin can change it.';
  end if;

  update public.token_metadata
  set
    logo_url = case when p_profile ? 'logo_url' then nullif(p_profile->>'logo_url', '') else logo_url end,
    description = case when p_profile ? 'description' then nullif(p_profile->>'description', '') else description end,
    website_url = case when p_profile ? 'website_url' then nullif(p_profile->>'website_url', '') else website_url end,
    x_url = case when p_profile ? 'x_url' then nullif(p_profile->>'x_url', '') else x_url end,
    telegram_url = case when p_profile ? 'telegram_url' then nullif(p_profile->>'telegram_url', '') else telegram_url end
  where lower(token_address) = lower(p_token_address);
end;
$$;

revoke all on function public.creator_fill_missing_token_profile(text, jsonb) from public, anon, authenticated;
grant execute on function public.creator_fill_missing_token_profile(text, jsonb) to service_role;
