export async function runLeasedWorker({ workerId, leaseStore, task, now = Date.now, leaseMs = 30_000 }) {
  if (typeof workerId !== 'string' || !workerId || typeof leaseStore?.claim !== 'function' || typeof leaseStore?.release !== 'function' || typeof task !== 'function') {
    throw new Error('worker identity, lease store and task are required');
  }
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 300_000) throw new Error('invalid lease duration');
  const lease = await leaseStore.claim({ workerId, now: now(), leaseMs });
  if (!lease || typeof lease.fencingToken !== 'string' || !lease.fencingToken) return { acquired: false };
  try {
    const result = await task({ fencingToken: lease.fencingToken });
    return { acquired: true, result };
  } finally {
    await leaseStore.release({ workerId, fencingToken: lease.fencingToken });
  }
}

/** PostgreSQL adapter uses the proposed bridge_watcher_leases schema; it never runs DDL. */
export class PostgresWorkerLeaseStore {
  #pool;
  constructor({ pool, leaseName }) {
    if (!pool || typeof pool.query !== 'function' || typeof leaseName !== 'string' || !leaseName) throw new Error('pool and leaseName are required');
    this.#pool = pool;
    this.leaseName = leaseName;
  }
  async claim({ workerId, now, leaseMs }) {
    const result = await this.#pool.query(
      `INSERT INTO bridge_watcher_leases (lease_name, owner_id, lease_until, fencing_token)
       VALUES ($1, $2, to_timestamp($3 / 1000.0) + ($4 * interval '1 millisecond'), 1)
       ON CONFLICT (lease_name) DO UPDATE
       SET owner_id = EXCLUDED.owner_id,
           lease_until = EXCLUDED.lease_until,
           fencing_token = bridge_watcher_leases.fencing_token + 1
       WHERE bridge_watcher_leases.lease_until <= to_timestamp($3 / 1000.0)
       RETURNING fencing_token`,
      [this.leaseName, workerId, now, leaseMs],
    );
    if (result.rowCount !== 1) return null;
    return { fencingToken: String(result.rows[0].fencing_token) };
  }
  async release({ workerId, fencingToken }) {
    const result = await this.#pool.query(
      `UPDATE bridge_watcher_leases SET lease_until = NOW()
       WHERE lease_name = $1 AND owner_id = $2 AND fencing_token = $3`,
      [this.leaseName, workerId, fencingToken],
    );
    return result.rowCount === 1;
  }
}
