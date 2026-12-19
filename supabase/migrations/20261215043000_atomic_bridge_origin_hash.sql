CREATE OR REPLACE FUNCTION public.save_bridge_origin_tx_hash(
  p_transaction_id uuid,
  p_user_id uuid,
  p_transaction_hash text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_hash text;
  current_detail jsonb;
BEGIN
  IF p_transaction_hash !~* '^0x[0-9a-f]{64}$' THEN
    RETURN 'invalid_hash';
  END IF;

  SELECT
    COALESCE(status_detail, '{}'::jsonb),
    status_detail->>'originTxHash'
  INTO current_detail, existing_hash
  FROM public.bridge_transactions
  WHERE id = p_transaction_id
    AND user_id = p_user_id
    AND provider = 'near-intents'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF NULLIF(existing_hash, '') IS NOT NULL THEN
    IF lower(existing_hash) <> lower(p_transaction_hash) THEN
      RETURN 'conflict';
    END IF;
    RETURN 'saved';
  END IF;

  IF jsonb_typeof(current_detail) <> 'object' THEN
    current_detail := '{}'::jsonb;
  END IF;

  UPDATE public.bridge_transactions
  SET status_detail = current_detail || jsonb_build_object(
    'originTxHash', p_transaction_hash,
    'originTxSubmittedAt', now()::text,
    'originTxVerification', 'wallet_submitted_unverified'
  )
  WHERE id = p_transaction_id
    AND user_id = p_user_id
    AND provider = 'near-intents';

  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.save_bridge_origin_tx_hash(uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_bridge_origin_tx_hash(uuid, uuid, text)
TO service_role;
