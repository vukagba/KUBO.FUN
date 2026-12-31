export async function runLeasedWorker({ workerId, leaseStore, task, now = Date.now, leaseMs = 30_000 }) {
  if (typeof workerId !== 'string' || !workerId || typeof leaseStore?.claim !== 'function' || typeof leaseStore?.release !== 'function' || typeof task !== 'function') {
    throw new Error('worker identity, lease store and task are required');
  }
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 300_000) throw new Error('invalid lease duration');
  const lease = await leaseStore.claim({ workerId, now: now(), leaseMs });
  if (!lease || typeof lease.fencingToken !== 'string' || !lease.fencingToken) return { acquired: false };
  const assertLease = async () => {
    if (typeof leaseStore.assertOwned !== 'function' || await leaseStore.assertOwned({ workerId, fencingToken: lease.fencingToken }) !== true) {
      throw new Error('worker lease was lost; stop before any further side effect');
    }
  };
  try {
    await assertLease();
    const result = await task({ fencingToken: lease.fencingToken, assertLease });
    await assertLease();
    return { acquired: true, result };
  } finally {
    await leaseStore.release({ workerId, fencingToken: lease.fencingToken });
  }
}

/** Targets the proposed source-chain/source-bridge lease key. Migration 003 adds fencing_token. */
export class PostgresWorkerLeaseStore {
  #pool;
  constructor({ pool, sourceChainId, sourceBridge }) {
    if (!pool || typeof pool.query !== 'function' || !Number.isSafeInteger(sourceChainId) || typeof sourceBridge !== 'string' || !sourceBridge) {
      throw new Error('pool, sourceChainId and sourceBridge are required');
    }
    this.#pool = pool;
    this.sourceChainId = sourceChainId;
    this.sourceBridge = sourceBridge;
  }
  async claim({ workerId, leaseMs }) {
    const result = await this.#pool.query(
      `INSERT INTO bridge_watcher_leases
        (source_chain_id, source_bridge, holder_id, lease_expires_at, fencing_token)
       VALUES ($1, $2, $3, NOW() + ($4 * interval '1 millisecond'), 1)
       ON CONFLICT (source_chain_id, source_bridge) DO UPDATE
       SET holder_id = EXCLUDED.holder_id,
           lease_expires_at = EXCLUDED.lease_expires_at,
           fencing_token = bridge_watcher_leases.fencing_token + 1,
           updated_at = NOW()
       WHERE bridge_watcher_leases.lease_expires_at <= NOW()
       RETURNING fencing_token`,
      [this.sourceChainId, this.sourceBridge, workerId, leaseMs],
    );
    if (result.rowCount !== 1) return null;
    return { fencingToken: String(result.rows[0].fencing_token) };
  }
  async assertOwned({ workerId, fencingToken }) {
    const result = await this.#pool.query(
      `SELECT 1 FROM bridge_watcher_leases
       WHERE source_chain_id=$1 AND source_bridge=$2 AND holder_id=$3
         AND fencing_token=$4 AND lease_expires_at > NOW()`,
      [this.sourceChainId, this.sourceBridge, workerId, fencingToken],
    );
    return result.rowCount === 1;
  }
  async release({ workerId, fencingToken }) {
    const result = await this.#pool.query(
      `UPDATE bridge_watcher_leases SET lease_expires_at = NOW(), updated_at = NOW()
       WHERE source_chain_id = $1 AND source_bridge = $2 AND holder_id = $3 AND fencing_token = $4`,
      [this.sourceChainId, this.sourceBridge, workerId, fencingToken],
    );
    return result.rowCount === 1;
  }
}
