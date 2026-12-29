import type { MetadataRoute } from "next";
const SITE_URL = "https://kubofun.app";
const publicRoutes = ["", "/markets", "/discover", "/swap", "/metrics", "/legal/terms", "/legal/privacy", "/legal/risk", "/legal/security", "/legal/report-bug"];
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = publicRoutes.map((route) => ({
    url: `${SITE_URL}${route}`, lastModified: now,
    changeFrequency: route === "/markets" ? "hourly" : "weekly",
    priority: route === "" ? 1 : route === "/markets" || route === "/swap" ? 0.9 : 0.6,
  }));
  try {
    const seen = new Set<string>();
    for (let page = 0; page < 10; page += 1) {
      const offset = page * 200;
      const response = await fetch(
        `${SITE_URL}/api/tokens?limit=200&offset=${offset}`,
        { next: { revalidate: 300 } },
      );
      if (!response.ok) break;
      const payload = await response.json();
      const tokens = Array.isArray(payload?.tokens) ? payload.tokens : [];
      for (const token of tokens) {
        const address = token?.contract_address;
        if (typeof address !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(address)) continue;
        const normalized = address.toLowerCase();
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        entries.push({ url: `${SITE_URL}/token/${encodeURIComponent(address)}`, lastModified: now, changeFrequency: "hourly", priority: 0.7 });
      }
      if (tokens.length < 200) break;
    }
  } catch {
    // Keep the static sitemap available if the token registry is offline.
  }
  return entries;
}