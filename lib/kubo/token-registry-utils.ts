const ADDRESS_LIMIT = 1n << 251n;

export function normalizeRegistryAddress(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(value)) return null;
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n || parsed >= ADDRESS_LIMIT) return null;
    return `0x${parsed.toString(16)}`;
  } catch {
    return null;
  }
}

/**
 * Escape SQL LIKE wildcards while retaining case-insensitive symbol lookup.
 * The API validates symbols before this value reaches the query.
 */
export function registrySymbolPattern(symbol: string): string {
  return symbol.replace(/[_%\\]/g, "\\$&");
}

export function registryLogoPath(address: string): string {
  return `/api/tokens/${address}/logo`;
}
