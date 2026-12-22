export function createLeaseManager({
  db,
  adapterId,
  owner,
  ttlMs = 120000,
  renewMs = 30000,
  now = () => new Date(),
  onError = console.error,
}) {
  let leaseLost = false;
  let heartbeatTimer;
  let heartbeatInFlight = Promise.resolve();

  function timestamp() {
    return now().toISOString();
  }

  async function acquire() {
    const current = timestamp();
    const expires = new Date(now().getTime() + ttlMs).toISOString();

    const rows = await db(
      `buybot_monitor_state?adapter_id=eq.${encodeURIComponent(adapterId)}&or=(lease_expires_at.is.null,lease_expires_at.lt.${encodeURIComponent(current)})`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          lease_owner: owner,
          lease_expires_at: expires,
          updated_at: current,
        }),
      }
    );

    leaseLost = !(Array.isArray(rows) && rows.length === 1);
    return !leaseLost;
  }

  async function renew() {
    const current = timestamp();
    const expires = new Date(now().getTime() + ttlMs).toISOString();

    const rows = await db(
      `buybot_monitor_state?adapter_id=eq.${encodeURIComponent(adapterId)}&lease_owner=eq.${encodeURIComponent(owner)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          lease_expires_at: expires,
          updated_at: current,
        }),
      }
    );

    if (!Array.isArray(rows) || rows.length !== 1) {
      leaseLost = true;
      throw new Error("BuyBot worker lease was lost.");
    }
  }

  async function assertOwned() {
    await heartbeatInFlight;

    if (leaseLost) {
      throw new Error("BuyBot worker no longer owns the scanner lease.");
    }

    const rows = await db(
      `buybot_monitor_state?select=lease_owner&adapter_id=eq.${encodeURIComponent(adapterId)}&limit=1`
    );

    if (!rows.length || rows[0].lease_owner !== owner) {
      leaseLost = true;
      throw new Error("BuyBot worker lease ownership check failed.");
    }
  }

  function startHeartbeat() {
    leaseLost = false;

    heartbeatTimer = setInterval(() => {
      if (leaseLost) return;

      heartbeatInFlight = heartbeatInFlight
        .then(() => renew())
        .catch((error) => {
          leaseLost = true;
          onError("BuyBot lease renewal failed:", error);
        });
    }, renewMs);
  }

  async function release() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }

    await heartbeatInFlight.catch(() => {});

    await db(
      `buybot_monitor_state?adapter_id=eq.${encodeURIComponent(adapterId)}&lease_owner=eq.${encodeURIComponent(owner)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          lease_owner: null,
          lease_expires_at: null,
          updated_at: timestamp(),
        }),
      }
    );
  }

  return {
    acquire,
    renew,
    assertOwned,
    startHeartbeat,
    release,
    get isLost() {
      return leaseLost;
    },
  };
}
