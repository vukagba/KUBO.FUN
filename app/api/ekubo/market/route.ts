
const CHAIN_ID = "23448594291968334";

const STRK_ADDRESS =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

const STRK_DECIMALS = 18;

async function getJson(url: string, stage: string) {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      throw new Error(`${stage} returned HTTP ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    throw new Error(
      `${stage} failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

function normalizeAddress(address: string) {
  return "0x" + address.slice(2).replace(/^0+/, "").toLowerCase();
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const address = searchParams.get("address");

    if (!address || !/^0x[0-9a-fA-F]+$/.test(address)) {
      return Response.json(
        { success: false, error: "A valid token address is required." },
        { status: 400 }
      );
    }

    const token = await getJson(
      `https://prod-api.ekubo.org/tokens/${CHAIN_ID}/${address}`,
      "Token metadata request"
    );

    if (
      !Number.isInteger(token.decimals) ||
      token.decimals < 0 ||
      token.decimals > 255
    ) {
      throw new Error("Token decimals are unavailable or invalid.");
    }

    const oneToken = (
      BigInt(10) ** BigInt(token.decimals)
    ).toString();

    const quote = await getJson(
      `https://prod-api-quoter.ekubo.org/${CHAIN_ID}/${oneToken}/${address}/${STRK_ADDRESS}`,
      "Ekubo quote request"
    );

    if (!quote.total_calculated || BigInt(quote.total_calculated) <= BigInt(0)) {
      throw new Error("Ekubo returned an invalid quote.");
    }

    const strkAmount =
      Number(BigInt(quote.total_calculated)) /
      Math.pow(10, STRK_DECIMALS);

    const prices = await getJson(
      `https://prod-api.ekubo.org/tokens/prices?chainId=${CHAIN_ID}`,
      "STRK USD price request"
    );

    const strkEntry = Object.entries(prices).find(
      ([key]) =>
        normalizeAddress(key) === normalizeAddress(STRK_ADDRESS)
    );

    const strkUsdPrice =
      strkEntry && Number(strkEntry[1]) > 0
        ? Number(strkEntry[1])
        : null;

    const estimatedUsdPrice =
      strkUsdPrice !== null
        ? strkAmount * strkUsdPrice
        : null;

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
        outputAmountSTRK: strkAmount,
        strkUsdPrice,
        estimatedUsdPrice,
        priceImpact: quote.price_impact ?? null,
        blockNumber: quote.block_number,
        routeFound: Array.isArray(quote.splits)
          ? quote.splits.length > 0
          : true,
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
        error:
          error instanceof Error
            ? error.message
            : "Unable to calculate token market price.",
      },
      { status: 500 }
    );
  }
}
