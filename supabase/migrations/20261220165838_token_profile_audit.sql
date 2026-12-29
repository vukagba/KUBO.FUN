-- Audit trail for platform-owner token profile changes.
create table if not exists public.token_profile_audit (
  id uuid primary key default gen_random_uuid(),
  token_address text not null,
  operation text not null check (operation in ('owner_update')),
  actor_user_id uuid not null references auth.users(id),
  owner_wallet text not null,
  before_data jsonb not null,
  after_data jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists token_profile_audit_token_created_idx
  on public.token_profile_audit (token_address, created_at desc);

alter table public.token_profile_audit enable row level security;

revoke all on public.token_profile_audit from anon, authenticated;
grant all on public.token_profile_audit to service_role;

comment on table public.token_profile_audit is
  'Audit history of platform-owner token profile edits.';

-- Atomically create or update a token profile and record the owner edit.
-- This also supports launches whose original metadata submission failed.
create or replace function public.owner_update_token_profile(
  p_token_address text,
  p_owner_wallet text,
  p_actor_user_id uuid,
  p_profile jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_token_address text;
begin
  v_token_address := lower(nullif(trim(p_token_address), ''));

  if v_token_address is null then
    raise exception 'A token address is required';
  end if;

  if nullif(trim(p_owner_wallet), '') is null then
    raise exception 'An owner wallet is required';
  end if;

  if p_actor_user_id is null then
    raise exception 'An authenticated actor is required';
  end if;

  if p_profile is null
     or jsonb_typeof(p_profile) <> 'object'
     or p_profile = '{}'::jsonb then
    raise exception 'A non-empty profile object is required';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(p_profile) as supplied(key)
    where supplied.key not in (
      'logo_url', 'description', 'website_url', 'x_url', 'telegram_url'
    )
  ) then
    raise exception 'The profile contains unsupported fields';
  end if;

  select jsonb_build_object(
    'logo_url', logo_url,
    'description', description,
    'website_url', website_url,
    'x_url', x_url,
    'telegram_url', telegram_url
  )
  into v_before
  from public.token_metadata
  where lower(token_address) = v_token_address
  for update;

  if not found then
    v_before := jsonb_build_object(
      'logo_url', null,
      'description', null,
      'website_url', null,
      'x_url', null,
      'telegram_url', null
    );
  end if;

  insert into public.token_metadata (
    token_address, logo_url, description, website_url, x_url, telegram_url
  )
  values (
    v_token_address,
    case when p_profile ? 'logo_url' then nullif(p_profile->>'logo_url', '') else null end,
    case when p_profile ? 'description' then nullif(p_profile->>'description', '') else null end,
    case when p_profile ? 'website_url' then nullif(p_profile->>'website_url', '') else null end,
    case when p_profile ? 'x_url' then nullif(p_profile->>'x_url', '') else null end,
    case when p_profile ? 'telegram_url' then nullif(p_profile->>'telegram_url', '') else null end
  )
  on conflict (token_address) do update
  set
    logo_url = case when p_profile ? 'logo_url'
      then nullif(p_profile->>'logo_url', '') else public.token_metadata.logo_url end,
    description = case when p_profile ? 'description'
      then nullif(p_profile->>'description', '') else public.token_metadata.description end,
    website_url = case when p_profile ? 'website_url'
      then nullif(p_profile->>'website_url', '') else public.token_metadata.website_url end,
    x_url = case when p_profile ? 'x_url'
      then nullif(p_profile->>'x_url', '') else public.token_metadata.x_url end,
    telegram_url = case when p_profile ? 'telegram_url'
      then nullif(p_profile->>'telegram_url', '') else public.token_metadata.telegram_url end,
    updated_at = now();

  select jsonb_build_object(
    'logo_url', logo_url,
    'description', description,
    'website_url', website_url,
    'x_url', x_url,
    'telegram_url', telegram_url
  )
  into v_after
  from public.token_metadata
  where lower(token_address) = v_token_address;

  insert into public.token_profile_audit (
    token_address, operation, actor_user_id, owner_wallet,
    before_data, after_data
  )
  values (
    v_token_address, 'owner_update', p_actor_user_id,
    lower(trim(p_owner_wallet)), v_before, v_after
  );

  return v_after;
end;
$$;

revoke all on function public.owner_update_token_profile(text, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.owner_update_token_profile(text, text, uuid, jsonb)
  to service_role;
