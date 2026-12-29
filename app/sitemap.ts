import type { MetadataRoute } from "next";
const SITE_URL = "https://kubofun.app";
const publicRoutes = ["", "/markets", "/discover", "/swap", "/metrics", "/airdrop", "/markets/sources/ekubo", "/markets/sources/dex-screener", "/markets/sources/launchy", "/legal/terms", "/legal/privacy", "/legal/risk", "/legal/security", "/legal/report-bug"];
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = publicRoutes.map((route) => ({
    url: `${SITE_URL}${route}`, lastModified: now,
    changeFrequency: route === "/markets" ? "hourly" : "weekly",
    priority: route === "" ? 1 : route === "/markets" || route === "/swap" ? 0.9 : 0.6,
  }));
  try {
    const response = await fetch(`${SITE_URL}/api/tokens?limit=200`, { next: { revalidate: 300 } });
    if (!response.ok) return entries;
    const payload = await response.json();
    const tokens = Array.isArray(payload?.tokens) ? payload.tokens : [];
    for (const token of tokens) {
      const address = token?.contract_address;
      if (typeof address !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(address)) continue;
      entries.push({ url: `${SITE_URL}/token/${encodeURIComponent(address)}`, lastModified: now, changeFrequency: "hourly", priority: 0.7 });
    }
  } catch {
    // Keep the static sitemap available if the token registry is offline.
  }
  return entries;
}