import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";

const MAINNET_CHAIN_ID = "23448594291968334";
const STRK_DECIMALS = 18;
const USDC_DECIMALS = 6;

async function getJson(url: string, stage: string) {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`${stage} returned HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    throw new Error(
      `${stage} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function normalizeAddress(address: string) {
  return `0x${BigInt(address).toString(16)}`;
}

export async function GET(request: Request) {
  try {
    if (process.env.NEXT_PUBLIC_STARKNET_NETWORK === "sepolia") {
      return Response.json(
        { success: false, error: "Ekubo's public market-data API is currently configured for Starknet Mainnet only." },
        { status: 503 },
      );
    }

    const { searchParams } = new URL(request.url);
    const address = searchParams.get("address");
    const requestedQuote = searchParams.get("quoteAsset")?.toUpperCase() ?? "STRK";
    if (!address || !/^0x[0-9a-fA-F]+$/.test(address)) {
      return Response.json({ success: false, error: "A valid token address is required." }, { status: 400 });
    }
    if (requestedQuote !== "STRK" && requestedQuote !== "USDC") {
      return Response.json({ success: false, error: "Only STRK and native USDC are supported quote assets." }, { status: 400 });
    }

    const quoteSymbol = requestedQuote as "STRK" | "USDC";
    const quoteAddress = quoteSymbol === "STRK"
      ? KUBO_CHAIN_CONFIG.mainnet.strk
      : KUBO_CHAIN_CONFIG.mainnet.usdc;
    const quoteDecimals = quoteSymbol === "STRK" ? STRK_DECIMALS : USDC_DECIMALS;

    const token = await getJson(
      `https://prod-api.ekubo.org/tokens/${MAINNET_CHAIN_ID}/${address}`,
      "Token metadata request",
    );
    if (!Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255) {
      throw new Error("Token decimals are unavailable or invalid.");
    }

    const oneToken = (10n ** BigInt(token.decimals)).toString();
    const quote = await getJson(
      `https://prod-api-quoter.ekubo.org/${MAINNET_CHAIN_ID}/${oneToken}/${address}/${quoteAddress}`,
      "Ekubo quote request",
    );
    if (!quote.total_calculated || BigInt(quote.total_calculated) <= 0n) {
      throw new Error(`Ekubo returned no executable ${quoteSymbol} quote for this token.`);
    }

    const quoteAmount = Number(BigInt(quote.total_calculated)) / 10 ** quoteDecimals;
    let quoteUsdPrice: number | null = null;
    if (quoteSymbol === "USDC") {
      quoteUsdPrice = 1;
    } else {
      const prices = await getJson(
        `https://prod-api.ekubo.org/tokens/prices?chainId=${MAINNET_CHAIN_ID}`,
        "STRK USD price request",
      );
      const strkEntry = Object.entries(prices).find(
        ([key]) => normalizeAddress(key) === normalizeAddress(quoteAddress),
      );
      quoteUsdPrice = strkEntry && Number(strkEntry[1]) > 0 ? Number(strkEntry[1]) : null;
    }

    const estimatedUsdPrice = quoteUsdPrice === null ? null : quoteAmount * quoteUsdPrice;
    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      source: "Ekubo Quoter",
      token: {
        name: token.name,
        symbol: token.symbol,
        address: token.address,
        decimals: token.decimals,
      },
      quote: {
        inputAmount: 1,
        outputAmountQuote: quoteAmount,
        quoteSymbol,
        quoteUsdPrice,
        outputAmountSTRK: quoteSymbol === "STRK" ? quoteAmount : null,
        strkUsdPrice: quoteSymbol === "STRK" ? quoteUsdPrice : null,
        estimatedUsdPrice,
        priceImpact: quote.price_impact ?? null,
        blockNumber: quote.block_number,
        routeFound: Array.isArray(quote.splits) ? quote.splits.length > 0 : true,
      },
      warning:
        quote.price_impact != null && quote.price_impact > 0.05
          ? "High price impact. Estimated price may be unreliable."
          : null,
    });
  } catch (error) {
    return Response.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unable to calculate token market price.",
      },
      { status: 500 },
    );
  }
}
