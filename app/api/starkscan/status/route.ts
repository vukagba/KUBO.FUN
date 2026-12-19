
export async function GET() {
  const apiKey = process.env.STARKSCAN_API_KEY;

  if (!apiKey) {
    return Response.json(
      { connected: false, error: "API key not found" },
      { status: 500 }
    );
  }

  try {
    const response = await fetch(
      "https://api.starkscan.co/v1/SN_MAIN/status",
      {
        headers: {
          "X-Starkscan-Api-Key": apiKey,
        },
        cache: "no-store",
      }
    );

    if (!response.ok) {
      return Response.json(
        { connected: false, error: "Starkscan request failed" },
        { status: response.status }
      );
    }

    const data = await response.json();

    return Response.json({
      connected: true,
      network: "Starknet Mainnet",
      data,
    });
  } catch {
    return Response.json(
      { connected: false, error: "Could not reach Starkscan" },
      { status: 500 }
    );
  }
}
