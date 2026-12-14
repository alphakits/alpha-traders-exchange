// Hebrew is available for these public resources only. Account routes retain
// their own language selection, verification and authorization rules.
export const GUIDE_SLUGS = ["buy-usdt-israel", "sell-usdt-israel", "crypto-for-beginners"] as const;
export type GuideSlug = (typeof GUIDE_SLUGS)[number];
export type GuideLocale = "he" | "ar" | "en";

export function isHebrewGuide(pathname: string) {
  return GUIDE_SLUGS.some(slug => pathname === `/he/${slug}`);
}
