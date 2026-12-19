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
  origin_chain text;
  is_solana boolean;
BEGIN
  SELECT
    COALESCE(t.status_detail, '{}'::jsonb),
    t.status_detail->>'originTxHash',
    q.from_chain
  INTO current_detail, existing_hash, origin_chain
  FROM public.bridge_transactions AS t
  LEFT JOIN public.bridge_quotes AS q
    ON q.id = t.quote_id
   AND q.user_id = t.user_id
  WHERE t.id = p_transaction_id
    AND t.user_id = p_user_id
    AND t.provider = 'near-intents'
  FOR UPDATE OF t;

  IF NOT FOUND OR origin_chain IS NULL THEN
    RETURN 'not_found';
  END IF;

  is_solana := lower(origin_chain) = 'sol'
    OR lower(origin_chain) LIKE '%solana%';

  IF is_solana THEN
    IF p_transaction_hash !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' THEN
      RETURN 'invalid_hash';
    END IF;
  ELSE
    IF p_transaction_hash !~* '^0x[0-9a-f]{64}$' THEN
      RETURN 'invalid_hash';
    END IF;
  END IF;

  IF NULLIF(existing_hash, '') IS NOT NULL THEN
    IF (is_solana AND existing_hash <> p_transaction_hash)
      OR (NOT is_solana AND lower(existing_hash) <> lower(p_transaction_hash)) THEN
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
