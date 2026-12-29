-- Atomically create an initial creator profile and consume its wallet challenge.
-- This migration must be reviewed before being applied to any database.

create or replace function public.create_creator_token_profile(
  p_nonce text,
  p_address_normalized text,
  p_token_address text,
  p_transaction_hash text,
  p_profile jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_challenge public.wallet_auth_challenges%rowtype;
  v_result jsonb;
begin
  if pg_catalog.jsonb_typeof(p_profile) is distinct from 'object' then
    raise exception 'Invalid creator profile.';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_object_keys(p_profile) as profile_keys(key)
    where profile_keys.key not in (
      'logo_url',
      'description',
      'website_url',
      'x_url',
      'telegram_url'
    )
  ) then
    raise exception 'Unsupported creator profile field.';
  end if;

  select *
    into v_challenge
    from public.wallet_auth_challenges
   where nonce = p_nonce
     and chain_id = 'SN_MAIN'
     and pg_catalog.lower(address_normalized) =
         pg_catalog.lower(p_address_normalized)
     and consumed_at is null
     and expires_at > pg_catalog.now()
   for update;

  if not found then
    raise exception 'Creator challenge is invalid, expired or already used.';
  end if;

  if pg_catalog.lower(
       v_challenge.typed_data #>> '{message,address}'
     ) is distinct from pg_catalog.lower(p_address_normalized)
     or pg_catalog.lower(
       v_challenge.typed_data #>> '{message,tokenAddress}'
     ) is distinct from pg_catalog.lower(p_token_address)
     or pg_catalog.lower(
       v_challenge.typed_data #>> '{message,transactionHash}'
     ) is distinct from pg_catalog.lower(p_transaction_hash)
     or v_challenge.typed_data #>> '{message,nonce}' is distinct from p_nonce
  then
    raise exception 'Creator challenge does not match the submitted profile.';
  end if;

  insert into public.token_metadata (
    token_address,
    logo_url,
    description,
    website_url,
    x_url,
    telegram_url
  )
  values (
    p_token_address,
    nullif(p_profile ->> 'logo_url', ''),
    nullif(p_profile ->> 'description', ''),
    nullif(p_profile ->> 'website_url', ''),
    nullif(p_profile ->> 'x_url', ''),
    nullif(p_profile ->> 'telegram_url', '')
  );

  update public.wallet_auth_challenges
     set consumed_at = pg_catalog.now()
   where nonce = p_nonce
     and consumed_at is null;

  if not found then
    raise exception 'Could not consume creator challenge.';
  end if;

  select pg_catalog.to_jsonb(metadata)
    into v_result
    from public.token_metadata as metadata
   where metadata.token_address = p_token_address;

  return v_result;
end;
$function$;

revoke all on function public.create_creator_token_profile(
  text, text, text, text, jsonb
) from public, anon, authenticated;

grant execute on function public.create_creator_token_profile(
  text, text, text, text, jsonb
) to service_role;
