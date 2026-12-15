import { renderToStaticMarkup } from "react-dom/server";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import AboutFounderPage, { generateMetadata } from "@/app/[locale]/about-founder/page";
import { getSiteUrl } from "@/lib/site-url";

vi.mock("@/i18n/navigation", () => ({
  Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));

describe.each(["en", "ar"])("public teaching method in %s", locale => {
  const params = Promise.resolve({ locale });
  const canonical = getSiteUrl() + "/" + locale + "/about-founder";
  async function renderPage() {
    const html = renderToStaticMarkup(await AboutFounderPage({ params }));
    return new DOMParser().parseFromString(html, "text/html");
  }

  it("uses the current URL in the metadata and the visible breadcrumb", async () => {
    const metadata = await generateMetadata({ params });
    expect(metadata.alternates?.canonical).toBe(canonical);
    expect(metadata.openGraph?.url).toBe(canonical);
    const doc = await renderPage();
    const schema = JSON.parse(doc.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(schema.itemListElement.at(-1).item).toBe(canonical);
    expect(schema.itemListElement.map((item: { name: string }) => item.name))
      .toEqual(Array.from(doc.querySelectorAll("nav li > :last-child"), item => item.textContent));
  });

  it("shows a worked example with the same eight closes in text and on the chart", async () => {
    const doc = await renderPage();
    const closes = [104, 102, 99, 101, 103, 102, 100, 101];
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelector("h1")!.textContent).toContain(locale === "ar" ? "مارك" : "Mark");
    expect(doc.querySelector("svg title")?.textContent).toContain(closes.join(", "));
    const dots = Array.from(doc.querySelectorAll("svg circle"));
    expect(dots.map(dot => 104 - (Number(dot.getAttribute("cy")) - 25) / 22)).toEqual(closes);
    expect(doc.querySelector("details summary")).toBeTruthy();
    expect(doc.querySelectorAll("details dd")).toHaveLength(3);
    expect(doc.querySelector("details dd")?.textContent).toMatch(/99.*103.*100.*101/);
    expect(doc.querySelector("details")?.textContent).toContain("98");
  });

  it("routes readers to the public founder video, course syllabus and journal", async () => {
    const doc = await renderPage();
    expect(Array.from(doc.querySelectorAll("header a, section a"), a => a.getAttribute("href"))).toEqual([
      "/founder#founder-video",
      "/learn-trading-free#curriculum",
      "/trading-journal",
    ]);
  });
});
