import type { AnchorHTMLAttributes } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installNativeDialogTestShim } from "@/test/native-dialog";
import type { ClientSessionUser } from "@/lib/client-session-user";
import { publicAccountId } from "@/lib/public-account-identity";

const session = vi.hoisted(() => ({ user: null as ClientSessionUser | null, pathname: "/" }));
vi.mock("@/components/auth/canonical-session-provider", () => ({ useCanonicalSession: () => session }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, locale, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { locale: string }) => <a href={`/${locale}${href}`} {...props} />,
  usePathname: () => session.pathname,
}));
vi.mock("@/components/ui/use-account-rank", () => ({ useAccountRank: () => ({ rank: null, pending: false }) }));
vi.mock("@/components/notifications/notification-bell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/auth/logout-button", () => ({ LogoutButton: () => <button>Sign out</button> }));
vi.mock("@/components/layout/create-listing-quick-link", () => ({ CreateListingQuickLink: () => <button>Create listing</button> }));
vi.mock("@/components/layout/locale-switcher", () => ({ LocaleSwitcher: () => <button>Language</button> }));

import { HeaderAuthArea } from "@/components/layout/header-auth-area";

const labels = { signIn: "Sign in", profile: "Profile", signOut: "Sign out", notifications: "Notifications", createListing: "Create listing", adminDashboard: "Admin", openMenu: "Open menu" };
const navItems = [{ href: "/", label: "Home" }, { href: "/usdt-exchange", label: "Alpha Exchange", cta: true }, { href: "/contact", label: "Contact" }];
function user(overrides: Partial<ClientSessionUser> = {}): ClientSessionUser {
  return {
    id: "buyer", fullName: "Buyer", role: "buyer", roles: ["buyer"], sellerStatus: "buyer",
    emailVerified: true, isPhotoVerified: true, adultConfirmed: true,
    ...overrides,
  } as ClientSessionUser;
}
function header(enabled = true, locale: "en" | "ar" = "en") {
  return <HeaderAuthArea locale={locale} navItems={navItems} labels={labels} buyRequestsEnabled={enabled} initialSessionUser={session.user} />;
}
function menu() {
  const trigger = screen.getByLabelText("Open menu");
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  return within(screen.getByRole("navigation", { name: "Mobile menu" }));
}

beforeAll(installNativeDialogTestShim);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); session.user = null; session.pathname = "/"; vi.clearAllTimers(); vi.useRealTimers(); });

