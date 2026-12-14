import { GUIDE_SLUGS } from "@/lib/israel-guides";
import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";

const base = getSiteUrl();
const locales = ["ar", "en"] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const staticRoutes = [
    "",
    "/about-founder",
    "/start",
    "/learn-trading-free",
    ...GUIDE_SLUGS.map(slug => `/${slug}`),
    "/founder",
    "/community",
    "/contact",
    "/safety-trust",
    "/help-center",
    "/support",
    "/account-deletion",
    "/report-abuse",
    "/terms",
    "/privacy-policy",
    "/cookies",
  ];

  const entries: MetadataRoute.Sitemap = [];

  for (const locale of locales) {
    for (const route of staticRoutes) {
      entries.push({
        url: `${base}/${locale}${route}`,
        changeFrequency: "weekly",
        priority:
          route === ""
            ? 1
            : ["/start", "/learn-trading-free", "/buy-usdt-israel"].includes(route)
              ? 0.95
              : ["/safety-trust", "/terms", "/privacy-policy"].includes(route)
                ? 0.9
                : 0.8,
      });
    }
  }

  for (const slug of GUIDE_SLUGS) {
    entries.push({ url: `${base}/he/${slug}`, changeFrequency: "weekly", priority: 0.95 });
  }
  return entries;
}
