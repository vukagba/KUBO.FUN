/** Atomic UTC-day aggregate limit reservation. The SQL schema is a proposal; this adapter never runs DDL. */
export class PostgresDailyLimitStore {
  #pool;
  constructor({ pool }) {
    if (!pool || typeof pool.connect !== 'function') throw new Error('PostgreSQL pool.connect is required');
    this.#pool = pool;
  }

  async reserve({ fingerprint, route, amount, limit, now = Date.now() }) {
    if (![fingerprint, route, amount, limit].every(value => typeof value === 'string' && value.length > 0) ||
        !/^[1-9][0-9]*$/.test(amount) || !/^[1-9][0-9]*$/.test(limit) || BigInt(amount) > BigInt(limit) ||
        !Number.isSafeInteger(now)) throw new Error('invalid daily limit reservation');
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO bridge_daily_limit_reservations (fingerprint, route, window_start, amount)
         VALUES ($1,$2,(NOW() AT TIME ZONE 'UTC')::date,$3::numeric)
         ON CONFLICT (fingerprint) DO NOTHING
         RETURNING fingerprint`,
        [fingerprint, route, amount],
      );
      if (inserted.rowCount === 0) {
        const existing = await client.query('SELECT route, amount FROM bridge_daily_limit_reservations WHERE fingerprint=$1 FOR UPDATE', [fingerprint]);
        if (existing.rowCount !== 1 || existing.rows[0].route !== route || String(existing.rows[0].amount) !== amount) {
          await client.query('ROLLBACK');
          throw new Error('daily limit fingerprint conflicts with different transfer data');
        }
        await client.query('COMMIT');
        return { allowed: true, duplicate: true };
      }
      const total = await client.query(
        `INSERT INTO bridge_daily_limit_totals (route, window_start, amount)
         VALUES ($1,(NOW() AT TIME ZONE 'UTC')::date,$2::numeric)
         ON CONFLICT (route, window_start) DO UPDATE
         SET amount = bridge_daily_limit_totals.amount + EXCLUDED.amount,
             updated_at = NOW()
         WHERE bridge_daily_limit_totals.amount + EXCLUDED.amount <= $4::numeric
         RETURNING amount`,
        [route, amount, limit],
      );
      if (total.rowCount !== 1) {
        await client.query('ROLLBACK');
        return { allowed: false, duplicate: false };
      }
      await client.query('COMMIT');
      return { allowed: true, duplicate: false, dailyTotal: String(total.rows[0].amount) };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
