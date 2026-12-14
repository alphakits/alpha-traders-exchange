// @vitest-environment node
import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";
import Page from "./page";

describe("paused offers directory", () => {
  it.each(["en", "ar"])("sends old %s offers links to the member guides", async locale => {
    await expect(Page({ params: Promise.resolve({ locale }) })).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;replace;/${locale}/prop-firms;307;`,
    });
    expect(sitemap().some(entry => entry.url.includes("/prop-firm-offers"))).toBe(false);
  });
});
