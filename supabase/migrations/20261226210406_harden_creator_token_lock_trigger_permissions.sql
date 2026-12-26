-- Keep this trigger function private to trusted backend execution.
-- PostgreSQL trigger invocation does not require callers to have EXECUTE.
REVOKE ALL ON FUNCTION public.lock_populated_creator_token_fields() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_populated_creator_token_fields() TO service_role;

-- All relation references in the function body are schema-qualified.
-- An empty search_path prevents object-shadowing attacks.
ALTER FUNCTION public.lock_populated_creator_token_fields() SET search_path = '';
