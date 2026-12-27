import { connection, NextRequest, NextResponse } from "next/server";

type LaunchRecord = {
  token?: string;
  name?: string;
  symbol?: string;
};

type ProfileRecord = {
  description?: string | null;
  website_url?: string | null;
  x_url?: string | null;
  telegram_url?: string | null;
  logo_url?: string | null;
};

const MAX_STARKNET_ADDRESS = 1n << 251n;

function normalizeAddress(value: string): string | null {
  if (!/^0x[0-9a-f]{1,64}$/i.test(value)) return null;
  try {
    const numeric = BigInt(value);
    if (numeric <= 0n || numeric >= MAX_STARKNET_ADDRESS) return null;
    return `0x${numeric.toString(16)}`;
  } catch {
    return null;
  }
}

function optionalUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ address: string }> },
) {
  await connection();

  const { address: rawAddress } = await context.params;
  const tokenAddress = normalizeAddress(rawAddress);

  if (!tokenAddress) {
    return NextResponse.json(
      { error: "Invalid Starknet token address." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    // Factory launch events are the source of truth for token identity.
    // This prevents a profile row alone from creating or impersonating a token.
    const launchesResponse = await fetch(
      new URL("/api/launches", request.nextUrl.origin),
      { cache: "no-store", signal: AbortSignal.timeout(15_000) },
    );

    if (!launchesResponse.ok) {
      throw new Error(`Launch index returned HTTP ${launchesResponse.status}.`);
    }

    const launchesPayload = await launchesResponse.json();
    if (!launchesPayload?.success || !Array.isArray(launchesPayload.launches)) {
      throw new Error("The KuboFun launch index returned an invalid response.");
    }

    const launch = (launchesPayload.launches as LaunchRecord[]).find(
      (item) => typeof item.token === "string" &&
        normalizeAddress(item.token) === tokenAddress,
    );

    if (!launch || typeof launch.name !== "string" || typeof launch.symbol !== "string") {
      return NextResponse.json(
        { error: "This address is not a token launched by KuboFun." },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    const profileResponse = await fetch(
      new URL(
        `/api/launchpad/metadata?tokenAddress=${encodeURIComponent(tokenAddress)}`,
        request.nextUrl.origin,
      ),
      { cache: "no-store", signal: AbortSignal.timeout(8_000) },
    );

    // Profiles are optional. A temporary Supabase/profile outage must not
    // prevent indexers from receiving the on-chain name and symbol.
    let profile: ProfileRecord | null = null;
    if (profileResponse.ok) {
      const profilePayload = await profileResponse.json();
      profile = (profilePayload?.metadata ?? null) as ProfileRecord | null;
    } else {
      console.warn("Optional KuboFun token profile lookup failed:", profileResponse.status);
    }

    const image = optionalUrl(profile?.logo_url);
    const website = optionalUrl(profile?.website_url);
    const twitter = optionalUrl(profile?.x_url);
    const telegram = optionalUrl(profile?.telegram_url);

    // Standard token metadata fields plus common indexer-compatible aliases.
    // Empty optional fields are omitted rather than fabricated.
    const metadata = {
      name: launch.name,
      symbol: launch.symbol,
      description: typeof profile?.description === "string"
        ? profile.description
        : "",
      ...(image ? { image, image_uri: image } : {}),
      ...(website ? { external_url: website, website } : {}),
      ...(twitter ? { twitter } : {}),
      ...(telegram ? { telegram } : {}),
      properties: {
        category: "token",
        chain: "starknet",
        network: "mainnet",
        token_address: tokenAddress,
        launchpad: "KuboFun",
        launchpad_url: "https://kubo-fun.vercel.app",
      },
    };

    return NextResponse.json(metadata, {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Public token metadata endpoint failed:", error);
    return NextResponse.json(
      { error: "Token metadata is temporarily unavailable." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
