import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["ar", "en"],
  defaultLocale: "en",
  localePrefix: "always",
  // The language switcher owns the explicit preference. Browser language and
  // legacy automatically inferred locale cookies must not override English.
  // Page metadata owns hreflang, including guide-only Hebrew and the explicit English default.
  alternateLinks: false,
  localeDetection: false,
  localeCookie: false,
});

export type AppLocale = (typeof routing.locales)[number];

export const localeDirection: Record<AppLocale, "rtl" | "ltr"> = {
  ar: "rtl",
  en: "ltr",
};
