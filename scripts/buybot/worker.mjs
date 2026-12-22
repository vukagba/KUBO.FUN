import { RpcProvider } from "starknet";
import { classifyEkuboSwap } from "./ekubo-event.mjs";
import { identifyBuyerFromReceipt } from "./buyer.mjs";
import { calculateUsd, minimumUsdScaled } from "./money.mjs";
import { randomUUID } from "node:crypto";
import { createLeaseManager } from "./lease.mjs";

const RPC_URL =
  process.env.STARKNET_RPC_URL ||
  "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

const CORE =
  "0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b";

const SELECTOR =
  "0x157717768aca88da4ac4279765f09f4d0151823d573537fbbeb950cdbd9a870";

const ADAPTER = "starknet:ekubo:swapped:v1";
const STRK_ADDRESS = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const BLOCK_WINDOW = 200;

const provider = new RpcProvider({ nodeUrl: RPC_URL });

const LEASE_OWNER = randomUUID();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY;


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








async function db(path, options = {}) {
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
    return Buffer.from(hex, "hex").toString("utf8").replace(/\0/g, "").trim();
  } catch {
    return "";
  }
}

async function readTokenString(address, entrypoint) {
  const result = await provider.callContract({
    contractAddress: address,
    entrypoint,
    calldata: [],
  });
  return decodeShortString(result?.[0]);
}

