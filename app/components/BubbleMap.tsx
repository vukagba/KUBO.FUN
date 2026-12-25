"use client";

import { useEffect, useMemo, useState } from "react";
import { friendlyMessage } from "@/lib/kubo/rpc-fetch";

type Transfer = {
  fromAddress: string;
  toAddress: string;
  amount: string;
};

type Holder = {
  address: string;
  balanceRaw: string;
  percent: number;
};

type Props = {
  tokenAddress: string;
  decimals: number | null;
  symbol: string;
};

function canonicalAddress(value: string) {
  try {
    return "0x" + BigInt(value).toString(16);
  } catch {
    return value.toLowerCase();
  }
}

function formatUnits(rawValue: string, decimals: number) {
  try {
    const raw = BigInt(rawValue);
    const places = Math.max(0, Math.min(decimals, 36));
    if (places === 0) return raw.toLocaleString("en-US");
    const base = 10n ** BigInt(places);
    const whole = raw / base;
    const fraction = (raw % base).toString().padStart(places, "0").slice(0, 6).replace(/0+$/, "");
    return fraction
      ? `${whole.toLocaleString("en-US")}.${fraction}`
      : whole.toLocaleString("en-US");
  } catch {
    return "—";
  }
}

function shortAddress(address: string) {
  return address.length > 18
    ? `${address.slice(0, 8)}…${address.slice(-6)}`
    : address;
}

function buildHolders(transfers: Transfer[], totalSupplyRaw: string) {
  const balances = new Map<string, bigint>();
  const zeroAddress = "0x0";

  for (const transfer of transfers) {
    const from = canonicalAddress(transfer.fromAddress);
    const to = canonicalAddress(transfer.toAddress);
    const amount = BigInt(transfer.amount);

    if (from !== zeroAddress) {
      const next = (balances.get(from) ?? 0n) - amount;
      balances.set(from, next);
    }
    if (to !== zeroAddress) {
      const next = (balances.get(to) ?? 0n) + amount;
      balances.set(to, next);
    }
  }

  const supply = BigInt(totalSupplyRaw);
  const holders = [...balances.entries()]
    .filter(([, balance]) => balance > 0n)
    .map(([address, balance]) => ({
      address,
      balanceRaw: balance.toString(),
      percent: supply > 0n
        ? Number((balance * 100000000n) / supply) / 1000000
        : 0,
    }))
    .sort((a, b) => {
      const left = BigInt(a.balanceRaw);
      const right = BigInt(b.balanceRaw);
      return left === right ? a.address.localeCompare(b.address) : left > right ? -1 : 1;
    });

  const reconstructedSupply = [...balances.values()].reduce(
    (sum, balance) => sum + (balance > 0n ? balance : 0n),
    0n
  );

  return {
    holders,
    reconstructedSupplyRaw: reconstructedSupply.toString(),
    supplyMatches: reconstructedSupply === supply && ![...balances.values()].some((balance) => balance < 0n),
  };
}

function hashAddress(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}


type HolderCacheRecord = {
  tokenAddress: string;
  updatedAt: number;
  complete: boolean;
  transfers: Transfer[];
  nextCursor: string | null;
  pinnedBlock: number | null;
  totalSupplyRaw: string | null;
  summaryTransferCount: number | null;
  summaryCacheStatus: string | null;
  pagesScanned: number;
};

const HOLDER_CACHE_DB = "starklaunch-holder-history";
const HOLDER_CACHE_STORE = "token-scans";
const HOLDER_CACHE_TTL = 15 * 60 * 1000;

function openHolderCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Browser storage is unavailable."));
      return;
    }
    const request = indexedDB.open(HOLDER_CACHE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(HOLDER_CACHE_STORE)) {
        db.createObjectStore(HOLDER_CACHE_STORE, { keyPath: "tokenAddress" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open holder cache."));
  });
}

async function readHolderCache(tokenAddress: string): Promise<HolderCacheRecord | null> {
  const db = await openHolderCache();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(HOLDER_CACHE_STORE, "readonly")
        .objectStore(HOLDER_CACHE_STORE).get(tokenAddress);
      request.onsuccess = () => resolve((request.result as HolderCacheRecord) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read holder cache."));
    });
  } finally {
    db.close();
  }
}

async function writeHolderCache(record: HolderCacheRecord): Promise<void> {
  const db = await openHolderCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(HOLDER_CACHE_STORE, "readwrite");
      transaction.objectStore(HOLDER_CACHE_STORE).put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save holder cache."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Holder cache save was aborted."));
    });
  } finally {
    db.close();
  }
}

