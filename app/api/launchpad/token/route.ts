import { RpcProvider, hash } from "starknet";
import { connection, NextResponse } from "next/server";

const RPC_URL = "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

const LEGACY_FACTORY = "0x0543c0ed48dd86a9da4cc9936650766e65d5e95c1f01914ee8182d8728784b5b";
const FACTORIES = Array.from(new Set([
  ...(process.env.STARKNET_FACTORY_ADDRESSES || "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean),
  LEGACY_FACTORY,
]));

const FACTORY_START_BLOCK = 19401650;

async function getStrkUsdPrice(): Promise<number | null> {
  // Use DefiLlama's CoinGecko-mapped STRK price as the primary source.
  // Ekubo's token-list response does not reliably expose the STRK USD field.
  const sources = [
    {
      url: "https://coins.llama.fi/prices/current/coingecko:starknet",
      read: (data: any) => data?.coins?.["coingecko:starknet"]?.price,
    },
    {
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
      if (Number.isFinite(price) && price > 0) return price;
    } catch (error) {
      console.warn("STRK/USD price source failed:", source.url, error);
    }
  }

  console.error("No STRK/USD price source returned a valid price.");
  return null;
}

function readU256(low: string, high: string) {
  return (BigInt(low) + (BigInt(high) << 128n)).toString();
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

async function getTokenMetadata(address: string) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    return {
      logoUrl: null,
      bannerUrl: null,
      galleryUrls: [],
    };
  }

  try {
    const params = new URLSearchParams({
      token_address: `eq.${address.toLowerCase()}`,
      select: "logo_url,banner_url,gallery_urls",
      limit: "1",
    });

    const response = await fetch(
      `${supabaseUrl}/rest/v1/token_metadata?${params.toString()}`,
      {
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
        },
        cache: "no-store",
      }
    );

    if (!response.ok) {
      console.error("Token metadata lookup failed:", await response.text());
      return {
        logoUrl: null,
        bannerUrl: null,
        galleryUrls: [],
      };
    }

    const rows = await response.json();
    const row = Array.isArray(rows) ? rows[0] : null;

    return {
      logoUrl: row?.logo_url ?? null,
      bannerUrl: row?.banner_url ?? null,
      galleryUrls: Array.isArray(row?.gallery_urls)
        ? row.gallery_urls
        : [],
    };
  } catch (error) {
    console.error("Token metadata lookup error:", error);

    return {
      logoUrl: null,
      bannerUrl: null,
      galleryUrls: [],
    };
  }
}

export async function GET(request: Request) {
  await connection();

  try {
    const address = new URL(request.url).searchParams.get("address");

    if (!address || !/^0x[0-9a-fA-F]+$/.test(address)) {
      return NextResponse.json(
        { success: false, error: "Invalid token address." },
        { status: 400 }
      );
    }

    const provider = new RpcProvider({ nodeUrl: RPC_URL });

const selector = hash.getSelectorFromName("TokenLaunched");
    let launch: any = null;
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
  
          const tokenAddress = `0x${BigInt(event.data[0]).toString(16)}`;
  
          if (tokenAddress.toLowerCase() === address.toLowerCase()) {
            launch = {
              token: tokenAddress,
              sale: `0x${BigInt(event.data[1]).toString(16)}`,
              creator: `0x${BigInt(event.keys[2]).toString(16)}`,
              totalSupply: readU256(event.data[2], event.data[3]),
              launchFeeStrk: readU256(event.data[4], event.data[5]),
              blockNumber: event.block_number,
            };
            break;
          }
        }
  
        if (launch) break;
        continuationToken = page.continuation_token;
      } while (continuationToken);
      if (launch) break;
    }

    if (!launch) {
      return NextResponse.json(
        { success: false, error: "Token was not launched by this factory." },
        { status: 404 }
      );
    }

    const [
      nameResult,
      symbolResult,
      decimalsResult,
      supplyResult,
      reserves,
      fees,
      metadata,
    ] = await Promise.all([
      provider.callContract({
        contractAddress: address,
        entrypoint: "name",
        calldata: [],
      }),
      provider.callContract({
        contractAddress: address,
        entrypoint: "symbol",
        calldata: [],
      }),
      provider.callContract({
        contractAddress: address,
        entrypoint: "decimals",
        calldata: [],
      }),
      provider.callContract({
        contractAddress: address,
        entrypoint: "total_supply",
        calldata: [],
      }),
      provider.callContract({
        contractAddress: launch.sale,
        entrypoint: "get_reserves",
        calldata: [],
      }),
      provider.callContract({
        contractAddress: launch.sale,
        entrypoint: "get_fees",
        calldata: [],
      }),
      getTokenMetadata(address),
    ]);

    const decimals = Number(BigInt(decimalsResult[0]));
    const totalSupplyRaw = readU256(supplyResult[0], supplyResult[1]);

    const virtualTokenReserveRaw = readU256(reserves[0], reserves[1]);
    const virtualStrkReserveRaw = readU256(reserves[2], reserves[3]);
    const realStrkReserveRaw = readU256(reserves[4], reserves[5]);

    const buyFeeBps = Number(BigInt(readU256(fees[0], fees[1])));
    const sellFeeBps = Number(BigInt(readU256(fees[2], fees[3])));

    const virtualTokenReserve =
      Number(BigInt(virtualTokenReserveRaw)) / 10 ** decimals;

    const virtualStrkReserve =
      Number(BigInt(virtualStrkReserveRaw)) / 1e18;

    const totalSupply =
      Number(BigInt(totalSupplyRaw)) / 10 ** decimals;

    const priceSTRK =
      virtualTokenReserve > 0
        ? virtualStrkReserve / virtualTokenReserve
        : null;

    const marketCapSTRK =
      priceSTRK !== null ? priceSTRK * totalSupply : null;
    const strkUsdPrice = await getStrkUsdPrice();
    const priceUSD = priceSTRK !== null && strkUsdPrice !== null
      ? priceSTRK * strkUsdPrice
      : null;
    const fdvUSD = marketCapSTRK !== null && strkUsdPrice !== null
      ? marketCapSTRK * strkUsdPrice
      : null;

    return NextResponse.json({
      success: true,
      source: "Starknet Mainnet",
      token: {
        address,
        name: decodeByteArray(nameResult),
        symbol: decodeByteArray(symbolResult),
        decimals,
        totalSupplyRaw,
        totalSupply,
      },
      launch,
      metadata,
      curve: {
        virtualTokenReserveRaw,
        virtualStrkReserveRaw,
        realStrkReserveRaw,
        virtualTokenReserve,
        virtualStrkReserve,
        realStrkReserve: Number(BigInt(realStrkReserveRaw)) / 1e18,
        priceSTRK,
        marketCapSTRK,
        fdvSTRK: marketCapSTRK,
        strkUsdPrice,
        priceUSD,
        marketCapUSD: fdvUSD,
        fdvUSD,
        buyFeeBps,
        sellFeeBps,
      },
    });
  } catch (error) {
    console.error("Launchpad token data error:", error);

    return NextResponse.json(
      { success: false, error: "Could not retrieve on-chain token data." },
      { status: 500 }
    );
  }
}
