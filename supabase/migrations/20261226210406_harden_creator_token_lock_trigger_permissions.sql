REVOKE ALL ON FUNCTION public.lock_populated_creator_token_fields() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_populated_creator_token_fields() TO service_role;
ALTER FUNCTION public.lock_populated_creator_token_fields() SET search_path = '';
