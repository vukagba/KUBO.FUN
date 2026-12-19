type StarkscanJson = Record<string, any>;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function starkscanGet(url: string, apiKey: string) {
  let attempt = 0;

  while (true) {
    const response = await fetch(url, {
      headers: { "X-Starkscan-Api-Key": apiKey },
      cache: "no-store",
    });
    const data = (await response.json().catch(() => ({}))) as StarkscanJson;

    if (response.status !== 429 || attempt >= 2) {
      return { response, data };
    }

    const retryAfter = Number(response.headers.get("Retry-After"));
    const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : 2000 * (attempt + 1);

    await wait(Math.min(delayMs, 60000));
    attempt += 1;
  }
}

export async function GET(request: Request) {
  const apiKey = process.env.STARKSCAN_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "Starkscan API key not found on the server." },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const address = searchParams.get("address") || "";
  const cursor = searchParams.get("cursor");
  const requestedToBlock = searchParams.get("toBlock");

  if (!/^0x[0-9a-fA-F]{1,64}$/.test(address)) {
    return Response.json({ error: "A valid token contract address is required." }, { status: 400 });
  }

  let toBlock: number;
  let finalizedBlockNumber: number | null = null;
  let totalSupplyRaw: string | null = null;
  let summaryTransferCount: number | null = null;
  let summaryCacheStatus: string | null = null;
  let latestTransferBlock: number | null = null;

  try {
    if (requestedToBlock == null) {
      const statusResult = await starkscanGet(
        "https://api.starkscan.co/v1/SN_MAIN/status",
        apiKey
      );
      if (!statusResult.response.ok) {
        return Response.json({
          error: statusResult.data?.message || "Could not read Starknet finalized block status.",
        }, { status: statusResult.response.status });
      }

      finalizedBlockNumber = Number(statusResult.data?.finalizedBlockNumber);
      if (!Number.isSafeInteger(finalizedBlockNumber) || finalizedBlockNumber < 0) {
        return Response.json({ error: "Starkscan did not return a valid finalized block number." }, { status: 502 });
      }
      toBlock = finalizedBlockNumber;

      // Keep heavy-route requests sequential to avoid bursting the API key's quota.
      const supplyResult = await starkscanGet(
        `https://api.starkscan.co/v1/SN_MAIN/token/${address}/total-supply?block_tag=${toBlock}`,
        apiKey
      );
      const summaryResult = await starkscanGet(
        `https://api.starkscan.co/v1/SN_MAIN/token/${address}`,
        apiKey
      );

      if (!supplyResult.response.ok || supplyResult.data?.totalSupplyRaw == null) {
        return Response.json({
          error: supplyResult.data?.message || "Could not read token total supply at the pinned block.",
        }, { status: supplyResult.response.status || 502 });
      }

      totalSupplyRaw = String(supplyResult.data.totalSupplyRaw);
      summaryCacheStatus = summaryResult.data?.summaryCacheStatus ?? null;
      summaryTransferCount =
        Number.isSafeInteger(Number(summaryResult.data?.transferCount)) &&
        summaryResult.data?.transferCount != null
          ? Number(summaryResult.data.transferCount)
          : null;
      latestTransferBlock =
        Number.isSafeInteger(Number(summaryResult.data?.latestTransferBlock)) &&
        summaryResult.data?.latestTransferBlock != null
          ? Number(summaryResult.data.latestTransferBlock)
          : null;
    } else {
      toBlock = Number(requestedToBlock);
      if (!Number.isSafeInteger(toBlock) || toBlock < 0) {
        return Response.json({ error: "Invalid pinned block number." }, { status: 400 });
      }
    }

    const params = new URLSearchParams({
      from_block: "0",
      to_block: String(toBlock),
      limit: "100",
    });
    if (cursor) params.set("cursor", cursor);

    const transferResult = await starkscanGet(
      `https://api.starkscan.co/v1/SN_MAIN/token/${address}/transfers?${params.toString()}`,
      apiKey
    );

    if (!transferResult.response.ok) {
      const status = transferResult.response.status;
      const upstreamMessage =
        transferResult.data?.message ||
        transferResult.data?.error ||
        `Starkscan transfer history returned HTTP ${status}.`;

      return Response.json({
        error: status === 410
          ? "Starkscan cannot provide the complete transfer history for this token (history expired). A complete holder list cannot be verified from this source."
          : String(upstreamMessage),
        historyAvailable: status !== 410,
        pinnedBlock: toBlock,
      }, { status: status === 410 ? 200 : status });
    }

    const items = Array.isArray(transferResult.data?.items)
      ? transferResult.data.items
      : [];

    const transfers = items.map((item: any) => ({
      fromAddress: String(item.fromAddress ?? item.from_address ?? ""),
      toAddress: String(item.toAddress ?? item.to_address ?? ""),
      amount: String(item.rawValue ?? item.amount ?? ""),
      blockNumber: Number(item.blockNumber),
      txHash: item.txHash ?? null,
      logIndex: Number(item.logIndex ?? 0),
      transferIndex: Number(item.transferIndex ?? 0),
    })).filter((item: any) =>
      item.fromAddress &&
      item.toAddress &&
      /^0x[0-9a-fA-F]+$/.test(item.fromAddress) &&
      /^0x[0-9a-fA-F]+$/.test(item.toAddress) &&
      /^\d+$/.test(item.amount)
    );

    const nextCursor =
      typeof transferResult.data?.nextCursor === "string" &&
      transferResult.data.nextCursor.length > 0
        ? transferResult.data.nextCursor
        : null;

    return Response.json({
      success: true,
      tokenAddress: address,
      transfers,
      nextCursor,
      pageCount: transfers.length,
      pinnedBlock: toBlock,
      finalizedBlockNumber,
      totalSupplyRaw,
      summaryTransferCount,
      summaryCacheStatus,
      latestTransferBlock,
      historyStartBlock: 0,
      historyEndBlock: toBlock,
      historyAvailable: true,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "Could not retrieve the complete token transfer history from Starkscan." },
      { status: 502 }
    );
  }
}
