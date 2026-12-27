import { RpcProvider } from "starknet";
import { classifyEkuboSwap } from "./ekubo-event.ts";
import { identifyBuyerFromReceipt } from "./buyer.ts";
import { calculateUsd, minimumUsdScaled } from "./money.ts";
import { createLeaseManager } from "./lease.ts";

const RPC_URL =
  Deno.env.get("STARKNET_RPC_URL") ||
  "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

const CORE =
  "0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b";

const SELECTOR =
  "0x157717768aca88da4ac4279765f09f4d0151823d573537fbbeb950cdbd9a870";

const ADAPTER = "starknet:ekubo:swapped:v1";
const STRK_ADDRESS = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const BLOCK_WINDOW = 200;
const EKUBO_CHAIN_ID = "23448594291968334";
const EKUBO_API = "https://prod-api.ekubo.org";

const RPC_PROVIDER_HOST = (() => {
  try { return new URL(RPC_URL).hostname.toLowerCase(); }
  catch { return "invalid-rpc-url"; }
})();
const RPC_PROVIDER_LABEL = RPC_PROVIDER_HOST.includes("alchemy") ? "Alchemy" : RPC_PROVIDER_HOST.includes("zan") ? "ZAN" : "Other";
console.log("BuyBot RPC provider:", RPC_PROVIDER_LABEL, RPC_PROVIDER_HOST);
const DEFAULT_FALLBACK_RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";
const RPC_FALLBACK_URLS = [
  ...(Deno.env.get("STARKNET_RPC_FALLBACK_URLS") || "").split(","),
  DEFAULT_FALLBACK_RPC_URL,
].map((url) => url.trim()).filter(Boolean);

async function isReadOnlyRpcRequest(input, init) {
  let body = typeof init?.body === "string" ? init.body : null;
  if (!body && input instanceof Request) {
    try { body = await input.clone().text(); } catch { return false; }
  }
  try {
    const parsed = JSON.parse(body || "");
    const requests = Array.isArray(parsed) ? parsed : [parsed];
    return requests.length > 0 && requests.every((item) =>
      typeof item?.method === "string" &&
      /^starknet_(call|get|chainId|blockNumber|spec)/.test(item.method)
    );
  } catch {
    return false;
  }
}

function safeRpcHost(value) {
  try { return new URL(value).host; } catch { return "configured-rpc"; }
}

function rpcBusy(responseStatus, body) {
  return [429, 500, 502, 503, 504].includes(responseStatus) ||
    /-32007|-32011|too many requests|method requested busy|rate.?limit|temporarily unavailable/i.test(body || "");
}

async function buybotRpcFetch(input, init) {
  if (!(await isReadOnlyRpcRequest(input, init))) return fetch(input, init);
  const primary = input instanceof Request ? input.url : String(input);
  const endpoints = [...new Set([primary, ...RPC_FALLBACK_URLS])];
  let lastResponse = null;
  let lastError = null;
  let primaryFailureReason = null;
  const maxAttempts = Math.max(2, Math.min(4, endpoints.length * 2));

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const endpoint = endpoints[(attempt - 1) % endpoints.length];
    try {
      const request = input instanceof Request
        ? new Request(endpoint, input.clone())
        : endpoint;
      const response = await fetch(request, init);
      const body = await response.clone().text().catch(() => "");
      if (!rpcBusy(response.status, body)) {
        if (attempt > 1 && endpoint !== endpoints[0] && primaryFailureReason) {
          const primaryHost = safeRpcHost(endpoints[0]);
          const fallbackHost = safeRpcHost(endpoint);
          console.warn("BuyBot RPC failover succeeded:", {
            primary: primaryHost,
            fallback: fallbackHost,
            reason: primaryFailureReason,
          });
        }
        return response;
      }
      if (attempt === 1) primaryFailureReason = "HTTP " + response.status + " or provider rate limit";
      lastResponse = response;
    } catch (error) {
      if (attempt === 1) primaryFailureReason = "network error";
      lastError = error;
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(150 * attempt, 600)));
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError || new Error("All configured Starknet RPC providers failed.");
}

const provider = new RpcProvider({ nodeUrl: RPC_URL, baseFetch: buybotRpcFetch });

const LEASE_OWNER = crypto.randomUUID();

