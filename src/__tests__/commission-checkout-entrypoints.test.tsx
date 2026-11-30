import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { listingCommissionRequiredMessage } from "@/lib/listing-commission-policy";

configure({ asyncUtilTimeout: 5_000 });
const routerPush = vi.fn();
vi.mock("next/image", () => ({ default: () => <span data-testid="next-image" /> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, locale, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; locale?: string }) => (
    <a href={locale && href.startsWith("/") ? `/${locale}${href}` : href} {...props}>{children}</a>
  ),
  useRouter: () => ({ push: routerPush, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn() }),
}));
const seller = {
  id: "seller-checkout-entrypoints", fullName: "Checkout Seller", email: "checkout@example.test",
  role: "approved_seller" as const, roles: ["approved_seller" as const, "buyer" as const],
  sellerStatus: "approved_seller" as const, sellerApprovalVerified: true, whatsappNumber: "",
  preferredNetworks: [], preferredPaymentMethods: [], profilePhotoUrl: "", languages: ["English"],
  bio: "", country: "Israel", city: "", onlineStatus: "online" as const,
  availabilityStatus: "available" as const, createdAt: "2026-09-04T00:00:00.000Z",
};
type PayableRecord = {
  commissionId: string; amountDue: number; paymentAmountDue: number; dueAt: string;
  source: "admin_manual" | "tolerance_carry_forward"; issueReason: string;
};
const adminCommission: PayableRecord = {
  commissionId: "admin-commission-4200", amountDue: 84, paymentAmountDue: 84.000001,
  dueAt: "2026-12-04T00:00:00.000Z", source: "admin_manual", issueReason: "4,200 USDT Trade face to face",
};
const carriedBalance: PayableRecord = {
  commissionId: "previous-payment-balance", amountDue: 0.005748, paymentAmountDue: 0.005750,
  dueAt: "2026-12-04T00:00:00.000Z", source: "tolerance_carry_forward", issueReason: "Previous payment balance",
};
let records: PayableRecord[] = [];
let dueStatus: "pending" | "overdue" = "pending";
const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });

describe("commission checkout entry points", () => {
  beforeEach(() => {
    records = [adminCommission]; dueStatus = "pending"; routerPush.mockReset();
    window.history.replaceState({}, "", "/");
    Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("max-width: 768px"), media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })) });
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
    Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class {
      addEventListener() {} removeEventListener() {} close() {}
    } });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/alpha-exchange/my-listings")) {
        const primary = records[0];
        const total = records.reduce((amount, record) => amount + record.amountDue, 0);
        return json({
          listings: [],
          summary: { activeListingLimit: 2, openListingCount: 0, openTradeCount: 0, pendingCommissionCount: records.length,
            canCreateListing: records.length === 0, blockedReason: records.length ? listingCommissionRequiredMessage() : null },
          commissionStatus: {
            status: records.length ? dueStatus : "clear", pendingCount: records.length, amountDue: total, totalAmountDue: total,
            payableAmountDue: primary?.paymentAmountDue ?? 0, commissionId: primary?.commissionId,
            dueAt: primary?.dueAt, source: primary?.source, issueReason: primary?.issueReason, payableRecords: records,
          },
          commissionWalletConfiguration: { TRC20: { available: true, error: null } },
        });
      }
      if (url.includes("/api/alpha-exchange/listings")) return json({ listings: [] });
      if (url.includes("/api/alpha-exchange/purchase-requests")) return json({ requests: [] });
      if (url.includes("/api/alpha-exchange/discord-sharing")) return json({ serverTime: new Date().toISOString(), nextEligibleAt: null, cooldownSecondsRemaining: 0, linked: false, available: false, listings: [] });
      if (url.includes("/api/alpha-exchange/seller-application")) return json({ application: null });
      if (url.includes("/api/alpha-exchange/notification-preferences")) return json({ preferences: { inApp: true, email: true, sms: false } });
      if (url.includes("/api/alpha-exchange/notifications")) return json({ notifications: [], activity: [], unreadCount: 0 });
      return json({});
    }));
  });
  afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); vi.useRealTimers(); vi.unstubAllGlobals(); });

  const scenarios = [
    { title: "one admin-issued commission", overdue: false, carry: false },
    { title: "admin-issued commission plus carried balance", overdue: false, carry: true },
    { title: "overdue admin-issued commission plus carried balance", overdue: true, carry: true },
  ];
  describe.each(["en", "ar"] as const)("%s", locale => {
    it.each(scenarios)("keeps payment details reachable for $title", async ({ overdue, carry }) => {
      records = carry ? [adminCommission, carriedBalance] : [adminCommission];
      dueStatus = overdue ? "overdue" : "pending";
      render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
      const name = locale === "ar" ? "دفع العمولة" : "Pay commission";
      const statusLink = await waitFor(() => {
        const status = document.getElementById("commission-status");
        expect(status).not.toBeNull();
        return within(status!).getByRole("button", { name });
      });
      expect(statusLink.getAttribute("type")).toBe("button");
      expect(within(document.getElementById("commission-status")!).getAllByRole("button", { name })).toHaveLength(1);
      if (carry) {
        const createSection = document.getElementById("create-listing");
        expect(createSection).not.toBeNull();
        const createLink = within(createSection!).getByRole("button", { name });
        expect(createLink.getAttribute("type")).toBe("button");
      }
      fireEvent.click(statusLink);
      await waitFor(() => expect(document.getElementById("commission-checkout")).not.toBeNull());
      expect(document.getElementById("commission-status")?.hidden).toBe(true);
      expect(routerPush).not.toHaveBeenCalled();
      const fetchCalls = vi.mocked(fetch).mock.calls;
      expect(fetchCalls.some(([, init]) => init?.method === "POST")).toBe(false);
    });
    it.each(["commission-payment", "commission-checkout", "commission-status"])("reveals the same checkout from the %s anchor", async (anchor) => {
      window.history.replaceState({}, "", "/" + locale + "/usdt-exchange#" + anchor);
      render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
      await waitFor(() => expect(document.getElementById("commission-checkout")).not.toBeNull());
      expect(document.getElementById("commission-status")?.hidden).toBe(true);
      expect(document.querySelectorAll("#commission-checkout")).toHaveLength(1);
      expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    });
    it("does not ask a seller with no commission due to pay", async () => {
      records = [];
      render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
      await waitFor(() => {
        const status = document.getElementById("commission-status");
        expect(status?.textContent).toContain(locale === "ar" ? "لا توجد عمولة مستحقة حالياً." : "No commission due.");
      });
      expect(screen.queryByRole("button", { name: locale === "ar" ? "دفع العمولة" : "Pay commission" })).toBeNull();
    });
  });
});
