import { renderToStaticMarkup } from "react-dom/server";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import { getLocale } from "next-intl/server";
import { PUBLIC_GUIDE_SLUGS } from "@/lib/israel-guides";
import { getSiteUrl } from "@/lib/site-url";
import { generateMetadata } from "@/app/[locale]/page";
import english from "../../messages/en.json";
import arabic from "../../messages/ar.json";

vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(),
  getTranslations: async ({ locale }: { locale: "en" | "ar" }) => {
    const messages = locale === "ar" ? arabic.home : english.home;
    return (key: keyof typeof messages) => messages[key];
  },
}));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));
vi.mock("@/components/sections/home/trust-bar", () => ({ TrustBar: () => null }));
vi.mock("@/components/sections/home/founder-preview", () => ({ FounderPreview: () => null }));
vi.mock("@/components/market/alpha-market-center", () => ({ AlphaMarketCenter: () => null }));

import { FREE_COURSE_SLUG, getCoursePreview } from "@/components/academy/public-course-outline";
import { getCourseBySlug, getLessonsByCourse, lessons as published } from "@/lib/content";
import { HomePage } from "@/components/sections/home/home-page";

describe("landing page entry destinations", () => {
  it.each([
    ["en", false], ["ar", false], ["en", true], ["ar", true],
  ] as const)("keeps %s Academy, Exchange and mentorship entry points distinct with signed-in=%s", async (locale, isAuthenticated) => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(await HomePage({ locale, isAuthenticated }));
    const stats = container.querySelector('section[aria-label="Alpha Traders statistics"], section[aria-label="إحصاءات Alpha Traders"]');
    expect(stats?.querySelector("p")?.textContent).toBe(String(published.length));
    expect(stats?.textContent).not.toContain("20+");
    const links = [...container.querySelectorAll("a")];
    const entry = (route: string) => isAuthenticated ? route : `/login?redirectTo=${encodeURIComponent(`/${locale}${route}`)}`;
    const exchangeLinks = links.filter(link => /^(?:Enter (?:Alpha )?Exchange|ادخل إلى Alpha Exchange|ادخل البورصة)$/.test(link.textContent?.trim() ?? ""));
    expect(exchangeLinks).toHaveLength(3);
    for (const link of exchangeLinks) expect(link.getAttribute("href")).toBe(entry("/usdt-exchange"));
    const academyLabel = (locale === "ar" ? arabic : english).home.startLearning;
    expect(links.find(link => link.textContent?.trim() === academyLabel)?.getAttribute("href")).toBe(entry("/academy"));
    expect(links.find(link => link.textContent?.includes("ICT Mentorship"))?.getAttribute("href")).toBe("/learn-with-mark");
  });
});

describe("signed-out public discovery", () => {
  it.each(["en", "ar"] as const)("offers all public guides in the %s hero before sign-in", async locale => {
    const view = document.createElement("main");
    view.innerHTML = renderToStaticMarkup(await HomePage({locale, isAuthenticated: false}));
    const hero = view.querySelector(".alpha-home-hero")!;
    expect(view.querySelectorAll("h1")).toHaveLength(1);
    expect(hero.querySelector("h1")?.textContent).toContain(locale === "ar" ? "إسرائيل" : "Israel");
    const links = Array.from(hero.querySelectorAll("a"));
    const firstAccount = links.findIndex(a => a.getAttribute("href")?.startsWith("/login?"));
    expect(firstAccount).toBeGreaterThan(0);
    for (const slug of PUBLIC_GUIDE_SLUGS) {
      // The mocked next-intl Link leaves the path unprefixed.
      const hits = links.filter(a => a.getAttribute("href") === "/" + slug);
      expect(hits).toHaveLength(1);
      expect(links.indexOf(hits[0])).toBeLessThan(firstAccount);
    }
    const freeCourse = hero.querySelector('a[href="/learn-trading-free"]')!;
    expect(freeCourse.textContent).toContain("Alpha Traders Academy");
    expect(freeCourse.textContent).toContain(locale === "ar" ? "دورة تداول مجانية" : "Free trading course");
    const hebrew = hero.querySelector('a[href="/he/start"][lang="he"][dir="rtl"][hreflang="he"]');
    expect(hebrew?.textContent).toContain("עברית");
    expect(hero.querySelector("nav")?.textContent).toContain(locale === "ar" ? "بدون تسجيل" : "No sign-in");
    expect(hero.querySelectorAll('a[href*="redirectTo="]')).toHaveLength(2);
  });

  it.each(["ar", "en"] as const)("shows only public %s course fields in catalog order", async locale => {
    const view = document.createElement("main");
    view.innerHTML = renderToStaticMarkup(await HomePage({locale, isAuthenticated: false}));
    const catalog = getCourseBySlug(FREE_COURSE_SLUG)!;
    const lessons = getLessonsByCourse(catalog.id);
    const preview = getCoursePreview(locale)!;
    expect(Object.keys(preview).sort()).toEqual(["lessons", "minutes", "name"]);
    expect(preview.lessons).toHaveLength(5);
    expect(preview.minutes).toBe(245);
    expect(preview.name).toBe(locale === "ar" ? catalog.titleAr : catalog.title);
    const outline = view.querySelector("#curriculum")!;
    expect(outline.querySelector("h2")?.textContent).toBe(preview.name);
    const items = outline.querySelectorAll("ol li");
    expect(items).toHaveLength(lessons.length);
    lessons.forEach((lesson, index) => {
      const row = preview.lessons[index];
      expect(Object.keys(row).sort()).toEqual(["minutes", "name"]);
      expect(row.minutes).toBe(lesson.estimatedDurationMinutes ?? lesson.durationMinutes);
      expect(items[index].textContent).toContain(row.name);
      expect(items[index].querySelector("time")?.dateTime).toBe(`PT${row.minutes}M`);
    });
    expect([...outline.querySelectorAll("a")].map(link => link.getAttribute("href"))).toEqual([
      "/learn-trading-free", "/learn-trading-free#practice",
    ]);
  });

  it.each(["ar", "en"] as const)("keeps %s members on the existing account hero", async locale => {
    const view = document.createElement("main");
    view.innerHTML = renderToStaticMarkup(await HomePage({locale, isAuthenticated: true}));
    const hero = view.querySelector(".alpha-home-hero")!;
    expect(hero.querySelector('a[href="/he/start"],a[href^="/login"],a[href="/start"]')).toBeNull();
    expect(view.querySelector("#curriculum")).toBeNull();
    expect(hero.querySelector('a[href="/academy"]')).toBeTruthy();
    expect(hero.querySelector('a[href="/usdt-exchange"]')).toBeTruthy();
  });

  it.each(["en", "ar"] as const)("uses matching %s search and preview metadata", async locale => {
    vi.mocked(getLocale).mockResolvedValueOnce(locale);
    const metadata = await generateMetadata();
    const title = metadata.title.absolute;
    expect(title).toContain(locale === "en" ? "Israel" : "إسرائيل");
    expect(title).toContain("USDT");
    expect(metadata.description).toContain(locale === "en" ? "trading journal" : "سجل التداول");
    expect(metadata.alternates?.canonical).toBe(getSiteUrl() + "/" + locale);
    expect(metadata.openGraph).toMatchObject({title, description: metadata.description});
    expect(metadata.twitter).toMatchObject({title, description: metadata.description});
  });
});
