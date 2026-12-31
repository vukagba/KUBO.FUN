export function createBridgeRiskPolicy({ limits, pauseStore, assetAllowlist, now = Date.now }) {
  if (!Array.isArray(limits) || !limits.length || typeof pauseStore?.isPaused !== 'function' || typeof assetAllowlist?.has !== 'function') {
    throw new Error('limits, pause store and asset allowlist are required');
  }
  const rules = new Map();
  for (const rule of limits) {
    if (!rule || typeof rule.route !== 'string' || !/^(0|[1-9][0-9]*)$/.test(String(rule.maxTransfer)) ||
      !/^(0|[1-9][0-9]*)$/.test(String(rule.maxDaily)) || rules.has(rule.route)) throw new Error('invalid or duplicate risk limit');
    rules.set(rule.route, { maxTransfer: BigInt(rule.maxTransfer), maxDaily: BigInt(rule.maxDaily) });
  }
  return Object.freeze({
    async allow(transfer) {
      if (await pauseStore.isPaused() === true) return false;
      if (!transfer || typeof transfer.route !== 'string' || !rules.has(transfer.route)) return false;
      if (await assetAllowlist.has(transfer.sourceChainId, transfer.sourceToken, transfer.destinationChainId, transfer.destinationToken) !== true) return false;
      if (!/^[1-9][0-9]*$/.test(String(transfer.amount))) return false;
      const rule = rules.get(transfer.route);
      const amount = BigInt(transfer.amount);
      if (amount > rule.maxTransfer || amount > rule.maxDaily) return false;
      return true;
    },
    timestamp: () => now(),
  });
}
