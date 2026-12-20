-- Add optional creator-supplied profile details for launched tokens.
-- Existing token metadata and launch records are preserved.
alter table if exists public.token_metadata
  add column if not exists description text,
  add column if not exists website_url text,
  add column if not exists x_url text,
  add column if not exists telegram_url text;