export default function BubbleMap({ tokenAddress, decimals, symbol }: Props) {
  const [holders, setHolders] = useState<Holder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("Preparing full transfer-history scan…");
  const [transfersScanned, setTransfersScanned] = useState(0);
  const [pagesScanned, setPagesScanned] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadCompleteHistory() {
      setLoading(true);
      setError("");
      setHolders([]);
      setTransfersScanned(0);
      setPagesScanned(0);

      try {
        let cached: HolderCacheRecord | null = null;
        try {
          cached = await readHolderCache(tokenAddress);
        } catch {
          // Continue with a live scan if browser storage is blocked or unavailable.
        }

        const cacheIsFresh = !!cached?.complete &&
          Date.now() - cached.updatedAt < HOLDER_CACHE_TTL;
        const canResume = !!cached && !cached.complete && cached.pinnedBlock != null;

        let record: HolderCacheRecord;
        if (cacheIsFresh || canResume) {
          record = cached!;
          setProgress(cacheIsFresh
            ? "Loading saved holder history…"
            : "Resuming saved transfer-history scan…");
        } else {
          record = {
            tokenAddress,
            updatedAt: Date.now(),
            complete: false,
            transfers: [],
            nextCursor: null,
            pinnedBlock: null,
            totalSupplyRaw: null,
            summaryTransferCount: null,
            summaryCacheStatus: null,
            pagesScanned: 0,
          };
        }

        if (!cacheIsFresh) {
          let cursor = record.nextCursor;
          let pageNumber = record.pagesScanned;
          const seenCursors = new Set<string>();

          while (true) {
            if (controller.signal.aborted) return;
            if (pageNumber > 0) await new Promise((resolve) => setTimeout(resolve, 700));

            const params = new URLSearchParams({ address: tokenAddress });
            if (cursor) params.set("cursor", cursor);
            if (record.pinnedBlock != null) params.set("toBlock", String(record.pinnedBlock));

            const response = await fetch(
              `/api/starkscan/token-transfers?${params.toString()}`,
              { cache: "no-store", signal: controller.signal }
            );
            const data = await response.json();

            if (!response.ok || !data.success) {
              throw new Error(data.error || "Could not load token transfer history.");
            }
            if (data.historyAvailable === false) {
              throw new Error(data.error || "Complete transfer history is unavailable for this token.");
            }

            if (record.pinnedBlock == null) {
              const pinnedBlock = Number(data.pinnedBlock);
              const supply = String(data.totalSupplyRaw ?? "");
              if (!Number.isSafeInteger(pinnedBlock) || pinnedBlock < 0 || !/^\d+$/.test(supply)) {
                throw new Error("Starkscan did not return a valid pinned block and total supply.");
              }
              record.pinnedBlock = pinnedBlock;
              record.totalSupplyRaw = supply;
              record.summaryTransferCount =
                data.summaryTransferCount == null ? null : Number(data.summaryTransferCount);
              record.summaryCacheStatus = data.summaryCacheStatus ?? null;
            }

            const pageTransfers = Array.isArray(data.transfers) ? data.transfers as Transfer[] : [];
            record.transfers.push(...pageTransfers);
            pageNumber += 1;
            const nextCursor = typeof data.nextCursor === "string" && data.nextCursor.length > 0
              ? data.nextCursor
              : null;

            if (nextCursor && (seenCursors.has(nextCursor) || nextCursor === cursor)) {
              throw new Error("Starkscan repeated a pagination cursor. The scan stopped rather than risk a partial holder list.");
            }
            if (nextCursor) seenCursors.add(nextCursor);

            record.nextCursor = nextCursor;
            record.pagesScanned = pageNumber;
            record.updatedAt = Date.now();
            record.complete = nextCursor == null;

            // Save each page so a refresh or interrupted scan can resume from its last cursor.
            try {
              await writeHolderCache(record);
            } catch {
              // The scan remains usable even if browser storage is unavailable.
            }

            setTransfersScanned(record.transfers.length);
            setPagesScanned(record.pagesScanned);
            setProgress(`Reading complete history… ${record.transfers.length.toLocaleString("en-US")} transfers scanned`);

            cursor = nextCursor;
            if (!cursor) break;
          }
        }

        if (controller.signal.aborted) return;
        if (record.totalSupplyRaw == null) throw new Error("The token supply could not be verified.");

        setProgress("Reconstructing balances and checking total supply…");
        const result = buildHolders(record.transfers, record.totalSupplyRaw);
        setHolders(result.holders);
        setTransfersScanned(record.transfers.length);
        setPagesScanned(record.pagesScanned);
        setProgress(cacheIsFresh ? "Loaded saved holder history." : "Transfer-history scan finished.");
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(friendlyMessage(err, "Could not build the holder list."));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadCompleteHistory();
    return () => controller.abort();
  }, [tokenAddress]);

  const bubbleNodes = useMemo(() => {
    const ranked = holders.slice(0, 80);
    const maxBalance = ranked.length ? BigInt(ranked[0].balanceRaw) : 1n;
    return ranked.map((holder, index) => {
      const seed = hashAddress(holder.address);
      const angle = index * 2.399963229728653 + (seed % 1000) / 1000;
      const ring = 34 + Math.sqrt((index + 1) / Math.max(1, ranked.length)) * 185;
      const relative = Number((BigInt(holder.balanceRaw) * 1000000n) / maxBalance) / 1000000;
      return {
        ...holder,
        x: 400 + Math.cos(angle) * ring,
        y: 260 + Math.sin(angle) * ring * 0.76,
        radius: 7 + Math.sqrt(relative) * 27,
      };
    });
  }, [holders]);

  const selectedHolder = holders.find((holder) => holder.address === selected);
  const tokenDecimals = decimals ?? 18;

  return (
    <section className="mt-8 rounded-2xl border border-[#171717] bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16] p-5 md:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-widest text-[#D8B66C]">ON-CHAIN TOKEN OWNERSHIP</p>
          <h2 className="mt-2 text-2xl font-bold">Holder bubble map</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#F4F0E6]">
            Each bubble represents a wallet. Larger bubbles hold more {symbol} tokens. Select any bubble to view its wallet details.
          </p>
        </div>
        <a
          href={`https://starkscan.co/contract/${tokenAddress}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs font-semibold text-[#E4C77F] hover:text-[#F4F0E6]"
        >
          View token on Starkscan ↗
        </a>
      </div>

      {loading && (
        <div className="mt-6 rounded-xl border border-[#D8B66C]/20 bg-[#D8B66C]/5 p-5">
          <p className="text-sm font-semibold text-[#E4C77F]">{progress}</p>
          <p className="mt-2 text-xs text-[#F4F0E6]">
            {pagesScanned.toLocaleString("en-US")} pages · {transfersScanned.toLocaleString("en-US")} transfers · scanning from block 0 to the pinned finalized block
          </p>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#17263A]/10">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-violet-400" />
          </div>
        </div>
      )}

      {error && (
        <div className="mt-6 rounded-xl border border-gray-900/20 bg-gray-900/5 p-5 text-sm leading-6 text-amber-100/80">
          {error}
        </div>
      )}

      {!loading && !error && (
        <>


          {bubbleNodes.length > 0 && (
            <div className="mt-5 overflow-hidden rounded-xl border border-[#171717] bg-gradient-to-r from-[#15171A] via-[#ffd978] to-[#d99b16]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 text-xs text-[#F4F0E6]">
                <span>Largest 80 holders by balance</span>
                <span>Click a bubble to inspect its wallet</span>
              </div>
              <svg viewBox="0 0 800 520" role="img" aria-label="Token holder bubble map" className="block h-auto w-full">
                <defs>
                  <radialGradient id="holderBubbleFill">
                    <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.95" />
                    <stop offset="100%" stopColor="#6d28d9" stopOpacity="0.55" />
                  </radialGradient>
                </defs>
                {bubbleNodes.map((node) => (
                  <g key={node.address} onClick={() => setSelected(node.address)} className="cursor-pointer">
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={node.radius + (selected === node.address ? 5 : 0)}
                      fill="url(#holderBubbleFill)"
                      stroke={selected === node.address ? "#fff" : "#a78bfa"}
                      strokeOpacity={selected === node.address ? 1 : 0.5}
                      strokeWidth={selected === node.address ? 2.5 : 1}
                    />
                    {node.radius > 18 && (
                      <text x={node.x} y={node.y + 3} textAnchor="middle" fill="#fff" fontSize="9" pointerEvents="none">
                        {shortAddress(node.address).slice(0, 9)}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            </div>
          )}

          {selectedHolder && (
            <div className="mt-4 rounded-xl border border-[#D8B66C]/20 bg-[#D8B66C]/5 p-4">
              <p className="text-xs text-[#F4F0E6]">Selected holder</p>
              <p className="mt-1 break-all font-mono text-sm text-[#E4C77F]">{selectedHolder.address}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-[#F4F0E6]">Current balance</p>
                  <p className="mt-1 font-semibold">{formatUnits(selectedHolder.balanceRaw, tokenDecimals)} {symbol}</p>
                </div>
                <div>
                  <p className="text-xs text-[#F4F0E6]">Share of total supply</p>
                  <p className="mt-1 font-semibold">{selectedHolder.percent.toFixed(4)}%</p>
                </div>
              </div>
              <a href={`https://starkscan.co/contract/${selectedHolder.address}`} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-xs font-semibold text-[#E4C77F] hover:text-[#F4F0E6]">
                Open wallet on Starkscan ↗
              </a>
            </div>
          )}


        </>
      )}
    </section>
  );
}
