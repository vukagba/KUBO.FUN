-- Step 11: durable bridge journal and watcher cursors.
-- REVIEW ONLY: this migration is committed as a proposal and is NOT applied to any database.
CREATE TABLE IF NOT EXISTS bridge_transfer_journal (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  source_chain_id BIGINT NOT NULL,
  source_tx_hash TEXT NOT NULL,
  source_event_index INTEGER NOT NULL CHECK (source_event_index >= 0),
  source_block_number BIGINT NOT NULL CHECK (source_block_number >= 0),
  source_block_hash TEXT NOT NULL,
  transfer_nonce NUMERIC(78,0) NOT NULL CHECK (transfer_nonce > 0),
  state TEXT NOT NULL CHECK (state IN ('verified','queued','submitted','confirmed','retryable-failure')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  envelope JSONB NOT NULL,
  finality_evidence JSONB NOT NULL,
  destination_tx_hash TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_chain_id, source_tx_hash, source_event_index),
  UNIQUE (source_chain_id, transfer_nonce)
);

CREATE INDEX IF NOT EXISTS bridge_transfer_state_created_idx
  ON bridge_transfer_journal (state, created_at);

CREATE TABLE IF NOT EXISTS bridge_watcher_cursors (
  source_chain_id BIGINT NOT NULL,
  source_bridge TEXT NOT NULL,
  next_block BIGINT NOT NULL CHECK (next_block >= 0),
  opaque_cursor TEXT,
  revision BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source_chain_id, source_bridge)
);

CREATE TABLE IF NOT EXISTS bridge_watcher_leases (
  source_chain_id BIGINT NOT NULL,
  source_bridge TEXT NOT NULL,
  holder_id TEXT NOT NULL,
  lease_expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source_chain_id, source_bridge)
);
