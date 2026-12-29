import type { MetadataRoute } from "next";
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/account", "/login", "/my-trades", "/watchlist", "/portfolio", "/portfolio-treasury", "/creator"] },
    sitemap: "https://kubofun.app/sitemap.xml",
    host: "https://kubofun.app",
  };
}