import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettingsPanel } from "@/components/settings/account-settings-panel";
import ContactPage from "@/app/[locale]/contact/page";

vi.mock("@/components/auth/canonical-session-provider", () => ({ useOptionalCanonicalSession: () => null }));
vi.mock("@/lib/official-contact", () => ({ getOfficialOwnerWhatsAppUrl: () => null }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, locale, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; locale?: string }) => (
    <a href={locale ? `/${locale}${href}` : href} {...props}>{children}</a>
  ),
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Account data export support navigation", () => {
  it.each([
    ["en", "Request account data"],
    ["ar", "طلب بيانات الحساب"],
  ] as const)("takes the %s account action to a real localized request form", async (locale, label) => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ profile: {}, preferences: {}, connection: null })));
    await act(async () => { render(<AccountSettingsPanel locale={locale} phoneVerificationEnabled={false} initialTab="account" />); });
    expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(`/${locale}/contact?topic=account-data-export`);
    expect(screen.queryByText(/24/)).toBeNull();
  });

  it.each([
    ["en", "Request account data", "Alpha Traders account data export request"],
    ["ar", "طلب بيانات الحساب", "طلب تصدير بيانات حساب Alpha Traders"],
  ] as const)("prefills the actual %s support form without putting private identity in its URL", async (locale, title, subject) => {
    render(await ContactPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ topic: "account-data-export" }) }));
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByDisplayValue(subject)).toBeTruthy();
    expect(screen.getByRole("link", { name: locale === "ar" ? "العودة إلى إعدادات الحساب" : "Back to account settings" }).getAttribute("href")).toBe(`/${locale}/settings?tab=account`);
    expect(screen.queryByText(/24/)).toBeNull();
  });

  it("keeps unknown contact query values on the normal contact page", async () => {
    render(await ContactPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ topic: "arbitrary-untrusted-topic" }) }));
    expect(screen.getByRole("heading", { level: 1, name: "Contact" })).toBeTruthy();
    expect(screen.queryByDisplayValue(/arbitrary-untrusted-topic/)).toBeNull();
  });
});
