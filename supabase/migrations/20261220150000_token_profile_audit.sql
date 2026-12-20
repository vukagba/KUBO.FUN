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
  'Immutable audit history of platform-owner token profile edits.';

-- Atomically update an existing token profile and record the owner edit.
create or replace function public.owner_update_token_profile(
  p_token_address text,
  p_owner_wallet text,
  p_actor_user_id uuid,
  p_profile jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before jsonb;
  v_after jsonb;
begin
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
  where lower(token_address) = lower(p_token_address)
  for update;

  if not found then
    raise exception 'Token profile does not exist';
  end if;

  update public.token_metadata
  set
    logo_url = case when p_profile ? 'logo_url'
      then nullif(p_profile->>'logo_url', '') else logo_url end,
    description = case when p_profile ? 'description'
      then nullif(p_profile->>'description', '') else description end,
    website_url = case when p_profile ? 'website_url'
      then nullif(p_profile->>'website_url', '') else website_url end,
    x_url = case when p_profile ? 'x_url'
      then nullif(p_profile->>'x_url', '') else x_url end,
    telegram_url = case when p_profile ? 'telegram_url'
      then nullif(p_profile->>'telegram_url', '') else telegram_url end
  where lower(token_address) = lower(p_token_address);

  select jsonb_build_object(
    'logo_url', logo_url,
    'description', description,
    'website_url', website_url,
    'x_url', x_url,
    'telegram_url', telegram_url
  )
  into v_after
  from public.token_metadata
  where lower(token_address) = lower(p_token_address);

  insert into public.token_profile_audit (
    token_address, operation, actor_user_id, owner_wallet,
    before_data, after_data
  )
  values (
    lower(p_token_address), 'owner_update', p_actor_user_id,
    lower(p_owner_wallet), v_before, v_after
  );

  return v_after;
end;
$$;

revoke all on function public.owner_update_token_profile(text, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.owner_update_token_profile(text, text, uuid, jsonb)
  to service_role;
