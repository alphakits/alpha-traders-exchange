// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isProtectedPage } from "@/lib/protected-page";
import { isPrivateSearchPath } from "@/lib/seo-indexing";
vi.mock("@/components/prop-firms/offers-directory", () => ({ OffersDirectory: () => null }));
import Page, { generateMetadata } from "./page";

describe("public offers route with protected member guides", () => {
  it.each(["ar", "en"])("renders the %s directory without a session and retains its member boundary", async locale => {
    const page = await Page({ params: Promise.resolve({ locale }) });
    expect(page.props.locale).toBe(locale);
    expect(page.props.initialLanguage).toBe(locale);
    expect(isProtectedPage(`/${locale}/prop-firm-offers`)).toBe(false);
    expect(isPrivateSearchPath(`/${locale}/prop-firm-offers`)).toBe(false);
    expect(isProtectedPage(`/${locale}/prop-firms/topstep`)).toBe(true);
    expect(isPrivateSearchPath(`/${locale}/prop-firms/topstep`)).toBe(true);
  });

  it("accepts only supported in-page languages without adding global routes", async () => {
    const hebrew = await Page({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ lang: "he" }) });
    expect(hebrew.props.initialLanguage).toBe("he");
    const invalid = await Page({ params: Promise.resolve({ locale: "ar" }), searchParams: Promise.resolve({ lang: ["xx", "he"] }) });
    expect(invalid.props.initialLanguage).toBe("ar");
  });

  it("does not mark the public comparison route noindex or claim live discounts", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ locale: "en" }) });
    expect(metadata.robots).toBeUndefined();
    expect(metadata.description).toContain("Alpha Traders platform");
    expect(metadata.description).not.toMatch(/\d+%|guaranteed|daily updated/i);
  });
});
