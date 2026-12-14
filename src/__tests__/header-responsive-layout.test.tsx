import { cloneElement, type AnchorHTMLAttributes, type ImgHTMLAttributes } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installNativeDialogTestShim } from "@/test/native-dialog";
import english from "../../messages/en.json";
import arabic from "../../messages/ar.json";
import type { AlphaExchangeUser } from "@/types/alpha-exchange";

const session = vi.hoisted(() => ({ user: null as AlphaExchangeUser | null, pathname: "/" }));
vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale, namespace }: { locale: "en" | "ar"; namespace?: string }) => {
    const messages = locale === "ar" ? arabic.nav : english.nav;
    return (key: string) => namespace === "nav" ? messages[key as keyof typeof messages] : "Alpha Traders";
  },
}));
vi.mock("next/image", () => ({
  default: ({ priority, ...props }: ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => {
    void priority;
    // The test renders a native image instead of invoking Next's optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    return <img {...props} alt={props.alt ?? ""} />;
  },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ locale, replace, prefetch, onNavigate, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { locale?: string; replace?: boolean; prefetch?: boolean; onNavigate?: unknown }) => {
    void locale; void replace; void prefetch; void onNavigate;
    return <a {...props} />;
  },
  usePathname: () => session.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/alpha-exchange-store", () => ({ getTradeHeaderStateForUser: vi.fn().mockResolvedValue({ activeTrade: null, tradeReminder: null }) }));
vi.mock("@/components/auth/canonical-session-provider", () => ({
  useCanonicalSession: () => session,
  useOptionalCanonicalSession: () => session,
}));
vi.mock("@/components/ui/use-account-rank", () => ({ useAccountRank: () => ({ rank: null, pending: false }) }));
vi.mock("@/components/layout/trade-header-notice", () => ({ TradeHeaderNotice: () => null }));
vi.mock("@/components/notifications/notification-bell", () => ({ NotificationBell: () => <button type="button" onClick={vi.fn()}>Notifications</button> }));
vi.mock("@/components/layout/locale-switcher", () => ({ LocaleSwitcher: () => <button type="button" onClick={vi.fn()}>Language</button> }));

import { SiteHeader } from "@/components/layout/site-header";

async function layoutHeader(props: Parameters<typeof SiteHeader>[0]) {
  const header = await SiteHeader(props);
  // TradeHeaderStatus is an async server subtree, tested separately. These
  // fixtures have no active trade; keep all real layout/navigation controls.
  return cloneElement(header, { tradeStatus: null });
}

beforeAll(installNativeDialogTestShim);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); session.user = null; session.pathname = "/"; vi.clearAllTimers(); vi.useRealTimers(); });

const ROLES = ["guest", "buyer", "approved_seller", "admin", "owner"] as const;

describe("Responsive site header", () => {
  it.each(["buyer", "approved_seller", "owner"] as const)("keeps %s account tools and other trades accessible in the compact room", async role => {
    session.pathname = "/en/trade-room/current-trade";
    session.user = {
      id: "room-header-fixture", fullName: "Test account", role,
      roles: role === "owner" ? ["owner", "admin", "approved_seller"] : [role],
      sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    } as AlphaExchangeUser;
    const { container } = render(await layoutHeader({ locale: "en", sessionUser: session.user }));
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Profile" })).not.toHaveLength(0);
    expect(screen.getByRole("link", { name: "Back to Exchange" }).getAttribute("href")).toBe("/usdt-exchange");
    expect(screen.queryByRole("navigation", { name: "Primary navigation" })).toBeNull();
    const menu = container.querySelector<HTMLElement>("[data-header-account-controls] > .alpha-mobile-menu")!;
    expect(menu.classList.contains("xl:hidden")).toBe(false);
    const controls = container.querySelector("[data-header-account-controls]")!;
    expect([...controls.children].some(element => element.matches("button") && element.textContent?.includes("Create Listing"))).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open menu" })); });
    const dialog = screen.getByRole("dialog", { name: "Menu" }) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(Boolean(within(dialog).queryByRole("button", { name: "Create Listing" }))).toBe(role !== "buyer");
    expect(screen.getByRole("link", { name: "My Trades" }).getAttribute("href")).toBe(role === "owner" ? "/admin/alpha-exchange?section=purchase-requests" : "/trades");
    expect(screen.getAllByRole("button", { name: "Sign out" })).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Language" })).toBeNull();
  });

  for (const locale of ["en", "ar"] as const) {
    it.each(ROLES)(`keeps ${locale} %s navigation separate from non-shrinking account controls`, async (role) => {
      session.user = role === "guest" ? null : {
        id: "header-fixture",
        fullName: "A deliberately long private account name for the responsive header",
        role,
        roles: role === "owner" ? ["owner", "admin", "approved_seller"] : [role],
        sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
      } as AlphaExchangeUser;
      const { container } = render(await layoutHeader({ locale, sessionUser: session.user }));
      const header = container.querySelector("header")!;
      const row = header.querySelector(":scope > .section-container")!;
      const desktopNav = header.querySelector(":scope > nav[aria-label]")!;
      const accountControls = header.querySelector("[data-header-account-controls]")!;

      // A fixed-height, non-wrapping row or flex-shrinking account group hid
      // Profile/Sign out even though root overflow-x:clip hid the scrollbar.
      expect(row.classList.contains("flex-wrap")).toBe(true);
      expect(row.classList.contains("h-16")).toBe(false);
      expect(row.contains(desktopNav)).toBe(false);
      expect(desktopNav.parentElement).toBe(header);
      expect(desktopNav.classList.contains("flex-wrap")).toBe(true);
      expect(accountControls.parentElement).toBe(row);
      expect(accountControls.classList.contains("shrink-0")).toBe(true);
      expect(accountControls.classList.contains("ms-auto")).toBe(true);
      const menuPanel = accountControls.querySelector<HTMLDialogElement>("dialog")!;
      expect(menuPanel.open).toBe(false);
      expect(menuPanel.classList.contains("whitespace-normal")).toBe(true);

      const navMessages = locale === "ar" ? arabic.nav : english.nav;
      expect(screen.getAllByRole("link", { name: role === "guest" ? navMessages.signIn : navMessages.profile })).not.toHaveLength(0);
      const signOutButtons = [...header.querySelectorAll("button")].filter((button) => button.textContent === navMessages.signOut);
      expect(signOutButtons).toHaveLength(role === "guest" ? 0 : 2);
      const sellerButtons = [...header.querySelectorAll("button")].filter((button) => button.textContent?.includes(locale === "ar" ? "إنشاء عرض" : "Create Listing"));
      expect(sellerButtons).toHaveLength(["approved_seller", "admin", "owner"].includes(role) ? 2 : 0);
      expect(header.textContent).not.toContain("A deliberately long private account name");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "فتح القائمة" : "Open menu" })); });
      expect(screen.getByRole("dialog", { name: locale === "ar" ? "القائمة" : "Menu" })).toBe(menuPanel);
      expect(menuPanel.open).toBe(true);
      for (const menu of [desktopNav, menuPanel]) {
        expect(menu.querySelector('a[href="/prop-firm-offers"]')).toBeNull();
        expect(Boolean(menu.querySelector('a[href="/prop-firms"]'))).toBe(role !== "guest");
      }
      expect(accountControls.querySelector(".alpha-mobile-menu")?.classList.contains("xl:hidden")).toBe(true);
    });
  }
});