async function getTargets() {
  const [groups, tokens, launches] = await Promise.all([
    db("buybot_groups?select=id,telegram_chat_id,min_buy_usd&enabled=eq.true"),
    db("buybot_monitored_tokens?select=id,group_id,chain,dex,token_address,token_name,token_symbol,token_decimals,min_buy_usd&enabled=eq.true&chain=eq.starknet&dex=eq.ekubo"),
    db("kubo_factory_launches?select=token_address,token_supply_raw,token_decimals,token_name,token_symbol,name,symbol,current_price_usd,current_price_quote,quote_usd_price,price_updated_at,event_payload&limit=10000"),
  ]);

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const launchMap = new Map(
    launches.map((launch) => [normalize(launch.token_address), launch])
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
    const [chainName, chainSymbol] = await Promise.all([
      readTokenString(target.address, "name").catch(() => ""),
      readTokenString(target.address, "symbol").catch(() => ""),
    ]);
    const savedName = target.token_name && !/^starknet token$/i.test(target.token_name)
      ? target.token_name
      : null;
    const savedSymbol = target.token_symbol && !/^token$/i.test(target.token_symbol)
      ? target.token_symbol
      : null;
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

async function getPrices(addresses) {
  const prices = new Map();
  const unique = [...new Set(addresses)];

  for (let i = 0; i < unique.length; i += 30) {
    const batch = unique.slice(i, i + 30);
    const url =
      "https://api.dexscreener.com/tokens/v1/starknet/" +
      batch.map(encodeURIComponent).join(",");

    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) continue;

    const pairs = await response.json();
    const liquidityByAddress = new Map();

    for (const pair of Array.isArray(pairs) ? pairs : []) {
      if (pair.chainId?.toLowerCase() !== "starknet") continue;

      const base = normalize(pair.baseToken?.address || "");
      const quote = normalize(pair.quoteToken?.address || "");
      const basePrice = Number(pair.priceUsd);
      const priceNative = Number(pair.priceNative);
      const liquidity = Number(pair.liquidity?.usd || 0);

      if (
        !Number.isFinite(basePrice) ||
        basePrice <= 0 ||
        !Number.isFinite(liquidity) ||
        liquidity < 0
      ) {
        continue;
      }

      const candidates = [{ address: base, price: basePrice }];

      // DexScreener's priceUsd is the base-token price.
      // Derive the quote-token price from base USD / base-in-quote.
      if (
        quote &&
        Number.isFinite(priceNative) &&
        priceNative > 0
      ) {
        candidates.push({
          address: quote,
          price: basePrice / priceNative,
        });
      }

      for (const candidate of candidates) {
        if (!candidate.address || !Number.isFinite(candidate.price) ||
            candidate.price <= 0) {
          continue;
        }

        if (!unique.includes(candidate.address)) continue;

        if (
          liquidity >=
          (liquidityByAddress.get(candidate.address) ?? -1)
        ) {
          liquidityByAddress.set(candidate.address, liquidity);
          prices.set(candidate.address, {
            price: candidate.price,
            liquidity,
          });
        }
      }
    }
  }

  return prices;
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
  );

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

async function runWithLease() {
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
  const checkpoint = await getCheckpoint(latestBlock);

  const replayFrom = process.env.BUYBOT_REPLAY_FROM_BLOCK
    ? Number(process.env.BUYBOT_REPLAY_FROM_BLOCK)
    : null;
  const replayTo = process.env.BUYBOT_REPLAY_TO_BLOCK
    ? Number(process.env.BUYBOT_REPLAY_TO_BLOCK)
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

  const fromBlock = replayMode ? replayFrom : checkpoint + 1;
  const toBlock = replayMode
    ? replayTo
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

  const prices = await getPrices([...targetsByAddress.keys()]);
  const quotePrices = new Map();
  const alerts = [];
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
      const boughtRaw = classification.tokenRaw;
      const soldRaw = classification.spentRaw;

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
      let quotePrice = prices.get(soldAddress) || quotePrices.get(soldAddress);

      if (!quotePrice) {
        const fetched = await getPrices([soldAddress]);
        quotePrice = fetched.get(soldAddress) || null;
        if (quotePrice) quotePrices.set(soldAddress, quotePrice);
      }

      if (!quotePrice && soldAddress === STRK_ADDRESS) {
        quotePrice = await getHistoricalStrkPrice(timestamp);
        if (quotePrice) quotePrices.set(soldAddress, quotePrice);
      }

      // Never invent a USD value when no verified price is available.
      if (!quotePrice) continue;

      const soldDecimals = await getAssetDecimals(soldAddress);
      const { eventIndex, receipt } = await getEventIndex(event);
      let transactionSender = null;
      try {
        const transaction = await provider.getTransaction(event.transaction_hash);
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

        // If DexScreener has not indexed a new Kubofun token yet, use the
        // verified execution price of this BUY (USD spent / tokens received).
        const receivedAmount = Number(formatRawUnits(boughtRaw, decimals));
        const executionPrice = receivedAmount > 0
          ? usd.amount / receivedAmount
          : null;
        const indexedTokenPrice = prices.get(boughtAddress)?.price ?? null;
        const tokenPrice =
          indexedTokenPrice ??
          (Number.isFinite(executionPrice) && executionPrice > 0
            ? executionPrice
            : null);
        const tokenPriceSource = indexedTokenPrice
          ? "dexscreener"
          : tokenPrice
            ? "buy_execution"
            : "unavailable";

        // Prefer the exact string stored in the factory event payload.
        // The database numeric column may be returned as a JS number and lose
        // integer precision for large token supplies.
        let supplyForMarketCap =
          holderSnapshot?.supplyRaw ||
          target.launch?.event_payload?.tokenSupply ||
          (target.launch?.token_supply_raw !== null &&
           target.launch?.token_supply_raw !== undefined
            ? String(target.launch.token_supply_raw)
            : null);
        if (!supplyForMarketCap) {
          try {
            supplyForMarketCap = (await readU256(
              boughtAddress,
              "total_supply",
              [],
              event.block_number
            )).toString();
          } catch {
            supplyForMarketCap = null;
          }
        }

        let marketCapUsd = null;
        if (tokenPrice && supplyForMarketCap) {
          try {
            marketCapUsd = calculateUsd(
              BigInt(supplyForMarketCap),
              decimals,
              tokenPrice
            ).formatted;
          } catch {
            marketCapUsd = null;
          }
        }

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
          market_cap_usd: marketCapUsd,
          liquidity_usd: prices.get(boughtAddress)?.liquidity?.toFixed(8) ?? null,
          is_new_holder: holderSnapshot?.isNewHolder ?? false,
          payload: {
            buyer_note: buyerAddress
              ? "Buyer identified from the unique net recipient of matching token transfers in the transaction receipt."
              : "Buyer not identified: transaction receipt did not prove one unique recipient.",
            holder_balance: holderSnapshot?.balanceFormatted ?? null,
            holder_percentage: holderSnapshot?.percentage ?? null,
            holder_status_note: holderSnapshot?.statusNote ?? "Holder status could not be verified.",
            market_cap_usd: marketCapUsd,
            token_price_source: tokenPriceSource,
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
    await saveCheckpoint(toBlock);
  } else {
    console.log("Replay completed. Live checkpoint unchanged.");
  }

  console.log(
    `Scanned ${fromBlock}-${toBlock}. Saved ${alerts.length} BUY alerts.`
  );
}

async function main() {
  console.log("Kubofun BuyBot Ekubo scanner started.");

  if (process.env.BUYBOT_REPLAY_ONCE === "1") {
    await runWithLease();
    return;
  }

  while (true) {
    try {
      await runWithLease();
    } catch (error) {
      console.error("BuyBot scan failed:", error);
      // Do not advance the checkpoint after a failed scan.
    }

    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Number(process.env.BUYBOT_POLL_INTERVAL_MS || 15000)
      )
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
