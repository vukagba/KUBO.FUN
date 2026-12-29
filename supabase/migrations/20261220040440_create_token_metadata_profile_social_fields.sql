-- Create token metadata storage on a fresh KuboFun database, then add profile fields.
create table if not exists public.token_metadata (
  token_address text primary key,
  logo_url text,
  banner_url text,
  gallery_urls jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.token_metadata
  add column if not exists description text,
  add column if not exists website_url text,
  add column if not exists x_url text,
  add column if not exists telegram_url text;

alter table public.token_metadata enable row level security;

grant all on table public.token_metadata to service_role;
