
const CHAIN_ID = "23448594291968334";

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

    const response = await fetch(
      `https://prod-api.ekubo.org/overview/pairs?chainId=${CHAIN_ID}&minTvlUsd=0`,
      { cache: "no-store" }
    );

    if (!response.ok) {
      throw new Error("Unable to retrieve Ekubo pair data.");
    }

    const data = await response.json();

    const pairs = Array.isArray(data.topPairs)
      ? data.topPairs
      : [];

    const matchingPairs = pairs.filter((pair: any) => {
      return (
        pair.token0?.toLowerCase() === address.toLowerCase() ||
        pair.token1?.toLowerCase() === address.toLowerCase()
      );
    });

    return Response.json({
      success: true,
      network: "Starknet Mainnet",
      source: "Ekubo",
      searchedAddress: address,
      totalPairsChecked: pairs.length,
      matchingPairCount: matchingPairs.length,
      pairs: matchingPairs,
    });
  } catch (error) {
    return Response.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unable to search Ekubo pools.",
      },
      { status: 500 }
    );
  }
}