const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
const supabaseKey =
  Deno.env.get("SUPABASE_SECRET_KEY") ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");


if (!supabaseUrl || !supabaseKey) {
  throw new Error("Missing Supabase URL or server-side secret key.");
}

function normalize(value) {
  try {
    return `0x${BigInt(value).toString(16)}`.toLowerCase();
  } catch {
    return "";
  }
}



function sameEvent(a, b) {
  try {
    return (
      normalize(a.from_address) === normalize(b.from_address) &&
      a.keys.length === b.keys.length &&
      a.data.length === b.data.length &&
      a.keys.every((v, i) => BigInt(v) === BigInt(b.keys[i])) &&
      a.data.every((v, i) => BigInt(v) === BigInt(b.data[i]))
    );
  } catch {
    return false;
  }
}








async function db(path: string, options: RequestInit = {}) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...options,
    cache: "no-store",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(
      `Supabase ${response.status}: ${body.slice(0, 500)}`
    );
  }

  return body ? JSON.parse(body) : null;
}


const lease = createLeaseManager({
  db,
  adapterId: ADAPTER,
  owner: LEASE_OWNER,
});

function decodeShortString(value) {
  try {
    let hex = BigInt(value).toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    const bytes = new Uint8Array(hex.match(/.{2}/g)?.map((byte) => Number.parseInt(byte, 16)) || []);
    return new TextDecoder().decode(bytes).replace(/\0/g, "").trim();
  } catch {
    return "";
  }
}

const tokenStringCache = new Map();

async function readTokenString(address, entrypoint) {
  const cacheKey = normalize(address) + ":" + entrypoint;
  if (tokenStringCache.has(cacheKey)) return tokenStringCache.get(cacheKey);
  const result = await provider.callContract({
    contractAddress: address,
    entrypoint,
    calldata: [],
  });
  const value = decodeShortString(result?.[0]);
  if (value) tokenStringCache.set(cacheKey, value);
  return value;
}

async function getTargets() {
  const [groups, tokens, launches] = await Promise.all([
    db("buybot_groups?select=id,telegram_chat_id,min_buy_usd&enabled=eq.true"),
    db("buybot_monitored_tokens?select=id,group_id,chain,dex,token_address,token_name,token_symbol,token_decimals,min_buy_usd&enabled=eq.true&chain=eq.starknet&dex=eq.ekubo"),
    db("kubo_factory_launches?select=token_address,token_decimals,token_name,token_symbol,quote_asset,quote_symbol,event_payload&limit=10000"),
  ]);

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const launchMap = new Map<string, any>(
    launches.map((launch: any) => [normalize(launch.token_address), launch] as [string, any])
  );

  const groupLinkedTokens = tokens.filter((token) => groupMap.has(token.group_id));
  const factoryMatchedTokens = groupLinkedTokens.filter((token) =>
    launchMap.has(normalize(token.token_address))
  );

  if (!factoryMatchedTokens.length) {
    console.log(
      "No eligible Ekubo tokens. " +
      `Enabled groups: ${groups.length}; ` +
      `enabled monitored tokens: ${tokens.length}; ` +
      `tokens linked to enabled groups: ${groupLinkedTokens.length}; ` +
      `tokens matching Kubofun factory launches: ${factoryMatchedTokens.length}.`
    );
  }

  const eligible = groupLinkedTokens
    .map((t) => {
      const address = normalize(t.token_address);
      const launch = launchMap.get(address);
      return {
        ...t,
        address,
        launch,
        token_decimals: t.token_decimals ?? launch?.token_decimals,
        group: groupMap.get(t.group_id),
      };
    })
    .filter((t) => t.address && t.launch);

  return Promise.all(eligible.map(async (target) => {
    const savedName = target.token_name && !/^starknet token$/i.test(target.token_name)
      ? target.token_name
      : null;
    const savedSymbol = target.token_symbol && !/^token$/i.test(target.token_symbol)
      ? target.token_symbol
      : null;
    const [chainName, chainSymbol] = await Promise.all([
      savedName ? Promise.resolve("") : readTokenString(target.address, "name").catch(() => ""),
      savedSymbol ? Promise.resolve("") : readTokenString(target.address, "symbol").catch(() => ""),
    ]);
    const launchName =
      target.launch?.token_name ||
      target.launch?.name ||
      target.launch?.event_payload?.name ||
      null;
    const launchSymbol =
      target.launch?.token_symbol ||
      target.launch?.symbol ||
      target.launch?.event_payload?.symbol ||
      null;
    return {
      ...target,
      token_name: chainName || savedName || launchName || "Unknown token",
      token_symbol: chainSymbol || savedSymbol || launchSymbol || "UNKNOWN",
    };
  }));
}


