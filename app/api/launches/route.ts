import { RpcProvider, hash } from "starknet";
import { NextResponse } from "next/server";

const LEGACY_FACTORY = "0x0543c0ed48dd86a9da4cc9936650766e65d5e95c1f01914ee8182d8728784b5b";
const FACTORIES = Array.from(new Set([
  ...(process.env.STARKNET_FACTORY_ADDRESSES || "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean),
  LEGACY_FACTORY,
]));
const FACTORY_START_BLOCK = 19401650;
const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

// Serialize Starknet contract reads and retry provider rate limits.
let rpcQueue: Promise<void> = Promise.resolve();
let lastRpcCallAt = 0;

async function pacedCallContract(
  provider: RpcProvider,
  call: { contractAddress: string; entrypoint: string; calldata: string[] },
) {
  const run = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const spacing = Math.max(0, 700 - (Date.now() - lastRpcCallAt));
      if (spacing > 0) await new Promise((resolve) => setTimeout(resolve, spacing));

      lastRpcCallAt = Date.now();

      try {
        return await provider.callContract(call);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const rateLimited = /-32007|too many requests|method requested busy/i.test(message);

        if (!rateLimited || attempt === 4) throw error;

        const delay = 1200 * Math.pow(2, attempt);
        console.warn(
          `Starknet RPC rate limit; retrying ${call.entrypoint} in ${delay}ms (attempt ${attempt + 1}/5).`
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw new Error(`Starknet RPC retries exhausted for ${call.entrypoint}`);
  };

  const result = rpcQueue.then(run, run);
  rpcQueue = result.then(() => undefined, () => undefined);
  return result;
}


function asHex(value: string) {
  return `0x${BigInt(value).toString(16)}`;
}

function readU256(low: string, high: string) {
  return (
    BigInt(low) + (BigInt(high) << 128n)
  ).toString();
}

function decodeByteArray(data: string[]) {
  if (data.length < 3) return "";

  const fullWords = Number(BigInt(data[0]));
  let result = "";

  for (let i = 0; i < fullWords; i++) {
    result += Buffer.from(
      BigInt(data[i + 1]).toString(16).padStart(64, "0"),
      "hex"
    ).toString("utf8");
  }

  const pendingWord = BigInt(data[fullWords + 1] ?? "0");
  const pendingLength = Number(BigInt(data[fullWords + 2] ?? "0"));

  if (pendingLength > 0) {
    result += Buffer.from(
      pendingWord.toString(16).padStart(pendingLength * 2, "0"),
      "hex"
    ).toString("utf8");
  }

  return result;
}

const PRAGMA_ORACLE = "0x2a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b";
// Pragma feed IDs are the felt252 encoding of the uppercase pair ticker.
const PRAGMA_STRK_USD_FEED = "0x5354524b2f555344";
const MAX_ORACLE_AGE_SECONDS = 10 * 60;

async function getStrkUsdPrice(provider: RpcProvider): Promise<{ price: number; source: string } | null> {
  // Prefer the on-chain Pragma median. The response is serialized as:
  // price, decimals, last_updated_timestamp, num_sources_aggregated, expiration_timestamp.
  try {
    const result = await pacedCallContract(provider, {
      contractAddress: PRAGMA_ORACLE,
      entrypoint: "get_data_median",
      // DataType::SpotEntry is enum variant 0, followed by the STRK/USD feed ID.
      calldata: ["0x0", PRAGMA_STRK_USD_FEED],
    });
    const rawPrice = BigInt(result[0] ?? "0");
    const decimals = Number(BigInt(result[1] ?? "0"));
    const updatedAt = Number(BigInt(result[2] ?? "0"));
    const sources = Number(BigInt(result[3] ?? "0"));
    const now = Math.floor(Date.now() / 1000);
    const age = now - updatedAt;

    if (
      rawPrice > 0n &&
      Number.isInteger(decimals) && decimals >= 0 && decimals <= 18 &&
      updatedAt > 0 && age >= 0 && age <= MAX_ORACLE_AGE_SECONDS &&
      Number.isInteger(sources) && sources > 0
    ) {
      const price = Number(rawPrice) / Math.pow(10, decimals);
      if (Number.isFinite(price) && price > 0) {
        return { price, source: `Pragma on-chain median (${sources} sources; ${age}s old)` };
      }
    }
    console.warn("Pragma STRK/USD response was stale or invalid; trying independent fallbacks.", {
      updatedAt, age, sources, decimals,
    });
  } catch (error) {
    console.warn("Pragma STRK/USD oracle read failed; trying independent fallbacks:", error);
  }

  // Independent fallbacks keep portfolio valuation available during oracle outages.
  const sources = [
    {
      name: "DefiLlama",
      url: "https://coins.llama.fi/prices/current/coingecko:starknet",
      read: (data: any) => data?.coins?.["coingecko:starknet"]?.price,
    },
    {
      name: "CoinGecko",
      url: "https://api.coingecko.com/api/v3/simple/price?ids=starknet&vs_currencies=usd",
      read: (data: any) => data?.starknet?.usd,
    },
  ];

  for (const source of sources) {
    try {
      const response = await fetch(source.url, {
        next: { revalidate: 60 },
        headers: { accept: "application/json" },
      });
      if (!response.ok) continue;
      const data = await response.json();
      const price = Number(source.read(data));
      if (Number.isFinite(price) && price > 0) {
        return { price, source: `${source.name} fallback` };
      }
    } catch (error) {
      console.warn(`STRK/USD ${source.name} fallback failed:`, error);
    }
  }

  console.error("No fresh Pragma or fallback STRK/USD price source returned a valid price.");
  return null;
}

export async function GET(request: Request) {
  // Reading the incoming request makes this route request-time only. Launch data
  // depends on live Starknet RPC and Supabase metadata and must not run at build prerender.
  const requestUrl = new URL(request.url);
  void requestUrl;

  try {
    const provider = new RpcProvider({ nodeUrl: RPC_URL });
    const selector = hash.getSelectorFromName("TokenLaunched");

    const launches: any[] = [];
    for (const factory of FACTORIES) {
      let continuationToken: string | undefined;
  
      do {
        const page: any = await provider.getEvents({
          address: factory,
          from_block: { block_number: FACTORY_START_BLOCK },
          to_block: "latest",
          keys: [[selector]],
          chunk_size: 1000,
          continuation_token: continuationToken,
        });
  
        for (const event of page.events ?? []) {
          if (event.keys.length < 3 || event.data.length < 6) continue;
  
          const token = asHex(event.data[0]);
          const sale = asHex(event.data[1]);
  
          let name = "Unknown token";
          let symbol = "UNKNOWN";
          let decimals = 18;
  
          try {
            const nameResult = await pacedCallContract(provider, {
              contractAddress: token,
              entrypoint: "name",
              calldata: [],
            });
            const symbolResult = await pacedCallContract(provider, {
              contractAddress: token,
              entrypoint: "symbol",
              calldata: [],
            });
            const decimalsResult = await pacedCallContract(provider, {
              contractAddress: token,
              entrypoint: "decimals",
              calldata: [],
            });
  
            name = decodeByteArray(nameResult) || name;
            symbol = decodeByteArray(symbolResult) || symbol;
            decimals = Number(BigInt(decimalsResult[0]));
          } catch (metadataError) {
            console.warn("Could not read launched token metadata:", token, metadataError);
          }
  
          launches.push({
            launchId: asHex(event.keys[1]),
            creator: asHex(event.keys[2]),
            token,
            sale,
            name,
            symbol,
            decimals,
            totalSupply: readU256(event.data[2], event.data[3]),
            launchFeeStrk: readU256(event.data[4], event.data[5]),
            blockNumber: event.block_number,
            transactionHash: event.transaction_hash,
            source: "Our Launchpad",
          });
        }
  
        continuationToken = page.continuation_token;
      } while (continuationToken);
    }

    // Read each launch's live bonding-curve reserves directly from Starknet.
    // The token/STRK quote is first-party; DefiLlama with CoinGecko fallback converts STRK into USD.
    const strkUsdQuote = await getStrkUsdPrice(provider);
    const strkUsdPrice = strkUsdQuote?.price ?? null;
    for (const launch of launches) {
      try {
          const reserves = await pacedCallContract(provider, {
            contractAddress: launch.sale,
            entrypoint: "get_reserves",
            calldata: [],
          });
          const supplyResult = await pacedCallContract(provider, {
            contractAddress: launch.token,
            entrypoint: "total_supply",
            calldata: [],
          });
          launch.launchEventTotalSupply = launch.totalSupply;
          launch.totalSupply = readU256(supplyResult[0], supplyResult[1]);

          const virtualTokenRaw = BigInt(readU256(reserves[0], reserves[1]));
          const virtualStrkRaw = BigInt(readU256(reserves[2], reserves[3]));
          const realStrkRaw = BigInt(readU256(reserves[4], reserves[5]));
          const decimals = Number(launch.decimals ?? 18);
          const virtualToken = Number(virtualTokenRaw) / Math.pow(10, decimals);
          const virtualStrk = Number(virtualStrkRaw) / 1e18;
          const realStrk = Number(realStrkRaw) / 1e18;
          const supply = Number(BigInt(launch.totalSupply)) / Math.pow(10, decimals);
          const priceStrk = virtualToken > 0 ? virtualStrk / virtualToken : null;
          if (priceStrk == null || !Number.isFinite(priceStrk) || priceStrk <= 0) continue;

          const marketCapStrk = priceStrk * supply;
          const priceUsd = strkUsdPrice == null ? null : priceStrk * strkUsdPrice;
          launch.price_strk = priceStrk;
          launch.market_cap_strk = marketCapStrk;
          launch.liquidity_strk = realStrk;
          launch.usd_price = priceUsd;
          launch.price_usd = priceUsd;
          launch.fdv_usd = priceUsd == null ? null : marketCapStrk * strkUsdPrice!;
          launch.market_cap_usd = launch.fdv_usd;
          launch.liquidityUsd = strkUsdPrice == null ? null : realStrk * strkUsdPrice;
          launch.price_source = "StarkSwap Launchpad on-chain bonding-curve reserves";
          launch.usd_conversion_source = strkUsdQuote?.source ?? null;
          launch.price_status = priceUsd != null ? "priced" : "strk_usd_unavailable";
          launch.price_error = null;
        } catch (reserveError) {
          launch.price_status = "reserve_read_failed";
          launch.price_error = reserveError instanceof Error ? reserveError.message : String(reserveError);
          console.warn("Could not read live launch reserves:", launch.token, reserveError);
        }
    }

    launches.reverse();

    // Attach images saved for each Factory-launched token.
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (supabaseUrl && supabaseKey && launches.length > 0) {
      try {
        const addresses = launches.map((item) => item.token.toLowerCase());
        const params = new URLSearchParams();
        params.set("select", "token_address,logo_url,banner_url,gallery_urls");
        params.set("token_address", `in.(${addresses.join(",")})`);

        const metadataResponse = await fetch(
          `${supabaseUrl}/rest/v1/token_metadata?${params.toString()}`,
          {
            headers: {
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
            },
            cache: "no-store",
          }
        );

        if (metadataResponse.ok) {
          const rows = await metadataResponse.json();
          const metadataByAddress = new Map(
            rows.map((row: any) => [row.token_address.toLowerCase(), row])
          );

          for (const launch of launches) {
            const metadata: any = metadataByAddress.get(launch.token.toLowerCase());
            launch.logoUrl = metadata?.logo_url ?? null;
            launch.bannerUrl = metadata?.banner_url ?? null;
            launch.galleryUrls = metadata?.gallery_urls ?? [];
          }
        }
      } catch (metadataError) {
        console.warn("Could not attach launch images:", metadataError);
      }
    }

    return NextResponse.json({
      success: true,
      factories: FACTORIES,
      count: launches.length,
      strk_usd_price: strkUsdPrice,
      strk_usd_source: strkUsdQuote?.source ?? null,
      strk_usd_available: strkUsdPrice != null,
      launches,
    });
  } catch (error) {
    console.error("Launch indexer error:", error);

    const detail = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        success: false,
        error: "Could not retrieve launches from our confirmed Factory.",
        ...(process.env.NODE_ENV !== "production" ? { detail } : {}),
      },
      { status: 500 }
    );
  }
}
