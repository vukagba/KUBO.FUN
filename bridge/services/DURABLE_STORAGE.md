# Step 11 — Durable transfer journal and recovery

This step adds a PostgreSQL-backed store adapter and a reviewed SQL schema proposal.

## Components

- `postgres-store.mjs`: PostgreSQL adapter for durable transfer reservations, state transitions, watcher cursors and compare-and-swap checkpoints.
- `migrations/001_bridge_journal.sql`: tables for transfer journal, watcher cursors and worker leases.
- Unique constraints prevent duplicate source event positions and reused source-chain nonces.
- Transfer state transitions use row locks and database transactions.
- Cursor updates use optimistic compare-and-swap; stale workers cannot silently overwrite newer progress.

## Safety

**The SQL file has NOT been applied to any database.** No Supabase project was changed and no database migration was run. The adapter is dependency-injected with a PostgreSQL-compatible pool; this package does not yet install a database driver or hold credentials.

Before production use:
1. Review and explicitly approve the schema, retention and backup policy.
2. Apply it to a dedicated bridge database after approval.
3. Add a lease-acquisition/release implementation using the lease table, with expiry and fencing tokens.
4. Add real PostgreSQL integration tests (including concurrent workers, crash recovery, nonce conflicts and reorg rollback).
5. Configure encrypted backups, point-in-time recovery, monitoring and access controls.
6. Reconcile source-chain reorgs before relayer workers can consume records.

The current tests use a mocked PostgreSQL pool. They test SQL intent and transaction sequencing, not a live database or production concurrency. No signing or destination transaction submission is implemented here.