async function getEkuboJson(url: string, stage: string) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.error || Number(body.status || 0) >= 400) {
    throw new Error(`${stage} failed with HTTP ${response.status}: ${body?.error || "invalid response"}`);
  }
  return body;
}

async function getEkuboUsdPrices() {
  const body = await getEkuboJson(
    `${EKUBO_API}/tokens/prices?chainId=${EKUBO_CHAIN_ID}`,
    "Ekubo USD price feed",
  );
  const prices = new Map<string, number>();
  for (const [address, rawPrice] of Object.entries(body || {})) {
    const normalized = normalize(address);
    const price = Number(rawPrice);
    if (normalized && Number.isFinite(price) && price > 0) {
      prices.set(normalized, price);
    }
  }
  return prices;
}

async function getDexScreenerMarketData(tokenAddress: string) {
  const url = `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(tokenAddress)}`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`DexScreener HTTP ${response.status}`);
  const body = await response.json();
  const pairs = Array.isArray(body?.pairs) ? body.pairs : [];
  const candidates = pairs
    .filter((pair: any) => String(pair.chainId || "").toLowerCase() === "starknet")
    .map((pair: any) => {
      const base = normalize(pair.baseToken?.address || "");
      const quote = normalize(pair.quoteToken?.address || "");
      const priceUsd = Number(pair.priceUsd);
      const priceNative = Number(pair.priceNative);
      const isBase = base === normalize(tokenAddress);
      const isQuote = quote === normalize(tokenAddress);
      const price = isBase ? priceUsd : isQuote && priceNative > 0 ? priceUsd / priceNative : NaN;
      const liquidity = Number(pair.liquidity?.usd);
      const marketCap = isBase ? Number(pair.marketCap) : NaN;
      return {
        price: Number.isFinite(price) && price > 0 ? price : null,
        marketCap: Number.isFinite(marketCap) && marketCap > 0 ? marketCap : null,
        liquidity: Number.isFinite(liquidity) && liquidity >= 0 ? liquidity : null,
      };
    })
    .filter((pair: any) => pair.price !== null)
    .sort((a: any, b: any) => (b.liquidity ?? -1) - (a.liquidity ?? -1));
  return candidates.length ? { ...candidates[0], source: "dexscreener" } : null;
}

const historicalStrkPriceCache = new Map();

async function getHistoricalStrkPrice(timestamp) {
  const cacheKey = Math.floor(timestamp / 60);
  if (historicalStrkPriceCache.has(cacheKey)) {
    return historicalStrkPriceCache.get(cacheKey);
  }

  const from = timestamp - 600;
  const to = timestamp + 600;
  const url =
    "https://api.coingecko.com/api/v3/coins/starknet/market_chart/range" +
    `?vs_currency=usd&from=${from}&to=${to}`;

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      console.error(`CoinGecko historical price HTTP ${response.status}`);
      return null;
    }

    const data = await response.json();
    const points = (data.prices || [])
      .map(([time, price]) => ({
        time: Number(time) / 1000,
        price: Number(price),
      }))
      .filter(p =>
        Number.isFinite(p.time) &&
        Number.isFinite(p.price) &&
        p.price > 0
      )
      .sort((a, b) => a.time - b.time);

    const before = [...points].reverse().find(p => p.time <= timestamp);
    const after = points.find(p => p.time >= timestamp);

    if (!before || !after || after.time - before.time > 600) {
      console.error("No sufficiently close historical STRK price readings.");
      return null;
    }

    const ratio = after.time === before.time
      ? 0
      : (timestamp - before.time) / (after.time - before.time);

    const price =
      before.price + (after.price - before.price) * ratio;

    if (!Number.isFinite(price) || price <= 0) return null;

    const result = { price, liquidity: 0 };
    historicalStrkPriceCache.set(cacheKey, result);

    console.log(
      `Estimated historical STRK/USD: $${price.toFixed(8)} at ${new Date(timestamp * 1000).toISOString()}`
    );

    return result;
  } catch (error) {
    console.error("Historical STRK price lookup failed:", error.message);
    return null;
  }
}

