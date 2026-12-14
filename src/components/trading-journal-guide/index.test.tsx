import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TradingJournalGuide, journalMeta } from "./index";
import type { GuideLocale } from "@/lib/israel-guides";

function guide(locale: GuideLocale, enabled = false) {
  vi.stubEnv("ALPHA_JOURNAL_ENABLED", enabled ? "1" : "0");
  const fragment = document.createElement("div");
  fragment.innerHTML = renderToStaticMarkup(<TradingJournalGuide locale={locale} />);
  return fragment;
}

describe("public trading journal exercise", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["he", "ar", "en"] as const)("renders %s with no client script or private journal access", locale => {
    const view = guide(locale);
    expect(view.querySelectorAll("h1")).toHaveLength(1);
    expect(view.querySelector("h1")?.textContent).toBe(journalMeta[locale].title);
    expect(view.querySelector("article")?.dir).toBe(locale === "en" ? "ltr" : "rtl");
    expect(view.querySelector('a[href$="/journal"]')).toBeNull();
    expect(view.querySelector("form, textarea, input")).toBeNull();
    for (const slug of ["learn-trading-free", "crypto-for-beginners", "start"]) {
      expect(view.querySelector(`a[href="/${locale}/${slug}"]`)).toBeTruthy();
    }
    const cells = [...view.querySelectorAll("tfoot td bdi[dir=ltr]")];
    expect(cells.map(cell => cell.textContent)).toEqual(["+$6.00", "-$7.00"]);
    expect(view.querySelector("details summary")).toBeTruthy();
    expect(view.querySelector("details bdi")?.textContent).toBe("$3.00 − $4.00 = -$1.00");

    const download = view.querySelector<HTMLAnchorElement>("a[download]")!;
    expect(download.download).toBe(`alpha-traders-journal-${locale}.csv`);
    expect(download.href).toMatch(/^data:text\/csv;charset=utf-8,/);
    const csv = decodeURIComponent(download.href.split(",")[1]);
    const date = { he: "תאריך", en: "Date", ar: "التاريخ" }[locale];
    expect(csv.startsWith(`\uFEFF"${date}",`)).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.split(",")).toHaveLength(13);
    expect(csv).not.toMatch(/"[=+@\-\t]/);
  });

  it.each(["he", "ar", "en"] as const)("links only supported private locales and always shares the %s public guide", locale => {
    const view = guide(locale, true);
    const links = [...view.querySelectorAll('a[href$="/journal"]')].map(a => a.getAttribute("href"));
    expect(links).toEqual(locale === "he" ? ["/en/journal", "/ar/journal"] : [`/${locale}/journal`]);
    const share = view.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;
    expect(new URL(share.href).searchParams.get("text")).toBe(
      `${journalMeta[locale].title}\nhttps://www.alphatraders.co.il/${locale}/trading-journal`,
    );
  });
});
