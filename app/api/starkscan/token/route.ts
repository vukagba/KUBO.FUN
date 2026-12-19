
export async function GET(request: Request) {
  const apiKey = process.env.STARKSCAN_API_KEY;

  if (!apiKey) {
    return Response.json(
      { error: "Starkscan API key not found" },
      { status: 500 }
    );
  }

  const { searchParams } = new URL(request.url);
  const address = searchParams.get("address");

  if (!address || !/^0x[0-9a-fA-F]+$/.test(address)) {
    return Response.json(
      { error: "Please provide a valid token contract address" },
      { status: 400 }
    );
  }

  try {
    const response = await fetch(
      `https://api.starkscan.co/v1/SN_MAIN/token/${address}`,
      {
        headers: {
          "X-Starkscan-Api-Key": apiKey,
        },
        cache: "no-store",
      }
    );

    const data = await response.json();

    return Response.json(data, {
      status: response.status,
    });
  } catch {
    return Response.json(
      { error: "Could not connect to Starkscan" },
      { status: 500 }
    );
  }
}