const decimalsCache = new Map();

async function getAssetDecimals(address) {
  const normalized = normalize(address);
  if (!normalized) throw new Error("Invalid quote token address.");

  if (decimalsCache.has(normalized)) {
    return decimalsCache.get(normalized);
  }

  const result = await provider.callContract({
    contractAddress: normalized,
    entrypoint: "decimals",
    calldata: [],
  });

  const decimals = Number(BigInt(result[0]));

  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error(`Invalid token decimals for ${normalized}.`);
  }

  decimalsCache.set(normalized, decimals);
  return decimals;
}
function formatRawUnits(raw, decimals) {
  const value = BigInt(raw);
  const places = BigInt(decimals);
  const divisor = 10n ** places;
  const whole = value / divisor;
  const fraction = (value % divisor).toString().padStart(Number(places), "0");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole.toString();
}

function formatHolderPercentage(balance, supply) {
  if (supply <= 0n) return null;
  const scaled = (balance * 100000000n) / supply;
  const whole = scaled / 1000000n;
  const fraction = (scaled % 1000000n).toString().padStart(6, "0");
  return `${whole}.${fraction}%`;
}

async function readU256(tokenAddress, entrypoint, calldata, blockNumber) {
  const result = await provider.callContract(
    {
      contractAddress: tokenAddress,
      entrypoint,
      calldata,
    },
    blockNumber
  );

  if (!Array.isArray(result) || result.length < 2) {
    throw new Error(`Invalid ${entrypoint} response for ${tokenAddress}`);
  }

  const low = BigInt(result[0]);
  const high = BigInt(result[1]);
  return low + (high << 128n);
}

async function getHolderSnapshot(tokenAddress, buyerAddress, decimals, blockNumber) {
  try {
    const block = Number(blockNumber);
    if (!Number.isSafeInteger(block) || block < 1) return null;

    const [balance, previousBalance, supply] = await Promise.all([
      readU256(tokenAddress, "balance_of", [buyerAddress], block),
      readU256(tokenAddress, "balance_of", [buyerAddress], block - 1),
      readU256(tokenAddress, "total_supply", [], block),
    ]);

    if (supply <= 0n) return null;

    return {
      balanceRaw: balance.toString(),
      balanceFormatted: formatRawUnits(balance, decimals),
      percentage: formatHolderPercentage(balance, supply),
      previousBalanceFormatted: formatRawUnits(previousBalance, decimals),
      previousPercentage: formatHolderPercentage(previousBalance, supply),
      addedBalanceFormatted: formatRawUnits(balance > previousBalance ? balance - previousBalance : 0n, decimals),
      addedPercentage: formatHolderPercentage(balance > previousBalance ? balance - previousBalance : 0n, supply),
      supplyRaw: supply.toString(),
      isNewHolder: previousBalance === 0n && balance > 0n,
      statusNote: previousBalance === 0n
        ? "Buyer had zero balance before this block."
        : "Buyer already held this token before this block.",
    };
  } catch (error) {
    console.warn("Could not read historical holder data:", error?.message || error);
    return null;
  }
}

async function getEventIndex(event) {
  const receipt = await provider.getTransactionReceipt(
    event.transaction_hash
  ) as unknown as { events?: any[] };

  const matches = (receipt.events || [])
    .map((candidate, index) => ({
      index,
      matches: sameEvent(candidate, event),
    }))
    .filter((entry) => entry.matches);

  if (matches.length === 0) {
    throw new Error(
      `Could not match event in transaction ${event.transaction_hash}`
    );
  }

  if (matches.length > 1) {
    throw new Error(
      `Ambiguous identical events in transaction ${event.transaction_hash}; refusing an unsafe event index.`
    );
  }

  return {
    eventIndex: matches[0].index,
    receipt,
  };
}