describe("Buy Requests mobile navigation", () => {
  it("opens the buyer's current requests directly below Alpha Exchange and closes the menu", () => {
    session.user = user();
    render(header());
    const link = menu().getByRole("link", { name: "Buy Requests" });
    expect(link.getAttribute("href")).toBe("/en/usdt-exchange/requests?scope=mine");
    const trade = link.closest("section")!;
    expect(trade.getAttribute("aria-label")).toBe("Trade");
    expect(within(trade).getAllByRole("link").map(item => item.textContent?.trim())).toEqual(["Alpha Exchange", "Buy Requests", "My Trades"]);
    expect(trade.contains(menu().getByRole("link", { name: "Contact" }))).toBe(false);
    link.addEventListener("click", event => event.preventDefault());
    fireEvent.click(link);
    expect(link.closest("dialog")!.open).toBe(false);
  });

  it.each(["approved_seller", "admin", "owner"] as const)("opens current buyer requests for %s", role => {
    session.user = user({ role, roles: [role], sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer" });
    render(header());
    expect(menu().getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toBe("/en/usdt-exchange/requests?scope=available");
  });

  it("uses the current canonical account when switching between buyer and seller", () => {
    session.user = user();
    const view = render(header());
    expect(menu().getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toContain("scope=mine");
    session.user = user({ id: "seller", role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller" });
    view.rerender(header());
    expect(menu().getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toContain("scope=available");
    session.user = null;
    view.rerender(header());
    expect(menu().queryByRole("link", { name: "Buy Requests" })).toBeNull();
  });

  it.each([
    ["guest", null],
    ["student", { role: "student", roles: ["student"] }],
    ["suspended seller", { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "suspended" }],
    ["unverified email", { emailVerified: false }],
    ["unverified identity", { isPhotoVerified: false }],
    ["unconfirmed adult", { adultConfirmed: false }],
    ["old session without eligibility", { adultConfirmed: undefined }],
  ] satisfies [string, Partial<ClientSessionUser> | null][])("hides an unavailable route for %s", (_label, overrides) => {
    session.user = overrides === null ? null : user(overrides);
    render(header());
    expect(menu().queryByRole("link", { name: "Buy Requests" })).toBeNull();
  });

  it("keeps the buyer destination available when that buyer also has a suspended seller role", () => {
    session.user = user({ roles: ["buyer", "approved_seller"], sellerStatus: "suspended" });
    render(header());
    expect(menu().getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toContain("scope=mine");
  });

  it("does not expose a disabled feature", () => {
    session.user = user();
    render(header(false));
    expect(menu().queryByRole("link", { name: "Buy Requests" })).toBeNull();
  });

  it("honors the server-resolved phone outage exemption without weakening email or age checks", () => {
    session.user = user({ isPhotoVerified: false, phoneVerificationRequired: false });
    const view = render(header());
    expect(menu().getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toContain("scope=mine");
    session.user = user({ isPhotoVerified: false, phoneVerificationRequired: false, emailVerified: false });
    view.rerender(header());
    expect(menu().queryByRole("link", { name: "Buy Requests" })).toBeNull();
    session.user = user({ isPhotoVerified: false, phoneVerificationRequired: false, adultConfirmed: false });
    view.rerender(header());
    expect(menu().queryByRole("link", { name: "Buy Requests" })).toBeNull();
  });

  it("keeps Arabic navigation in Arabic and marks the request detail route current", () => {
    session.user = user(); session.pathname = "/usdt-exchange/requests/demand-one";
    render(header(true, "ar"));
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const link = within(screen.getByRole("navigation", { name: "قائمة الهاتف" })).getByRole("link", { name: "طلبات الشراء" });
    expect(link.getAttribute("href")).toBe("/ar/usdt-exchange/requests?scope=mine");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});

type RoleCase = {
  name: string;
  overrides: Partial<ClientSessionUser> | null;
  sell: boolean;
  administration: boolean;
  trading: boolean;
  requestScope: "mine" | "available" | null;
};
const roleCases: RoleCase[] = [
  { name: "signed-out guest", overrides: null, sell: false, administration: false, trading: false, requestScope: null },
  { name: "buyer", overrides: {}, sell: false, administration: false, trading: true, requestScope: "mine" },
  { name: "student", overrides: { role: "student", roles: ["student"] }, sell: false, administration: false, trading: false, requestScope: null },
  { name: "signed-in guest", overrides: { role: "guest", roles: ["guest"] }, sell: false, administration: false, trading: false, requestScope: null },
  { name: "pending buyer", overrides: { sellerStatus: "pending_seller_approval" }, sell: false, administration: false, trading: true, requestScope: "mine" },
  { name: "pending with stale seller role", overrides: { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "pending_seller_approval" }, sell: false, administration: false, trading: true, requestScope: null },
  { name: "suspended seller", overrides: { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "suspended" }, sell: false, administration: false, trading: true, requestScope: null },
  { name: "suspended seller retaining buyer role", overrides: { roles: ["buyer", "approved_seller"], sellerStatus: "suspended" }, sell: false, administration: false, trading: true, requestScope: "mine" },
  { name: "rejected seller with stale role", overrides: { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "rejected" }, sell: false, administration: false, trading: false, requestScope: null },
  { name: "stale seller role without canonical approval", overrides: { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "buyer" }, sell: false, administration: false, trading: false, requestScope: null },
  { name: "canonical approved seller with buyer primary role", overrides: { sellerStatus: "approved_seller", sellerApprovalVerified: true }, sell: true, administration: false, trading: true, requestScope: "available" },
  { name: "approved seller", overrides: { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller", sellerApprovalVerified: true }, sell: true, administration: false, trading: true, requestScope: "available" },
  { name: "administrator", overrides: { role: "admin", roles: ["admin"] }, sell: true, administration: true, trading: true, requestScope: "available" },
  { name: "owner", overrides: { role: "owner", roles: ["owner"] }, sell: true, administration: true, trading: true, requestScope: "available" },
  { name: "owner membership with buyer primary role", overrides: { roles: ["buyer", "owner"] }, sell: true, administration: true, trading: true, requestScope: "available" },
];

describe("Grouped menu role and session boundaries", () => {
  it.each(roleCases)("keeps existing permissions for $name", ({ overrides, sell, administration, trading, requestScope }) => {
    session.user = overrides === null ? null : user({ fullName: "Private name must remain hidden", ...overrides });
    const { container } = render(header());
    const mobile = menu();
    expect(Boolean(mobile.queryByRole("button", { name: "Create listing" }))).toBe(sell);
    expect(Boolean(mobile.queryByRole("link", { name: "Admin" }))).toBe(administration);
    expect(Boolean(mobile.queryByRole("link", { name: "My Trades" }))).toBe(trading);
    if (trading) expect(mobile.getByRole("link", { name: "My Trades" }).getAttribute("href")).toBe(administration ? "/en/admin/alpha-exchange?section=purchase-requests" : "/en/trades");
    const request = mobile.queryByRole("link", { name: "Buy Requests" });
    expect(request?.getAttribute("href") ?? null).toBe(requestScope ? `/en/usdt-exchange/requests?scope=${requestScope}` : null);
    expect(container.textContent).not.toContain("Private name must remain hidden");
    if (session.user) expect(mobile.getByRole("link", { name: new RegExp(publicAccountId(session.user)) })).toBeTruthy();
  });

  it("closes an owner's open menu on account switch and never leaves seller or admin controls on the buyer", () => {
    session.user = user({ id: "owner-a", role: "owner", roles: ["owner"] });
    const view = render(header());
    expect(menu().getByRole("link", { name: "Admin" })).toBeTruthy();
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    session.user = user({ id: "buyer-b" });
    view.rerender(header());
    expect(dialog.open).toBe(false);
    expect(screen.getByRole("button", { name: "Open menu" }).getAttribute("aria-expanded")).toBe("false");
    const buyerMenu = menu();
    expect(buyerMenu.queryByRole("link", { name: "Admin" })).toBeNull();
    expect(buyerMenu.queryByRole("button", { name: "Create listing" })).toBeNull();
    expect(buyerMenu.getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toContain("scope=mine");
    session.user = null;
    view.rerender(header());
    expect(dialog.open).toBe(false);
    const guestMenu = menu();
    expect(guestMenu.queryByRole("link", { name: "My Trades" })).toBeNull();
    expect(guestMenu.queryByRole("link", { name: "Buy Requests" })).toBeNull();
    expect(guestMenu.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(guestMenu.getByRole("link", { name: "Sign in" })).toBeTruthy();
  });

  it("removes creation immediately when the same account loses canonical seller approval", () => {
    session.user = user({ role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller", sellerApprovalVerified: true });
    const view = render(header());
    expect(menu().getByRole("button", { name: "Create listing" })).toBeTruthy();
    session.user = user({ role: "approved_seller", roles: ["approved_seller"], sellerStatus: "suspended", sellerApprovalVerified: false });
    view.rerender(header());
    const suspendedMenu = menu();
    expect(suspendedMenu.queryByRole("button", { name: "Create listing" })).toBeNull();
    expect(suspendedMenu.queryByRole("link", { name: "Buy Requests" })).toBeNull();
    expect(suspendedMenu.getByRole("link", { name: "My Trades" })).toBeTruthy();
  });

  it("closes a menu that remains mounted across client-side route changes", () => {
    session.user = user();
    const view = render(header());
    menu();
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    session.pathname = "/academy";
    view.rerender(header());
    expect(dialog.open).toBe(false);
  });

  it("preserves authenticated learning visibility and the supplied journal feature flag", () => {
    const learning = [
      ...navItems,
      { href: "/academy", label: "Academy" },
      { href: "/journal", label: "Trading Journal" },
      { href: "/prop-firms", label: "Prop Firms" },
      { href: "/news", label: "News" },
    ];
    const component = (items = learning) => <HeaderAuthArea locale="en" navItems={items} labels={labels} initialSessionUser={session.user} />;
    const view = render(component());
    const guestMenu = menu();
    expect(guestMenu.getByRole("link", { name: "Academy" }).getAttribute("href")).toBe("/en/learn-trading-free");
    expect(guestMenu.queryByRole("link", { name: "Trading Journal" })).toBeNull();
    expect(guestMenu.queryByRole("link", { name: "Prop Firms" })).toBeNull();
    expect(guestMenu.queryByRole("link", { name: "News" })).toBeNull();
    session.user = user({ role: "student", roles: ["student"] });
    view.rerender(component());
    expect(menu().getByRole("link", { name: "Academy" }).getAttribute("href")).toBe("/en/academy");
    expect(menu().getByRole("link", { name: "Trading Journal" })).toBeTruthy();
    view.rerender(component(learning.filter(item => item.href !== "/journal")));
    expect(menu().queryByRole("link", { name: "Trading Journal" })).toBeNull();
  });
});
