import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AnchorHTMLAttributes } from "react";

const mocks = vi.hoisted(() => ({ user: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUserForAuthorization: mocks.user }));
vi.mock("@/lib/learning-interest-store", () => ({ readLearningInterests: mocks.read }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/i18n/navigation", () => ({ Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));

import { LEARNING_CAMPAIGN_LINKS, learningCampaignUrl } from "@/lib/learning-campaign";
import { PUBLIC_GUIDE_SLUGS } from "@/lib/israel-guides";
import Inbox, { generateMetadata } from "@/app/[locale]/admin/learning-interest/page";

const props = () => ({ params: Promise.resolve({ locale: "ar" }) });
describe("owner learning-interest privacy", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.read.mockResolvedValue([]); });

  it.each([null, { role: "buyer" }, { role: "approved_seller" }, { role: "admin" }, { role: "owner", disabled: true }])("does not read enquiries for a missing, non-owner or disabled session: %j", async user => {
    mocks.user.mockResolvedValue(user);
    await expect(Inbox(props())).rejects.toThrow("REDIRECT:");
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("reads enquiries for the authenticated owner and escapes submitted content", async () => {
    mocks.user.mockResolvedValue({ role: "owner", roles: ["owner"] });
    mocks.read.mockResolvedValue([{ id: "test", name: "<script>alert(1)</script>", email: "learner@example.test", message: "I want to learn risk management.", created_at: "2026-09-27T00:00:00Z", total: 1 }]);
    const html = renderToStaticMarkup(await Inbox(props()));
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(html).toContain("learner@example.test");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>alert");
  });

  it("does not present a database outage as an empty list", async () => {
    mocks.user.mockResolvedValue({ role: "owner" });
    mocks.read.mockRejectedValue(new Error("database unavailable"));
    const html = renderToStaticMarkup(await Inbox(props()));
    expect(html).toContain("تعذّر تحميل الطلبات");
    expect(html).not.toContain("لا توجد طلبات اهتمام محفوظة بعد");
  });

  it.each(["en", "ar"] as const)("offers official campaign links in both languages and direct public guides for the %s owner", async locale => {
    mocks.user.mockResolvedValue({ role: "owner", roles: ["owner"] });
    const view = document.createElement("main");
    view.innerHTML = renderToStaticMarkup(await Inbox({ params: Promise.resolve({ locale }) }));

    const campaigns = Array.from(view.querySelectorAll("details p[dir=ltr]"), node => node.textContent);
    const languages = [locale, locale === "ar" ? "en" : "ar"] as const;
    expect(campaigns).toEqual(languages.flatMap(language =>
      LEARNING_CAMPAIGN_LINKS.map(link => learningCampaignUrl(link, language))));
    const guideLinks = Array.from(view.querySelectorAll<HTMLAnchorElement>("a[hreflang]"));
    expect(guideLinks).toHaveLength(3 * PUBLIC_GUIDE_SLUGS.length);
    for (const language of ["he", "ar", "en"]) {
      expect(guideLinks.filter(link => link.hreflang === language).map(link => link.href)).toEqual(
        PUBLIC_GUIDE_SLUGS.map(slug => `https://www.alphatraders.co.il/${language}/${slug}`));
    }
    const mentorship = view.querySelector('a[href="/learn-with-mark"]');
    expect(mentorship?.textContent).toContain(locale === "ar" ? "تسجيل الدخول" : "sign-in required");
  });

  it("keeps the inbox out of search", async () => {
    const metadata = await generateMetadata(props());
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });
});
