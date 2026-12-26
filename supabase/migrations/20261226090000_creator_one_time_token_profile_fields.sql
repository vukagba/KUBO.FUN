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

  if (p_profile ? 'logo_url' and v_current.logo_url is not null)
    or (p_profile ? 'description' and v_current.description is not null)
    or (p_profile ? 'website_url' and v_current.website_url is not null)
    or (p_profile ? 'x_url' and v_current.x_url is not null)
    or (p_profile ? 'telegram_url' and v_current.telegram_url is not null) then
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
