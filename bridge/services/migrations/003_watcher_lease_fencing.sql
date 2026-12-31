-- Step 16 proposal: add monotonically increasing fencing tokens to watcher leases.
-- Review only. This migration has NOT been applied to any database.
ALTER TABLE bridge_watcher_leases
  ADD COLUMN IF NOT EXISTS fencing_token BIGINT NOT NULL DEFAULT 0 CHECK (fencing_token >= 0);
