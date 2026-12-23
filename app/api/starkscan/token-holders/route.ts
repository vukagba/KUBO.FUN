import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type JsonObject = Record<string, any>;
const ZERO = "0x0";
const PAGE_SIZE = 100;
const MAX_PAGES = 2000;

function normalizeAddress(value: string): string {
  try {
    return "0x" + BigInt(value).toString(16);
  } catch {
    throw new Error("Starkscan returned an invalid wallet address.");
  }
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function starkscanGet(url: string, apiKey: string) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch(url, {
      headers: { "X-Starkscan-Api-Key": apiKey },
      cache: "no-store",
    });
    const data = (await response.json().catch(() => ({}))) as JsonObject;
    if (response.ok) return data;
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 5) {
      throw new Error(data.message || data.error || "Starkscan returned HTTP " + response.status + ".");
    }
    const retryAfter = Number(response.headers.get("Retry-After"));
    await wait(Math.min(
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1500 * (attempt + 1),
      15000,
    ));
  }
  throw new Error("Starkscan request retry limit reached.");
}

export async function GET(request: NextRequest) {
  const apiKey = process.env.STARKSCAN_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "Holder data is temporarily unavailable." }, { status: 503 });
  }

  const addressParam = request.nextUrl.searchParams.get("address") || "";
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(addressParam)) {
    return Response.json({ error: "A valid token address is required." }, { status: 400 });
  }

  try {
    const tokenAddress = normalizeAddress(addressParam);
    const status = await starkscanGet("https://api.starkscan.co/v1/SN_MAIN/status", apiKey);
    const pinnedBlock = Number(status.finalizedBlockNumber ?? status.latestIndexedBlockNumber);
    if (!Number.isSafeInteger(pinnedBlock) || pinnedBlock < 0) {
      throw new Error("Could not determine the latest indexed Starknet block.");
    }

    const supply = await starkscanGet(
      "https://api.starkscan.co/v1/SN_MAIN/token/" + tokenAddress + "/total-supply?block_tag=" + pinnedBlock,
      apiKey,
    );
    if (supply.totalSupplyRaw == null || !/^\d+$/.test(String(supply.totalSupplyRaw))) {
      throw new Error("Could not verify the token's total supply.");
    }
    const totalSupplyRaw = BigInt(String(supply.totalSupplyRaw));

    const balances = new Map<string, bigint>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    let transferCount = 0;
    let hasNegativeBalance = false;

    do {
      if (pages >= MAX_PAGES) throw new Error("Transfer history exceeds the supported scan limit.");
      const params = new URLSearchParams({
        from_block: "0",
        to_block: String(pinnedBlock),
        limit: String(PAGE_SIZE),
      });
      if (cursor) {
        if (seenCursors.has(cursor)) throw new Error("Starkscan repeated a transfer-history cursor.");
        seenCursors.add(cursor);
        params.set("cursor", cursor);
      }

      const data = await starkscanGet(
        "https://api.starkscan.co/v1/SN_MAIN/token/" + tokenAddress + "/transfers?" + params.toString(),
        apiKey,
      );
      if (!Array.isArray(data.items)) throw new Error("Starkscan returned an invalid transfer-history page.");

      for (const item of data.items as JsonObject[]) {
        const from = normalizeAddress(String(item.fromAddress ?? item.from_address ?? ZERO));
        const to = normalizeAddress(String(item.toAddress ?? item.to_address ?? ZERO));
        const rawAmount = String(item.rawValue ?? item.amount ?? "");
        if (!/^\d+$/.test(rawAmount)) throw new Error("Starkscan returned an invalid token amount.");
        const amount = BigInt(rawAmount);

        if (from !== ZERO) {
          const next = (balances.get(from) ?? 0n) - amount;
          balances.set(from, next);
          if (next < 0n) hasNegativeBalance = true;
        }
        if (to !== ZERO) balances.set(to, (balances.get(to) ?? 0n) + amount);
      }

      transferCount += data.items.length;
      pages += 1;
      cursor = typeof data.nextCursor === "string" && data.nextCursor.length > 0
        ? data.nextCursor
        : null;
    } while (cursor);

    const holders = [...balances.entries()]
      .filter(([, balance]) => balance > 0n)
      .map(([wallet, balance]) => ({ address: wallet, balanceRaw: balance.toString() }))
      .sort((a, b) => {
        const left = BigInt(a.balanceRaw);
        const right = BigInt(b.balanceRaw);
        return left === right ? a.address.localeCompare(b.address) : left > right ? -1 : 1;
      });

    const reconstructedSupply = holders.reduce((sum, holder) => sum + BigInt(holder.balanceRaw), 0n);
    const supplyVerified = !hasNegativeBalance && reconstructedSupply === totalSupplyRaw;

    return Response.json({
      success: true,
      tokenAddress,
      pinnedBlock,
      totalSupplyRaw: totalSupplyRaw.toString(),
      holders,
      holdersCount: holders.length,
      transferCount,
      supplyVerified,
    }, {
      headers: {
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : "Could not load token holders.",
    }, { status: 502 });
  }
}
