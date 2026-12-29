-- Add a monotonically increasing version to creator/platform-managed token profiles.
-- Existing profiles start at version 1; each profile edit increments the version.
alter table public.token_metadata
  add column if not exists metadata_version integer not null default 1;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'token_metadata_metadata_version_check'
      and conrelid = 'public.token_metadata'::regclass
  ) then
    alter table public.token_metadata
      add constraint token_metadata_metadata_version_check
      check (metadata_version >= 1);
  end if;
end
$$;

create or replace function public.bump_token_metadata_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if row(
    new.logo_url,
    new.description,
    new.website_url,
    new.x_url,
    new.telegram_url
  ) is distinct from row(
    old.logo_url,
    old.description,
    old.website_url,
    old.x_url,
    old.telegram_url
  ) then
    new.metadata_version := old.metadata_version + 1;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.bump_token_metadata_version() from public, anon, authenticated;

drop trigger if exists token_metadata_version_on_profile_update on public.token_metadata;
create trigger token_metadata_version_on_profile_update
before update on public.token_metadata
for each row execute function public.bump_token_metadata_version();
