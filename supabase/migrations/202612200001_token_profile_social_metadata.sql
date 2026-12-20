-- Add optional token profile details for KuboFun launches.
-- Existing token metadata and token records are left unchanged.
alter table public.token_metadata
  add column if not exists description text,
  add column if not exists website_url text,
  add column if not exists x_url text,
  add column if not exists telegram_url text;
