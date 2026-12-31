-- Proposal only. Review and explicit approval are required before applying.
CREATE TABLE IF NOT EXISTS bridge_operator_requests (
  request_id TEXT NOT NULL,
  validator_id TEXT NOT NULL,
  digest CHAR(64) NOT NULL,
  validator_epoch BIGINT NOT NULL CHECK (validator_epoch > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('claimed', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (request_id, validator_id),
  CHECK ((state = 'claimed' AND completed_at IS NULL) OR
         (state = 'completed' AND completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS bridge_operator_requests_expiry_idx
  ON bridge_operator_requests (expires_at);
