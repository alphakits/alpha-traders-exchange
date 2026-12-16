import { pageLanguages, PUBLIC_GUIDE_SLUGS, type PublicGuideSlug } from "@/lib/israel-guides";
import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";
import { mentorshipPhase } from "@/lib/ict-mentorship-offer";

// Drop the time-limited invitation URLs when the pages start redirecting.
export const dynamic = "force-dynamic";

const base = getSiteUrl();
const locales = ["ar", "en"] as const;

// Israel publication dates. Update only when a guide changes materially.
// #511 published the journal, #516 updated the course and #517 added ILS comparisons.
// Keep unrelated pages undated and never substitute a build or request timestamp.
const guideRevisions: Record<PublicGuideSlug, string> = {
  "crypto-for-beginners": "2026-12-14",
  "trading-journal": "2026-12-14",
  "learn-trading-free": "2026-12-15",
  "buy-usdt-israel": "2026-12-16",
  "sell-usdt-israel": "2026-12-15",
  start: "2026-12-15",
};

export default function sitemap(): MetadataRoute.Sitemap {
  const phase = mentorshipPhase();
  const routes = [
    "",
    "/about-founder",
    "/founder",
    "/community",
    ...(phase === "november" || phase === "december" ? ["/mentorship-offer"] : []),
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
    for (const route of routes) {
      entries.push({
        url: `${base}/${locale}${route}`,
        alternates: { languages: pageLanguages(base, route) },
        changeFrequency: "weekly",
        priority:
          route === "" ? 1 : ["/safety-trust", "/terms", "/privacy-policy"].includes(route) ? 0.9 : 0.8,
      });
    }
  }

  for (const locale of [...locales, "he"]) {
    for (const slug of PUBLIC_GUIDE_SLUGS) {
      entries.push({
        url: `${base}/${locale}/${slug}`,
        alternates: { languages: pageLanguages(base, "/" + slug) },
        lastModified: guideRevisions[slug],
        changeFrequency: "weekly",
        priority: locale === "he" || ["start", "learn-trading-free", "buy-usdt-israel"].includes(slug) ? 0.95 : 0.8,
      });
    }
  }
  return entries;
}
