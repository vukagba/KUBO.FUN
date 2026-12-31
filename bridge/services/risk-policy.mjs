export function createBridgeRiskPolicy({ limits, pauseStore, assetAllowlist, dailyLimitStore, now = Date.now }) {
  if (!Array.isArray(limits) || !limits.length || typeof pauseStore?.isPaused !== 'function' ||
      typeof assetAllowlist?.has !== 'function' || typeof dailyLimitStore?.reserve !== 'function') {
    throw new Error('limits, pause store, asset allowlist and atomic daily limit store are required');
  }
  const rules = new Map();
  for (const rule of limits) {
    if (!rule || typeof rule.route !== 'string' || !/^[1-9][0-9]*$/.test(String(rule.maxTransfer)) ||
      !/^[1-9][0-9]*$/.test(String(rule.maxDaily)) || rules.has(rule.route)) throw new Error('invalid or duplicate risk limit');
    rules.set(rule.route, { maxTransfer: BigInt(rule.maxTransfer), maxDaily: String(rule.maxDaily) });
  }
  return Object.freeze({
    async allow(transfer) {
      if (await pauseStore.isPaused() !== false) return false;
      if (!transfer || typeof transfer.route !== 'string' || !rules.has(transfer.route)) return false;
      if (await assetAllowlist.has(transfer.sourceChainId, transfer.sourceToken, transfer.destinationChainId, transfer.destinationToken) !== true) return false;
      if (!/^[1-9][0-9]*$/.test(String(transfer.amount))) return false;
      if (typeof transfer.fingerprint !== 'string' || !transfer.fingerprint) return false;
      const rule = rules.get(transfer.route);
      const amount = BigInt(transfer.amount);
      if (amount > rule.maxTransfer || amount > BigInt(rule.maxDaily)) return false;
      const reservation = await dailyLimitStore.reserve({
        fingerprint: transfer.fingerprint,
        route: transfer.route,
        amount: String(transfer.amount),
        limit: rule.maxDaily,
        now: now(),
      });
      return reservation?.allowed === true;
    },
  });
}
