export type WatchlistItem = {
  address: string;
  name: string;
  symbol: string;
  logoUrl?: string | null;
  addedAt: number;
  lastAlertAt?: number;
};

const STORAGE_KEY = "kubofun:watchlist:v1";
const UPDATED_EVENT = "kubofun:watchlist-updated";

function normalizeAddress(value: string) {
  return value.toLowerCase();
}

export function getWatchlist(): WatchlistItem[] {
  if (typeof window === "undefined") return [];
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    return value.filter((item): item is WatchlistItem => {
      if (!item || typeof item !== "object") return false;
      const row = item as Partial<WatchlistItem>;
      if (typeof row.address !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(row.address)) return false;
      const key = normalizeAddress(row.address);
      if (seen.has(key)) return false;
      seen.add(key);
      return typeof row.name === "string" && typeof row.symbol === "string";
    }).slice(0, 100);
  } catch {
    return [];
  }
}

function writeWatchlist(items: WatchlistItem[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 100)));
  window.dispatchEvent(new Event(UPDATED_EVENT));
}

export function isWatched(address: string) {
  return getWatchlist().some((item) => normalizeAddress(item.address) === normalizeAddress(address));
}

export function toggleWatchlist(item: Omit<WatchlistItem, "addedAt">): boolean {
  const current = getWatchlist();
  const key = normalizeAddress(item.address);
  if (current.some((entry) => normalizeAddress(entry.address) === key)) {
    writeWatchlist(current.filter((entry) => normalizeAddress(entry.address) !== key));
    return false;
  }
  writeWatchlist([{ ...item, addedAt: Date.now() }, ...current].slice(0, 100));
  return true;
}

export function removeFromWatchlist(address: string) {
  const key = normalizeAddress(address);
  writeWatchlist(getWatchlist().filter((item) => normalizeAddress(item.address) !== key));
}

export function clearWatchlist() {
  writeWatchlist([]);
}

export const WATCHLIST_UPDATED_EVENT = UPDATED_EVENT;


export function markWatchlistAlert(address: string, timestamp = Date.now()) {
  const key = normalizeAddress(address);
  writeWatchlist(getWatchlist().map((item) =>
    normalizeAddress(item.address) === key ? { ...item, lastAlertAt: timestamp } : item
  ));
}
