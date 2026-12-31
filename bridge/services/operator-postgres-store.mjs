/**
 * Durable operator request journal. The caller supplies a PostgreSQL-compatible
 * pool. The accompanying SQL is a proposal only; this module never runs DDL.
 */
export class PostgresOperatorJournal {
  #pool;
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('PostgreSQL pool.query is required');
    this.#pool = pool;
  }

  async claimRequest({ requestId, validatorId, digest, epoch, expiresAt }) {
    if (![requestId, validatorId, digest].every(value => typeof value === 'string' && value.length > 0)) {
      throw new Error('operator request identity fields are required');
    }
    if (!Number.isSafeInteger(epoch) || !Number.isSafeInteger(expiresAt)) throw new Error('invalid operator request epoch or expiry');
    const result = await this.#pool.query(
      `INSERT INTO bridge_operator_requests
        (request_id, validator_id, digest, validator_epoch, expires_at, state)
       VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), 'claimed')
       ON CONFLICT (request_id, validator_id) DO NOTHING
       RETURNING request_id`,
      [requestId, validatorId, digest, epoch, expiresAt],
    );
    return result.rowCount === 1;
  }

  async completeRequest({ requestId, validatorId, completedAt = Date.now() }) {
    const result = await this.#pool.query(
      `UPDATE bridge_operator_requests
       SET state = 'completed', completed_at = to_timestamp($3 / 1000.0)
       WHERE request_id = $1 AND validator_id = $2 AND state = 'claimed'`,
      [requestId, validatorId, completedAt],
    );
    if (result.rowCount !== 1) throw new Error('operator request is missing or not claimable for completion');
    return true;
  }
}
