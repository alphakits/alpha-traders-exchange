import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({ getCurrentSessionUser: vi.fn(), canContinueFundedTrade: vi.fn(), pagePath: "/en" }));
vi.mock("@/lib/funded-trade-access", () => ({ canContinueFundedTrade: mocks.canContinueFundedTrade }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-alpha-page-path": mocks.pagePath }) }));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: mocks.getCurrentSessionUser }));
vi.mock("next/font/google", () => ({ Inter: () => ({ variable: "inter" }), IBM_Plex_Sans_Arabic: () => ({ variable: "arabic" }) }));
vi.mock("next-intl/server", () => ({ getMessages: async () => ({}) }));
vi.mock("next-intl", () => ({
  hasLocale: (locales: string[], locale: string) => locales.includes(locale),
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/layout/site-header", () => ({ SiteHeader: () => null }));
vi.mock("@/components/layout/site-footer", () => ({ SiteFooter: () => null }));
vi.mock("@/components/layout/mobile-bottom-navigation", () => ({ MobileBottomNavigation: () => null }));
vi.mock("@/components/layout/html-attributes-setter", () => ({ HtmlAttributesSetter: () => null }));
vi.mock("@/components/pwa/offline-banner", () => ({ OfflineBanner: () => null }));
vi.mock("@/components/pwa/pwa-install-prompt", () => ({ PwaInstallPrompt: () => null }));
vi.mock("@/components/mobile/native-app-bridge", () => ({ NativeAppBridge: () => null }));
vi.mock("@/components/auth/buyer-contact-prompt", () => ({ BuyerContactPrompt: () => null }));

import LocaleLayout from "@/app/[locale]/layout";

describe("locale layout during a session-storage outage", () => {
  beforeEach(() => {
    mocks.getCurrentSessionUser.mockReset();
    mocks.pagePath = "/en";
    mocks.canContinueFundedTrade.mockReset().mockResolvedValue(false);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each(["ar", "en"])("renders recovery in %s without exposing protected children or throwing globally", async (locale) => {
    mocks.getCurrentSessionUser.mockRejectedValue(new Error("Durable session storage is unavailable."));
    const page = await LocaleLayout({ params: Promise.resolve({ locale }), children: <p>Private trade contents</p> });
    const html = renderToStaticMarkup(page);
    expect(html).not.toContain("Private trade contents");
    expect(html).toContain(locale === "ar" ? "الصيانة جارية" : "Maintenance in progress");
    expect(html).toContain(locale === "ar" ? "ALPHA TRADERS | تحديث الخدمة" : "ALPHA TRADERS | SERVICE UPDATE");
    expect(html).toContain(locale === "ar" ? "لا تُنشئ صفقة بديلة" : "do not create a replacement trade");
  });

  it("continues rendering public children for a verified anonymous session", async () => {
    mocks.getCurrentSessionUser.mockResolvedValue(null);
    const page = await LocaleLayout({ params: Promise.resolve({ locale: "en" }), children: <p>Public home</p> });
    expect(renderToStaticMarkup(page)).toContain("Public home");
  });

  it.each(["en", "ar"])("redirects an invalid exchange session to %s login before rendering private children", async locale => {
    mocks.pagePath = `/${locale}/usdt-exchange?mode=buy`;
    mocks.getCurrentSessionUser.mockResolvedValue(null);
    await expect(LocaleLayout({ params: Promise.resolve({ locale }), children: <p>Private trade contents</p> })).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;replace;/${locale}/login?redirectTo=${encodeURIComponent(mocks.pagePath)};307;`,
    });
  });

  it.each([["/en/trade-room/paid?view=history", true], ["/en/trade-room/another", false], ["/en/trade-room", false], ["/en/trade-room/paid/other", false]])("applies the canonical room result for %s", async (path, allowed) => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
    mocks.pagePath = String(path);
    const participant = { id: "buyer1", role: "buyer", emailVerified: true, ageEligibility: { method: "self_attestation_v1", confirmedAt: "2026-10-01" } };
    mocks.getCurrentSessionUser.mockResolvedValue(participant);
    mocks.canContinueFundedTrade.mockImplementation(async (_user, id) => id === "paid");
    const page = LocaleLayout({ params: Promise.resolve({ locale: "en" }), children: <p>Room</p> });
    if (allowed) {
      await expect(page).resolves.toBeTruthy();
      expect(mocks.canContinueFundedTrade).toHaveBeenCalledExactlyOnceWith(participant, "paid");
    } else {
      await expect(page).rejects.toMatchObject({ digest: expect.stringContaining("/en/verify-account") });
      if (!String(path).endsWith("/another")) expect(mocks.canContinueFundedTrade).not.toHaveBeenCalled();
    }
  });

  it("preserves framework redirects instead of misclassifying them as an outage", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/en/login;307;" });
    mocks.getCurrentSessionUser.mockRejectedValue(redirect);
    await expect(LocaleLayout({ params: Promise.resolve({ locale: "en" }), children: null })).rejects.toBe(redirect);
  });
  it.each(["guest", "student"])("defers %s trade-room access to the participant-authorizing page", async role => {
    mocks.pagePath = "/en/trade-room/owned-trade";
    mocks.getCurrentSessionUser.mockResolvedValue({ id: "participant", role, roles: [role], emailVerified: true, verifiedPhone: "+972500000444", phoneVerifiedAt: "2026-10-01" });
    await expect(LocaleLayout({ params: Promise.resolve({ locale: "en" }), children: <p>Room</p> })).resolves.toBeTruthy();
  });
});
