import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import type { AnchorHTMLAttributes } from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import StartPage from "@/app/[locale]/start/page";
import { GuideShare } from "@/components/seo/guide-share";
import { buildPageMetadata } from "@/lib/seo";
import { getSiteUrl } from "@/lib/site-url";
import { PUBLIC_GUIDE_SLUGS } from "@/lib/israel-guides";
import { BRAND_OFFICIAL_SOCIALS } from "@/lib/brand";

vi.mock("@/i18n/navigation", () => ({
  Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));

describe("social discovery", () => {
  afterEach(() => vi.unstubAllGlobals());

  for (const locale of ["en", "ar", "he"] as const) {
    const paths = PUBLIC_GUIDE_SLUGS.map(slug => "/" + slug);
    if (locale !== "he") paths.push("");
    it.each(paths)(`${locale}%s points to a real wide card with the right language`, path => {
      const metadata = buildPageMetadata({locale, path, title: "Test", description: "Test"});
      const file = `/images/social/v1/${locale}${path || "/start"}.jpg`;
      const url = getSiteUrl() + file;
      expect(metadata.openGraph?.images).toMatchObject([{url, width: 1200, height: 630, type: "image/jpeg"}]);
      expect(metadata.twitter?.images).toMatchObject([{url, alt: "Test"}]);
      const jpeg = readFileSync("public" + file);
      expect(jpeg.readUInt16BE(0)).toBe(0xffd8);
      expect(jpeg.length).toBeLessThan(250_000);
    });
  }

  it.each(["en","ar"])("offers a direct %s path to learning and all public guides", async locale => {
    const html = renderToStaticMarkup(await StartPage({params: Promise.resolve({locale})}));
    const view = document.createElement("section");
    view.innerHTML = html;
    const links = [...view.querySelectorAll("a")].map(a => a.getAttribute("href"));
    expect(links).toEqual(expect.arrayContaining([
      ...BRAND_OFFICIAL_SOCIALS, "/learn-trading-free", "/community",
      ...PUBLIC_GUIDE_SLUGS.filter(slug => slug !== "start").flatMap(slug => ["/" + slug, "/he/" + slug]),
    ]));
    expect(links).toContain("/he/start");
    const whatsapp = links.find(url => url?.startsWith("https://wa.me/"))!;
    expect(new URL(whatsapp).searchParams.get("text")?.split("\n").at(-1))
      .toBe(`https://www.alphatraders.co.il/${locale}/start`);
  });

  it("only sends the public URL on explicit native share and respects cancellation", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("Dismissed", "AbortError"));
    const writeText = vi.fn();
    vi.stubGlobal("navigator", {share, clipboard: {writeText}});
    render(<GuideShare locale="en" slug="start" title="Guide" />);
    expect(share).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText("More share options"));
    await waitFor(() => expect(share).toHaveBeenCalledWith({title: "Guide", url: "https://www.alphatraders.co.il/en/start"}));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
