-- Token profile reads and writes go through server-side routes using the service role.
-- Do not grant direct table access to browser-facing roles.
revoke all on table public.token_metadata from anon, authenticated;
grant all on table public.token_metadata to service_role;
