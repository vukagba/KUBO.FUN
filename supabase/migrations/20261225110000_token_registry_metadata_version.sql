-- Track each token profile revision independently from the registry API schema version.
alter table public.token_metadata
  add column if not exists metadata_version integer not null default 1;

alter table public.token_metadata
  drop constraint if exists token_metadata_metadata_version_check;

alter table public.token_metadata
  add constraint token_metadata_metadata_version_check
  check (metadata_version >= 1);

create or replace function public.bump_token_metadata_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.metadata_version := old.metadata_version + 1;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.bump_token_metadata_version() from public, anon, authenticated;

drop trigger if exists token_metadata_revision_before_update on public.token_metadata;
create trigger token_metadata_revision_before_update
before update on public.token_metadata
for each row
execute function public.bump_token_metadata_version();