async function getCheckpoint() {
  const rows = await db(
    `buybot_monitor_state?select=last_scanned_block&adapter_id=eq.${encodeURIComponent(ADAPTER)}&limit=1`
  );

  if (rows.length) {
    return Number(rows[0].last_scanned_block);
  }

  // The first run starts now. Do not replay historical transactions.
  const initial = await provider.getBlockNumber();

  await db("buybot_monitor_state", {
    method: "POST",
    headers: {
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      adapter_id: ADAPTER,
      chain: "starknet",
      last_scanned_block: initial,
      updated_at: new Date().toISOString(),
    }),
  });

  return initial;
}

async function saveCheckpoint(block) {
  await assertLeaseOwned();

  const rows = await db(
    `buybot_monitor_state?adapter_id=eq.${encodeURIComponent(ADAPTER)}&lease_owner=eq.${encodeURIComponent(LEASE_OWNER)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        last_scanned_block: block,
        last_success_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }),
    }
  );

  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Checkpoint not saved: worker no longer owns the lease.");
  }
}

async function acquireLease() {
  await getCheckpoint();
  return lease.acquire();
}

async function assertLeaseOwned() {
  return lease.assertOwned();
}

function startLeaseHeartbeat() {
  lease.startHeartbeat();
}

async function releaseLease() {
  return lease.release();
}

export async function runWithLease() {
  const acquired = await acquireLease();

  if (!acquired) {
    console.log("Another BuyBot worker owns the scanner lease. Skipping this cycle.");
    return;
  }

  startLeaseHeartbeat();

  try {
    await scan();
  } finally {
    await releaseLease();
  }
}

async function scan() {
  const targets = await getTargets();

  if (!targets.length) {
    console.log("No enabled Ekubo tokens configured.");
    return;
  }

  const latestBlock = await provider.getBlockNumber();
  const checkpoint = await getCheckpoint();

  const replayFrom = Deno.env.get("BUYBOT_REPLAY_FROM_BLOCK")
    ? Number(Deno.env.get("BUYBOT_REPLAY_FROM_BLOCK"))
    : null;
  const replayTo = Deno.env.get("BUYBOT_REPLAY_TO_BLOCK")
    ? Number(Deno.env.get("BUYBOT_REPLAY_TO_BLOCK"))
    : null;
  const replayMode = replayFrom !== null || replayTo !== null;

  if (replayMode) {
    if (
      !Number.isSafeInteger(replayFrom) ||
      !Number.isSafeInteger(replayTo) ||
      replayFrom <= 0 ||
      replayTo < replayFrom ||
      replayTo > latestBlock
    ) {
      throw new Error("Invalid BUYBOT replay block range.");
    }
  } else if (checkpoint >= latestBlock) {
    console.log(`Up to date at block ${latestBlock}.`);
    return;
  }

  const fromBlock: number = replayMode ? (replayFrom as number) : checkpoint + 1;
  const toBlock: number = replayMode
    ? (replayTo as number)
    : Math.min(latestBlock, fromBlock + BLOCK_WINDOW - 1);

  if (replayMode) {
    console.log(`REPLAY MODE: ${fromBlock}-${toBlock}; live checkpoint protected.`);
  }

  const targetsByAddress = new Map();

  for (const target of targets) {
    const list = targetsByAddress.get(target.address) || [];
    list.push(target);
    targetsByAddress.set(target.address, list);
  }

  let ekuboUsdPrices = new Map<string, number>();
  try {
    ekuboUsdPrices = await getEkuboUsdPrices();
  } catch (error) {
    console.warn("Ekubo USD price feed unavailable; quote-asset fallback feeds will be used:", error?.message || error);
  }

  const quotePrices = new Map<string, any>(
    [...ekuboUsdPrices.entries()].map(([address, price]) => [address, { price, liquidity: 0 }])
  );

  const prices = new Map<string, any>();
  const uniqueTargets = [...targetsByAddress.entries()].map(([address, entries]) => ({
    address,
    target: entries[0],
  }));
  const marketResults = await Promise.all(uniqueTargets.map(async ({ address }) => {
    try {
      return [address, await getDexScreenerMarketData(address)] as const;
    } catch (error) {
      console.warn(`DexScreener lookup failed for ${address}:`, error?.message || error);
      return [address, null] as const;
    }
  }));
  for (const [address, marketData] of marketResults) {
    if (marketData) prices.set(address, marketData);
  }

  const alerts = [];
  let retryForMissingQuotePrice = false;
  const blockTimes = new Map();

  let continuationToken;
  let pages = 0;

  do {
    const page = await provider.getEvents({
      address: CORE,
      from_block: { block_number: fromBlock },
      to_block: { block_number: toBlock },
      keys: [[SELECTOR]],
      chunk_size: 100,
      ...(continuationToken
        ? { continuation_token: continuationToken }
        : {}),
    });

    pages++;

    if (pages > 100) {
      throw new Error("Ekubo pagination safety limit exceeded.");
    }

    for (const event of page.events || []) {
      if (normalize(event.from_address) !== normalize(CORE)) {
        continue;
      }

      if (BigInt(event.keys?.[0] || "0") !== BigInt(SELECTOR)) {
        continue;
      }

      const data = event.data || [];
      if (data.length < 21) continue;

      const token0 = normalize(data[1]);
      const token1 = normalize(data[2]);


      let classification = null;

      for (const candidate of [token0, token1]) {
        const result = classifyEkuboSwap(data, candidate);

        if (
          result.type === "buy" &&
          targetsByAddress.has(result.tokenAddress)
        ) {
          classification = result;
          break;
        }
      }

      if (!classification) continue;

      const boughtAddress = classification.tokenAddress;
      const soldAddress = classification.spentAddress;
      const boughtRaw = classification.tokenRaw as bigint;
      const soldRaw = classification.spentRaw as bigint;

      const matchingTargets =
        targetsByAddress.get(boughtAddress) || [];
      let timestamp = blockTimes.get(event.block_number);

      if (!timestamp) {
        const block = await provider.getBlock(event.block_number);
        timestamp = Number(block.timestamp);

        if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
          throw new Error(
            `Invalid timestamp at block ${event.block_number}`
          );
        }

        blockTimes.set(event.block_number, timestamp);
      }

      // Price the asset actually spent, not the token received.
      let quotePrice = prices.get(soldAddress) || quotePrices.get(soldAddress) || null;
      const isNativeUsdcQuote = matchingTargets.some((target) =>
        normalize(target.launch?.quote_asset || "") === soldAddress &&
        String(target.launch?.quote_symbol || "").toUpperCase() === "USDC"
      );

      if (!quotePrice && soldAddress === STRK_ADDRESS) {
        quotePrice = await getHistoricalStrkPrice(timestamp);
        if (quotePrice) quotePrices.set(soldAddress, quotePrice);
      }

      if (!quotePrice && isNativeUsdcQuote) {
        quotePrice = { price: 1, liquidity: 0 };
        quotePrices.set(soldAddress, quotePrice);
      }

      // Never invent a USD value when no verified quote-asset price is available.
      if (!quotePrice) {
        if (soldAddress === STRK_ADDRESS || isNativeUsdcQuote) {
          retryForMissingQuotePrice = true;
        }
        continue;
      }

      const soldDecimals = await getAssetDecimals(soldAddress);
      const { eventIndex, receipt } = await getEventIndex(event);
      let transactionSender = null;
      try {
        const transaction = await provider.getTransaction(event.transaction_hash) as unknown as { sender_address?: string };
        transactionSender = transaction?.sender_address || null;
      } catch {
        // Receipt transfer-path analysis remains the conservative fallback.
      }
      const buyerAddress = identifyBuyerFromReceipt({
        receipt,
        tokenAddress: boughtAddress,
        tokenRaw: boughtRaw,
        transactionSender,
      });

      for (const target of matchingTargets) {
        const decimals = Number(target.token_decimals);

        if (
          !Number.isInteger(decimals) ||
          decimals < 0 ||
          decimals > 36
        ) {
          continue;
        }

        const usd = calculateUsd(
          soldRaw,
          soldDecimals,
          quotePrice.price
        );
        if (usd.scaled <= 0n) continue;

        const groupMinimum = minimumUsdScaled(
          target.group.min_buy_usd
        );

        const tokenMinimum = minimumUsdScaled(
          target.min_buy_usd
        );

        const requiredMinimum =
          groupMinimum > tokenMinimum
            ? groupMinimum
            : tokenMinimum;

        if (usd.scaled < requiredMinimum) {
          continue;
        }

        const holderSnapshot = buyerAddress
          ? await getHolderSnapshot(
              boughtAddress,
              buyerAddress,
              decimals,
              event.block_number
            )
          : null;

        // DexScreener is the sole source for token price, market cap and liquidity.
        // Missing DexScreener fields remain unavailable; no Ekubo/factory substitution.
        const marketData = prices.get(boughtAddress) || null;
        const tokenPrice = marketData?.price ?? null;
        const tokenPriceSource = tokenPrice ? "dexscreener" : "unavailable";
        const marketCapUsd = marketData?.marketCap ?? null;

        alerts.push({
          group_id: target.group_id,
          chain: "starknet",
          dex: "ekubo",
          token_address: boughtAddress,
          token_name: target.token_name,
          token_symbol: target.token_symbol,
          transaction_hash: `0x${BigInt(event.transaction_hash).toString(16)}`,
          event_index: eventIndex,
          block_number: event.block_number,
          block_timestamp: new Date(timestamp * 1000).toISOString(),
          buyer_address: buyerAddress,
          token_amount: boughtRaw.toString(),
          quote_token_address: soldAddress,
          quote_amount: soldRaw.toString(),
          buy_amount_usd: usd.formatted,
          token_price_usd: tokenPrice?.toString() ?? null,
          market_cap_usd: marketCapUsd?.toString() ?? null,
          liquidity_usd: marketData?.liquidity !== null && marketData?.liquidity !== undefined
            ? Number(marketData.liquidity).toFixed(8)
            : null,
          is_new_holder: holderSnapshot?.isNewHolder ?? false,
          payload: {
            buyer_note: buyerAddress
              ? "Buyer identified from the unique net recipient of matching token transfers in the transaction receipt."
              : "Buyer not identified: transaction receipt did not prove one unique recipient.",
            holder_balance: holderSnapshot?.balanceFormatted ?? null,
            holder_percentage: holderSnapshot?.percentage ?? null,
            holder_previous_balance: holderSnapshot?.previousBalanceFormatted ?? null,
            holder_previous_percentage: holderSnapshot?.previousPercentage ?? null,
            holder_added_balance: holderSnapshot?.addedBalanceFormatted ?? null,
            holder_added_percentage: holderSnapshot?.addedPercentage ?? null,
            holder_status_note: holderSnapshot?.statusNote ?? "Holder status could not be verified.",
            token_decimals: decimals,
            market_cap_usd: marketCapUsd?.toString() ?? null,
            token_price_source: tokenPriceSource,
            liquidity_source: marketData?.liquidity !== null && marketData?.liquidity !== undefined ? "dexscreener" : "unavailable",
            quote_amount_note: "Quote amount is stored in raw token units.",
            quote_token_decimals: soldDecimals,
            quote_token_price_usd: quotePrice.price,
          },
          delivery_status: "pending",
        });
      }
    }

    continuationToken = page.continuation_token || undefined;
  } while (continuationToken);

  // Confirm ownership before saving the checkpoint.
  await assertLeaseOwned();

  // Save alerts before advancing the checkpoint.
  for (let i = 0; i < alerts.length; i += 100) {
    await assertLeaseOwned();

    await db("buybot_alerts", {
      method: "POST",
      headers: {
        Prefer: "resolution=ignore-duplicates,return=minimal",
      },
      body: JSON.stringify(alerts.slice(i, i + 100)),
    });
  }

  if (!replayMode) {
    if (retryForMissingQuotePrice) {
      console.warn("At least one monitored STRK/USDC buy had no verified quote USD price; holding the scanner checkpoint so it can be retried.");
    } else {
      await saveCheckpoint(toBlock);
    }
  } else {
    console.log("Replay completed. Live checkpoint unchanged.");
  }

  console.log(
    `Scanned ${fromBlock}-${toBlock}. Saved ${alerts.length} BUY alerts.`
  );
}


export async function runBuybotScan() {
  try {
    await runWithLease();
  } catch (error) {
    try {
      await db(
        `buybot_monitor_state?adapter_id=eq.${encodeURIComponent(ADAPTER)}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            last_error: String(error?.message || error).slice(0, 500),
            updated_at: new Date().toISOString(),
          }),
        }
      );
    } catch (stateError) {
      console.error("Could not persist scanner error:", stateError);
    }
    throw error;
  }
}
