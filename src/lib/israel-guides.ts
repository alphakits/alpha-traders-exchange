// Hebrew is available for these public resources only. Account routes retain
// their own language selection, verification and authorization rules.
export const GUIDE_SLUGS = ["buy-usdt-israel", "sell-usdt-israel", "crypto-for-beginners"] as const;
export type GuideSlug = (typeof GUIDE_SLUGS)[number];
export type GuideLocale = "he" | "ar" | "en";

// Only these public slugs have full language alternates and matching share cards.
export const PUBLIC_GUIDE_SLUGS = ["start", "learn-trading-free", "trading-journal", ...GUIDE_SLUGS] as const;
export type PublicGuideSlug = (typeof PUBLIC_GUIDE_SLUGS)[number];

/** Keep XML and HTML language links reciprocal. */
export function pageLanguages(base: string, path: string) {
  return {
    ...(isHebrewGuide("/he" + path) ? { he: base + "/he" + path } : {}),
    ar: base + "/ar" + path,
    en: base + "/en" + path,
    "x-default": base + "/en" + path,
  };
}

export function isHebrewGuide(pathname: string) {
  return PUBLIC_GUIDE_SLUGS.some(slug => pathname === `/he/${slug}`);
}
