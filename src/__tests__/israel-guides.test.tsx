import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import type { AnchorHTMLAttributes } from "react";
import { isPrivateSearchPath } from "@/lib/seo-indexing";
import sitemap from "@/app/sitemap";
import * as hebrew from "@/app/he/[guide]/page";
import * as buy from "@/app/[locale]/buy-usdt-israel/page";
import * as sell from "@/app/[locale]/sell-usdt-israel/page";
import * as basics from "@/app/[locale]/crypto-for-beginners/page";
import { getSiteUrl } from "@/lib/site-url";

vi.mock("@/i18n/navigation", () => ({
  Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));
vi.mock("@/components/analytics/traffic-analytics-tracker", () => ({TrafficAnalyticsTracker: () => null}));

const site = getSiteUrl();
const urls = sitemap().map(entry => entry.url);
const guides = {"buy-usdt-israel": buy, "sell-usdt-israel": sell, "crypto-for-beginners": basics};

describe("Israel public guide discovery", () => {
  for (const [guide, localized] of Object.entries(guides)) {
    it.each(["he", "ar", "en"])(`%s/${guide} has reciprocal alternates and only shares the public URL`, async locale => {
      const props = {params: Promise.resolve({guide, locale})};
      const page = locale === "he" ? hebrew : localized;
      const canonical = `${site}/${locale}/${guide}`;
      const meta = await page.generateMetadata(props);
      expect(meta.alternates?.canonical).toBe(canonical);
      expect(meta.openGraph?.url).toBe(canonical);
      expect(meta.alternates?.languages).toEqual({
        ar: `${site}/ar/${guide}`, en: `${site}/en/${guide}`, he: `${site}/he/${guide}`,
        "x-default": `${site}/en/${guide}`,
      });
      expect(urls.filter(u => u === canonical)).toHaveLength(1);
      const view = document.createElement("div");
      view.innerHTML = renderToStaticMarkup(await page.default(props));
      expect(sitemap().find(entry => entry.url === canonical)?.alternates?.languages).toEqual(meta.alternates?.languages);
      if (guide === "buy-usdt-israel") {
        expect(view.textContent).toContain(locale === "ar" ? "اشترِ الآن" : "Buy Now");
        expect(view.textContent).toContain(locale === "ar" ? "قدّم عرض سعر" : "Make an Offer");
      }
      expect(view.querySelectorAll("h1")).toHaveLength(1);
      expect(view.querySelectorAll("input[inputmode=decimal]")).toHaveLength(guide === "crypto-for-beginners" ? 0 : 5);
      const share = view.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;
      expect(new URL(share.href).searchParams.get("text")?.split("\n").at(-1))
        .toBe(`https://www.alphatraders.co.il/${locale}/${guide}`);
      if (locale === "he") {
        expect(view.querySelector('[lang=he][dir=rtl]')).toBeTruthy();
        expect(view.querySelector(`a[href="/en/${guide}"]`)).toBeTruthy();
        expect(view.querySelector(`a[href="/ar/${guide}"]`)).toBeTruthy();
      } else {
        expect(view.querySelector(`a[href="/he/${guide}"]`)).toBeTruthy();
        const scripts = [...view.querySelectorAll("script")].map(s => JSON.parse(s.textContent!));
        const faq = scripts.find(item => item["@type"] === "FAQPage");
        for (const item of faq.mainEntity) {
          expect(view.querySelector("#faq")?.textContent).toContain(item.acceptedAnswer.text);
        }
      }
    });
  }
  it("keeps member profiles and missing translations out of search discovery", () => {
    expect(isPrivateSearchPath("/en/u/member")).toBe(true);
    expect(isPrivateSearchPath("/ar/u/member?tab=reviews")).toBe(true);
    for (const entry of sitemap()) {
      expect(isPrivateSearchPath(new URL(entry.url).pathname)).toBe(false);
      const links = Object.values(entry.alternates!.languages!);
      expect(links).toContain(entry.url);
      for (const target of links) expect(urls).toContain(target);
    }
  });
  it("does not render a Hebrew app route", async () => {
    await expect(hebrew.default({params: Promise.resolve({guide:"dashboard"})})).rejects.toThrow();
  });
});
