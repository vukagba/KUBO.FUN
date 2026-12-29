revoke all on function public.claim_kubo_fee_collection(bigint, integer) from public, anon, authenticated;
grant execute on function public.claim_kubo_fee_collection(bigint, integer) to service_role;
