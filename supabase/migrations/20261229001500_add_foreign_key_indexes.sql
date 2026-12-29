-- Add indexes for foreign-key columns flagged by the Supabase performance advisor.
-- These tables are small today, but the indexes prevent parent-row updates/deletes
-- and user-scoped lookups from degrading as KuboFun usage grows.
create index if not exists portfolio_auto_trade_rules_session_key_id_idx
  on public.portfolio_auto_trade_rules (session_key_id);

create index if not exists portfolio_auto_trade_rules_user_id_idx
  on public.portfolio_auto_trade_rules (user_id);

create index if not exists token_profile_audit_actor_user_id_idx
  on public.token_profile_audit (actor_user_id);

create index if not exists wallet_auth_challenges_user_id_idx
  on public.wallet_auth_challenges (user_id);
