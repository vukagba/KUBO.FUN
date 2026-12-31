import { transferFingerprint } from './validator-core.mjs';

function json(value) { return JSON.stringify(value); }
function requiredPool(pool) {
  if (typeof pool?.query !== 'function' || typeof pool?.connect !== 'function') {
    throw new Error('PostgreSQL pool with query() and connect() is required');
  }
}
function cursorFrom(row) {
  return row ? {
    nextBlock: Number(row.next_block),
    opaque: row.opaque_cursor ?? null,
    revision: Number(row.revision),
  } : null;
}

export class PostgresBridgeStore {
  constructor(pool) { requiredPool(pool); this.pool = pool; }

  async initializeCursor({ chainId, bridge, deploymentBlock }) {
    if (!Number.isSafeInteger(chainId) || !Number.isSafeInteger(deploymentBlock) || deploymentBlock < 0 || !bridge) {
      throw new Error('valid chain, bridge and trusted deployment block are required');
    }
    const { rows } = await this.pool.query(
      `INSERT INTO bridge_watcher_cursors (source_chain_id, source_bridge, next_block)
       VALUES ($1,$2,$3)
       ON CONFLICT (source_chain_id, source_bridge) DO NOTHING
       RETURNING source_chain_id`,
      [chainId, bridge, deploymentBlock],
    );
    return { initialized: rows.length === 1 };
  }

  async load(chainId, bridge) {
    const { rows } = await this.pool.query(
      'SELECT next_block, opaque_cursor, revision FROM bridge_watcher_cursors WHERE source_chain_id=$1 AND source_bridge=$2',
      [chainId, bridge],
    );
    return cursorFrom(rows[0]);
  }

  async checkpoint({ chainId, bridge, expectedCursor, nextBlock, opaque, lease }) {
    if (!Number.isSafeInteger(nextBlock) || nextBlock < 0) throw new Error('invalid next block');
    if (!lease || typeof lease.workerId !== 'string' || !lease.workerId || typeof lease.fencingToken !== 'string' || !lease.fencingToken) throw new Error('active worker lease and fencing token are required');
    const { rows } = await this.pool.query(
      `UPDATE bridge_watcher_cursors
       SET next_block=$1, opaque_cursor=$2, revision=revision+1, updated_at=now()
       WHERE source_chain_id=$3 AND source_bridge=$4
         AND next_block=$5 AND revision=$6
         AND EXISTS (SELECT 1 FROM bridge_watcher_leases l
           WHERE l.source_chain_id=$3 AND l.source_bridge=$4 AND l.holder_id=$7
             AND l.fencing_token=$8 AND l.lease_expires_at > NOW())
       RETURNING next_block, opaque_cursor, revision`,
      [nextBlock, opaque ?? null, chainId, bridge, expectedCursor.nextBlock, expectedCursor.revision ?? 0, lease.workerId, lease.fencingToken],
    );
    if (rows.length !== 1) throw new Error('watcher cursor compare-and-swap conflict; reload before retrying');
    return cursorFrom(rows[0]);
  }

  async reserve(envelope) {
    const fingerprint = transferFingerprint(envelope);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO bridge_transfer_journal
         (fingerprint, source_chain_id, source_tx_hash, source_event_index,
          source_block_number, source_block_hash, transfer_nonce, state, envelope, finality_evidence)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'verified',$8::jsonb,$9::jsonb)
         ON CONFLICT DO NOTHING
         RETURNING id, fingerprint, state, attempts`,
        [fingerprint, envelope.sourceChainId, envelope.sourceTxHash, envelope.logIndex,
          envelope.sourceBlockNumber, envelope.sourceBlockHash, envelope.nonce,
          json(envelope), json(envelope.sourceFinalityEvidence ?? {})],
      );
      if (rows.length === 1) {
        await client.query('COMMIT');
        return { inserted: true, fingerprint, record: rows[0] };
      }
      const existing = await client.query(
        `SELECT id, fingerprint, state, attempts, source_chain_id, source_tx_hash, source_event_index
         FROM bridge_transfer_journal
         WHERE fingerprint=$1 OR (source_chain_id=$2 AND source_tx_hash=$3 AND source_event_index=$4)
            OR (source_chain_id=$2 AND transfer_nonce=$5)
         FOR UPDATE`,
        [fingerprint, envelope.sourceChainId, envelope.sourceTxHash, envelope.logIndex, envelope.nonce],
      );
      await client.query('COMMIT');
      if (existing.rows.length === 0) throw new Error('journal conflict without a retrievable existing record');
      const same = existing.rows.find((row) => row.fingerprint === fingerprint);
      if (!same) throw new Error('source event or nonce already exists with different transfer data');
      return { inserted: false, fingerprint, record: same };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async transition(fingerprint, nextState, { destinationTxHash = null, error = null } = {}) {
    const allowed = {
      verified: ['queued'],
      queued: ['submitted'],
      submitted: ['confirmed', 'retryable-failure'],
      'retryable-failure': ['queued'],
      confirmed: [],
    };
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        'SELECT state FROM bridge_transfer_journal WHERE fingerprint=$1 FOR UPDATE',
        [fingerprint],
      );
      if (!rows.length) throw new Error('unknown transfer');
      const current = rows[0].state;
      if (!allowed[current]?.includes(nextState)) throw new Error(`invalid transfer transition ${current} -> ${nextState}`);
      const updated = await client.query(
        `UPDATE bridge_transfer_journal SET state=$1,
           attempts=attempts + CASE WHEN $1='queued' AND state='retryable-failure' THEN 1 ELSE 0 END,
           destination_tx_hash=COALESCE($2,destination_tx_hash), last_error=$3, updated_at=now()
         WHERE fingerprint=$4 RETURNING fingerprint,state,attempts,destination_tx_hash`,
        [nextState, destinationTxHash, error, fingerprint],
      );
      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async recordDestinationSubmission(fingerprint, transactionHash) {
    if (typeof transactionHash !== 'string' || !transactionHash) throw new Error('destination transaction hash is required');
    const { rows } = await this.pool.query(
      `UPDATE bridge_transfer_journal SET destination_tx_hash=$2, updated_at=NOW()
       WHERE fingerprint=$1 AND state='submitted'
         AND (destination_tx_hash IS NULL OR destination_tx_hash=$2)
       RETURNING fingerprint,state,destination_tx_hash`,
      [fingerprint, transactionHash],
    );
    if (rows.length !== 1) throw new Error('destination submission hash conflicts with journal state');
    return rows[0];
  }

  async get(fingerprint) {
    const { rows } = await this.pool.query(
      'SELECT fingerprint,state,attempts,destination_tx_hash,envelope FROM bridge_transfer_journal WHERE fingerprint=$1',
      [fingerprint],
    );
    return rows[0] ?? null;
  }
}
