import { afterEach, describe, expect, it, vi } from "vitest";
import * as sitemapRoute from "@/app/sitemap";
import { getSiteUrl } from "@/lib/site-url";
import { isPrivateSearchPath } from "@/lib/seo-indexing";

afterEach(() => { vi.useRealTimers(); });

describe("public invitation discovery", () => {
  it("evaluates the deadline on each request without requiring a rebuild", () => {
    expect(sitemapRoute).toHaveProperty("dynamic", "force-dynamic");
  });

  it.each([
    ["2026-10-31T21:59:59.999Z", false],
    ["2026-10-31T22:00:00.000Z", true],
    ["2026-11-30T22:00:00.000Z", true],
    ["2026-12-31T21:59:59.999Z", true],
    ["2026-12-31T22:00:00.000Z", false],
    ["2027-01-15T12:00:00.000Z", false],
  ] as const)("lists only active, public invitations at %s", (at, active) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(at));
    const entries = sitemapRoute.default();
    const urls = entries.map(({ url }) => url);
    const offers = ["ar", "en"].map(locale => `${getSiteUrl()}/${locale}/mentorship-offer`);
    expect(urls.filter(url => url.endsWith("/mentorship-offer")).sort()).toEqual(active ? offers : []);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.some(url => isPrivateSearchPath(new URL(url).pathname))).toBe(false);
    expect(entries.filter(entry => entry.lastModified !== undefined)).toHaveLength(18);
    vi.setSystemTime(new Date("2027-01-01T00:00:00+02:00"));
    expect(sitemapRoute.default().map(entry => entry.url)).toEqual(urls.filter(url => !offers.includes(url)));
  });
});
