import type { NextRequest } from "next/server";

export function isSameRequestOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");

  try {
    const hosts = [
      request.headers.get("x-forwarded-host"),
      request.headers.get("host"),
    ]
      .flatMap((value) => value ? value.split(",").map((part) => part.trim()) : [])
      .filter(Boolean);

    const protocols = [
      request.headers.get("x-forwarded-proto"),
      request.nextUrl.protocol,
    ]
      .flatMap((value) =>
        value ? value.split(",").map((part) => part.trim().replace(/:$/, "") + ":") : []
      )
      .filter((value) => value === "http:" || value === "https:");

    const candidates = [request.nextUrl.origin];

    for (const host of hosts) {
      for (const protocol of protocols) {
        candidates.push(new URL(`${protocol}//${host}`).origin);
      }
    }

    if (!origin) {
      // Browsers commonly omit Origin on safe same-origin GET requests.
      // Accept those only when Fetch Metadata or Referer confirms same-origin.
      if (request.method !== "GET") return false;
      if (request.headers.get("sec-fetch-site") === "same-origin") return true;
      const referer = request.headers.get("referer");
      if (!referer) return false;
      const parsedReferer = new URL(referer);
      return (parsedReferer.protocol === "https:" || parsedReferer.protocol === "http:") &&
        candidates.includes(parsedReferer.origin);
    }

    const parsedOrigin = new URL(origin);
    if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") return false;
    return candidates.includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}
