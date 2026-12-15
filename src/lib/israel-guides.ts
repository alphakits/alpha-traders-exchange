// Hebrew is available for these public resources only. Account routes retain
// their own language selection, verification and authorization rules.
export const GUIDE_SLUGS = ["buy-usdt-israel", "sell-usdt-israel", "crypto-for-beginners"] as const;
export type GuideSlug = (typeof GUIDE_SLUGS)[number];
export type GuideLocale = "he" | "ar" | "en";

// Only these public slugs have full language alternates and matching share cards.
export const PUBLIC_GUIDE_SLUGS = ["start", "learn-trading-free", "trading-journal", ...GUIDE_SLUGS] as const;
export type PublicGuideSlug = (typeof PUBLIC_GUIDE_SLUGS)[number];

export function isHebrewGuide(pathname: string) {
  return PUBLIC_GUIDE_SLUGS.some(slug => pathname === `/he/${slug}`);
}
