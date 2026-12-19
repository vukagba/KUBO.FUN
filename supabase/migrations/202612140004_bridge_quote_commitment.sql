-- Safe, single-attempt NEAR Intents quote commitment.
-- A committed quote creates a real deposit instruction but does not move funds.
-- Provider calls are not assumed to support idempotency keys. A timeout after
-- sending the request is therefore marked commit_unknown and must be reconciled,
-- never blindly retried.

alter table public.bridge_quotes
  drop constraint if exists bridge_quotes_status_check;

alter table public.bridge_quotes
  add constraint bridge_quotes_status_check
  check (status in (
    'preview', 'committing', 'commit_unknown', 'committed',
    'expired', 'cancelled', 'completed', 'failed', 'refunded'
  ));

alter table public.bridge_quotes
  add column if not exists commit_started_at timestamptz,
  add column if not exists committed_at timestamptz;

-- A preview can produce at most one local transaction record.
create unique index if not exists bridge_transactions_quote_id_unique
  on public.bridge_transactions (quote_id)
  where quote_id is not null;

create index if not exists bridge_quotes_commit_recovery_idx
  on public.bridge_quotes (status, commit_started_at)
  where status in ('committing', 'commit_unknown');

comment on column public.bridge_quotes.commit_started_at is
  'Server-side single-attempt claim timestamp for provider quote commitment.';
comment on column public.bridge_quotes.committed_at is
  'Timestamp when a verified provider deposit instruction was durably saved.';
