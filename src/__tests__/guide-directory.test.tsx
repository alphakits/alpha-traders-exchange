import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as hebrew from "@/app/he/[guide]/page";
import * as journal from "@/app/[locale]/trading-journal/page";
import * as start from "@/app/[locale]/start/page";
import * as course from "@/app/[locale]/learn-trading-free/page";
import sitemap from "@/app/sitemap";
import robots from "@/app/robots";
import { isPrivateSearchPath } from "@/lib/seo-indexing";
import { getSiteUrl } from "@/lib/site-url";
import { isProtectedPage } from "@/lib/protected-page";
import { isHebrewGuide } from "@/lib/israel-guides";

vi.mock("@/components/analytics/traffic-analytics-tracker", () => ({TrafficAnalyticsTracker: () => null}));

const locales = ["he", "ar", "en"] as const;
const pages = { "trading-journal": journal, "learn-trading-free": course, start };
const site = getSiteUrl();
const urls = sitemap().map(entry => entry.url);

describe("public lessons, templates and directories", () => {
  for (const [guide, localized] of Object.entries(pages)) {
    it.each(locales)(`%s/${guide} has consistent translations and a single canonical sitemap entry`, async locale => {
      const props = {params: Promise.resolve({guide, locale})};
      const pageModule = locale === "he" ? hebrew : localized;
      const meta = await pageModule.generateMetadata(props);
      const path = `/${locale}/${guide}`;
      const canonical = site + path;
      expect(isProtectedPage(path)).toBe(false);
      expect(isPrivateSearchPath(path)).toBe(false);
      expect(urls.filter(url => url === canonical)).toHaveLength(1);
      expect(meta.alternates).toMatchObject({
        canonical,
        languages: {
          ar: `${site}/ar/${guide}`, en: `${site}/en/${guide}`, he: `${site}/he/${guide}`,
          "x-default": `${site}/en/${guide}`,
        },
      });
      expect(meta.openGraph?.url).toBe(canonical);
      expect(meta.openGraph?.images).toMatchObject([{url: site + "/images/social/v1" + path + ".jpg"}]);
      if (locale === "he") {
        const view = document.createElement("div");
        view.innerHTML = renderToStaticMarkup(await hebrew.default(props));
        expect(view.querySelectorAll("main h1")).toHaveLength(1);
        expect(view.querySelector('[dir=rtl][lang=he]')).toBeTruthy();
        expect(view.querySelector('nav [aria-current=page]')?.getAttribute("href")).toBe(path);
        for (const lang of ["en", "ar"]) {
          expect(view.querySelector(`a[href="/${lang}/${guide}"]`)).toBeTruthy();
        }
        const share = view.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;
        expect(new URL(share.href).searchParams.get("text")?.split("\n").at(-1)).toBe("https://www.alphatraders.co.il" + path);
      }
    });
  }

  it("keeps journal entries private and out of the Hebrew exception", () => {
    const {rules} = robots();
    for (const lang of ["ar", "en"]) {
      const path = `/${lang}/journal`;
      expect(isProtectedPage(path)).toBe(true);
      expect(isPrivateSearchPath(path + "/entry")).toBe(true);
      expect(urls).not.toContain(site + path);
      for (const rule of Array.isArray(rules) ? rules : [rules]) expect(rule.disallow).toContain(path);
    }
    for (const path of ["/he/journal", "/he/trading-journal/entry", "/he/trading-journal-backup", "/he/academy"]) {
      expect(isHebrewGuide(path)).toBe(false);
    }
  });
});
