import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsdtExchangePage, readApiErrorMessage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { listingCommissionRequiredMessage } from "@/lib/listing-commission-policy";

// This large workspace renders asynchronously; allow shared CI workers to settle
// mocked fetches without weakening any payment or navigation assertions.
configure({ asyncUtilTimeout: 5_000 });

const routerPush = vi.fn();
const navigationState = vi.hoisted(() => ({ search: "" }));

vi.mock("next/image", () => ({
  default: () => <span data-testid="next-image" />,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigationState.search),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: routerPush,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const seller = {
  id: "seller-commission-ui",
  fullName: "Wasim Seller",
  email: "wasim@example.test",
  role: "approved_seller" as const,
  roles: ["approved_seller" as const, "buyer" as const],
  sellerStatus: "approved_seller" as const,
  sellerApprovalVerified: true,
  whatsappNumber: "",
  preferredNetworks: [],
  preferredPaymentMethods: [],
  profilePhotoUrl: "",
  languages: ["English"],
  bio: "",
  country: "Israel",
  city: "",
  onlineStatus: "online" as const,
  availabilityStatus: "available" as const,
  createdAt: "2026-09-04T00:00:00.000Z",
};

const suspendedSeller = {
  ...seller,
  role: "buyer" as const,
  roles: ["buyer" as const],
  sellerStatus: "suspended" as const,
};

let commissionRecordVerification: {
  paymentVerificationStatus?: "pending_verification" | "verified" | "failed";
  paymentVerificationNotes?: string;
  paymentSignature?: string;
  paymentSubmittedAt?: string;
  paymentExpectedAmountMode?: "unique_v1" | "legacy_base";
} = {};

type MockPayableCommission = {
  commissionId: string;
  amountDue: number;
  paymentAmountDue: number;
  relatedRequestId?: string;
  relatedTradeId?: string;
  relatedTradeDisplayNumber?: number;
  dueAt: string;
  source?: string;
  issueReason?: string;
  paymentVerificationStatus?: "pending_verification" | "verified" | "failed";
  paymentVerificationNotes?: string;
  paymentSignature?: string;
  paymentSubmittedAt?: string;
  paymentExpectedAmountMode?: "unique_v1" | "legacy_base";
};

let commissionRecordsOverride: MockPayableCommission[] | null = null;
let commissionDueStatus: "pending" | "overdue" = "pending";
let workspaceCanCreateListingOverride: boolean | null = null;
let workspaceOpenListingCount = 0;
let workspaceBlockedReasonOverride: string | null = null;
let commissionPaymentResponse: {
  verification: { verified: boolean; pending?: boolean; notes: string };
} = { verification: { verified: false, pending: true, notes: "Waiting for TRON final confirmation." } };
let commissionPaymentSideEffect: ((commissionId: string) => void) | null = null;
let notificationStreamListener: EventListener | null = null;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function legacyWithin(panel: HTMLElement) {
  const details = panel.querySelector<HTMLDetailsElement>('[data-testid="commission-previous-payment-instructions"]');
  if (details && !details.open) fireEvent.click(details.querySelector("summary")!);
  return within(panel);
}

async function selectPreviousCommission(commissionId: string, isAr = false) {
  if (!document.querySelector('[data-testid="commission-previous-payment-instructions"]')) {
    fireEvent.click(within(document.getElementById("commission-status")!).getByRole("button", { name: isAr ? "دفع العمولة" : "Pay commission", hidden: true }));
  }
  const panel = await waitFor(() => {
    const element = document.getElementById("commission-payment");
    expect(element).not.toBeNull();
    return element!;
  });
  const select = legacyWithin(panel).getByLabelText(isAr ? "سجل الدفعة السابقة" : "Earlier payment record");
  fireEvent.change(select, { target: { value: commissionId } });
}

describe("seller commission Pay commission", () => {
  beforeEach(() => {
    routerPush.mockReset();
    navigationState.search = "";
    commissionRecordVerification = {};
    commissionRecordsOverride = null;
    commissionDueStatus = "pending";
    workspaceCanCreateListingOverride = null;
    workspaceOpenListingCount = 0;
    workspaceBlockedReasonOverride = null;
    commissionPaymentResponse = { verification: { verified: false, pending: true, notes: "Waiting for TRON final confirmation." } };
    commissionPaymentSideEffect = null;
    notificationStreamListener = null;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("max-width: 768px"),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(globalThis, "EventSource", {
      configurable: true,
      writable: true,
      value: class {
        addEventListener(type: string, listener: EventListener) {
          if (type === "notifications") notificationStreamListener = listener;
        }
        removeEventListener(type: string, listener: EventListener) {
          if (type === "notifications" && notificationStreamListener === listener) notificationStreamListener = null;
        }
        close() {}
      },
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/alpha-exchange/commissions/pay")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { commissionId?: string };
        commissionPaymentSideEffect?.(body.commissionId ?? "");
        return jsonResponse(commissionPaymentResponse);
      }
      if (url.includes("/api/alpha-exchange/my-listings")) {
        const defaultRecords: MockPayableCommission[] = [{
          commissionId: "commission-trade-93",
          amountDue: 7,
          paymentAmountDue: 7.000001,
          relatedRequestId: "request-trade-93",
          relatedTradeId: "trade-93",
          relatedTradeDisplayNumber: 93,
          dueAt: "2026-09-11T00:00:00.000Z",
          ...commissionRecordVerification,
        }];
        const payableRecords = commissionRecordsOverride ?? defaultRecords;
        const requestedCommissionId = new URL(url, window.location.origin).searchParams.get("commissionId");
        const primaryRecord = requestedCommissionId
          ? payableRecords.find((record) => record.commissionId === requestedCommissionId)
          : payableRecords[0];
        const totalAmountDue = payableRecords.reduce((sum, record) => sum + record.amountDue, 0);
        const canCreateListing = workspaceCanCreateListingOverride ?? payableRecords.length === 0;
        return jsonResponse({
          listings: [],
          summary: {
            activeListingLimit: 2,
            openListingCount: workspaceOpenListingCount,
            openTradeCount: 0,
            pendingCommissionCount: payableRecords.length,
            canCreateListing,
            blockedReason: !canCreateListing
              ? workspaceBlockedReasonOverride ?? listingCommissionRequiredMessage()
              : null,
          },
          commissionStatus: {
            status: payableRecords.length > 0 ? commissionDueStatus : "clear",
            pendingCount: payableRecords.length,
            amountDue: totalAmountDue,
            totalAmountDue,
            payableAmountDue: primaryRecord?.paymentAmountDue ?? 0,
            commissionId: primaryRecord?.commissionId,
            relatedRequestId: primaryRecord?.relatedRequestId,
            relatedTradeId: primaryRecord?.relatedTradeId,
            relatedTradeDisplayNumber: primaryRecord?.relatedTradeDisplayNumber,
            dueAt: primaryRecord?.dueAt,
            source: primaryRecord?.source,
            issueReason: primaryRecord?.issueReason,
            selectionError: requestedCommissionId && !primaryRecord
              ? "The requested commission is not available for payment."
              : undefined,
            payableRecords,
          },
          commissionWalletConfiguration: {
            TRC20: { available: true, error: null },
          },
        });
      }
      if (url.includes("/api/alpha-exchange/listings")) return jsonResponse({ listings: [] });
      if (url.includes("/api/alpha-exchange/purchase-requests")) return jsonResponse({ requests: [] });
      if (url.includes("/api/alpha-exchange/discord-sharing")) {
        return jsonResponse({ serverTime: new Date().toISOString(), nextEligibleAt: null, cooldownSecondsRemaining: 0, linked: false, available: false, listings: [] });
      }
      if (url.includes("/api/alpha-exchange/seller-application")) return jsonResponse({ application: null });
      if (url.includes("/api/alpha-exchange/notification-preferences")) {
        return jsonResponse({ preferences: { inApp: true, email: true, sms: false } });
      }
      if (url.includes("/api/alpha-exchange/notifications")) {
        return jsonResponse({ notifications: [], activity: [], unreadCount: 0 });
      }
      return jsonResponse({});
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(["en", "ar"] as const)("shows a clear commission-first listing notice and payment action in %s", async (locale) => {
    workspaceCanCreateListingOverride = true; // A stale permissive summary cannot overrule unpaid debt.
    render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
    const isAr = locale === "ar";
    const createSection = await waitFor(() => {
      const section = document.getElementById("create-listing")!;
      expect(section?.textContent).toContain(listingCommissionRequiredMessage(isAr));
      return within(section);
    });
    expect((createSection.getByRole("button", { name: isAr ? "متابعة إلى الدفع" : "Continue to payment" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(createSection.getByRole("button", { name: /Pay commission|دفع العمولة/ }));
    await waitFor(() => expect(document.getElementById("commission-payment")).not.toBeNull());
    const localized = await readApiErrorMessage(jsonResponse({ error: listingCommissionRequiredMessage() }, 400), isAr ? "تعذر تحديث العرض" : "Unable to update listing");
    expect(localized).toBe(listingCommissionRequiredMessage(isAr));
  });

  it.each(["en", "ar"] as const)("keeps the open-listing limit separate from clear commissions in %s", async (locale) => {
    commissionRecordsOverride = [];
    workspaceCanCreateListingOverride = false;
    workspaceOpenListingCount = 2;
    workspaceBlockedReasonOverride = "You already have 2 open listings, including listings awaiting review. Close one before creating another.";
    render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
    const isAr = locale === "ar";
    const commissionStatus = await waitFor(() => {
      const section = document.getElementById("commission-status")!;
      expect(section?.textContent).toContain(isAr ? "لا توجد عمولة مستحقة حالياً." : "No commission due.");
      return section;
    });
    expect(commissionStatus.textContent).toContain(isAr ? "لا يلزمك دفع أي عمولة حالياً" : "No commission payment is required now");
    expect(commissionStatus.textContent).not.toMatch(/مساحة عمل البائع مقيدة|Your seller account is temporarily restricted|You already have 2 open listings/);
    expect(within(commissionStatus).queryByRole("button", { name: /Pay commission|دفع العمولة/ })).toBeNull();

    const createSection = within(document.getElementById("create-listing")!);
    expect(createSection.getByText(isAr ? "وصلت إلى الحد الأقصى للعروض المفتوحة" : "Open listing limit reached")).toBeTruthy();
    expect(createSection.getByText(isAr ? /عدد العروض المفتوحة: 2. الحد الأقصى: 2. يشمل ذلك العروض بانتظار المراجعة/ : workspaceBlockedReasonOverride)).toBeTruthy();
    expect(createSection.getByRole("button", { name: isAr ? "إدارة العروض" : "Manage Listings" })).toBeTruthy();
    expect(createSection.queryByText(isAr ? "🔒 العرض جاهز بعد تسوية العمولة" : "🔒 Listing unlocks after payment")).toBeNull();
    expect((createSection.getByRole("button", { name: isAr ? "متابعة إلى الدفع" : "Continue to payment" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["en", "ar"] as const)("keeps overdue Pay Now available to suspended sellers in %s", async (locale) => {
    commissionDueStatus = "overdue";
    render(<UsdtExchangePage locale={locale} initialSessionUser={suspendedSeller} />);
    const status = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain(locale === "ar" ? "العمولة متأخرة" : "Commission Overdue");
      return element!;
    });
    fireEvent.click(within(status).getByRole("button", { name: locale === "ar" ? "دفع العمولة" : "Pay commission" }));
    await waitFor(() => expect(document.getElementById("commission-payment")?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT"));
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("opens the exact payment panel in place from both mobile buttons", async () => {
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);

    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("7.00 USDT");
      return element!;
    });

    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));

    const firstPanel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("Commission Payment");
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.textContent).toBe("≈ 7.00 USDT");
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT");
      expect(element?.querySelector('[data-testid="commission-exact-payment-detail"]')?.textContent).toBe("7.000001 USDT");
      return element!;
    });
    expect(routerPush).not.toHaveBeenCalled();

    fireEvent.click(legacyWithin(firstPanel).getByRole("button", { name: "Copy exact commission amount" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("7.000001"));

    fireEvent.click(legacyWithin(firstPanel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    await waitFor(() => {
      expect(firstPanel.textContent).toContain("TRC20");
      expect(firstPanel.textContent).toContain("TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8");
      expect(legacyWithin(firstPanel).getByPlaceholderText("TRC20 TxID or BEP20 0x hash")).not.toBeNull();
    });

    fireEvent.click(legacyWithin(firstPanel).getByRole("button", { name: "Close commission payment" }));
    await waitFor(() => expect(document.querySelector('[data-testid="commission-previous-payment-instructions"]')).toBeNull());
    expect(document.getElementById("commission-checkout")).not.toBeNull();

    const createListing = document.getElementById("create-listing");
    expect(createListing).not.toBeNull();
    fireEvent.click(within(createListing!).getByRole("button", { name: "Pay commission" }));

    await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT");
    });
    expect(routerPush).not.toHaveBeenCalled();
  });

  it.each([
    { amountDue: 7.89, paymentAmountDue: 7.890001, balance: "7.89 USDT", exact: "7.890001" },
    { amountDue: 0.18, paymentAmountDue: 0.180001, balance: "0.18 USDT", exact: "0.180001" },
    { amountDue: 0.002, paymentAmountDue: 0.002001, balance: "0.00 USDT", exact: "0.002001" },
    { amountDue: 8.304056, paymentAmountDue: 8.304057, balance: "8.30 USDT", exact: "8.304057" },
  ])("preserves the fractional commission balance $balance and exact copy amount", async ({ amountDue, paymentAmountDue, balance, exact }) => {
    commissionRecordsOverride = [{
      commissionId: "fractional-commission",
      amountDue,
      paymentAmountDue,
      dueAt: "2026-09-15T00:00:00.000Z",
    }];
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);

    const status = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain(balance);
      return element!;
    });
    fireEvent.click(within(status).getByRole("button", { name: "Pay commission" }));

    const panel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe(`${exact} USDT`);
      return element!;
    });
    fireEvent.click(legacyWithin(panel).getByRole("button", { name: "Copy exact commission amount" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(exact));
  });

  it("refreshes an already-open seller workspace when an admin issues a commission", async () => {
    commissionRecordsOverride = [];
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);

    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain("No commission due");
      expect(notificationStreamListener).not.toBeNull();
      return element!;
    });

    commissionRecordsOverride = [{
      commissionId: "commission-admin-1",
      amountDue: 12.5,
      paymentAmountDue: 12.500001,
      dueAt: "2026-09-15T00:00:00.000Z",
      source: "admin_manual",
      issueReason: "Documented seller adjustment",
    }];
    act(() => {
      notificationStreamListener?.(new MessageEvent("notifications", {
        data: JSON.stringify({
          unreadCount: 1,
          notifications: [{
            id: "notification-admin-commission-1",
            userId: seller.id,
            category: "trade",
            title: "Commission payment required",
            message: "An administrator issued a commission.",
            isRead: false,
            reason: "commission_payment_due",
            actionHref: "/usdt-exchange?commission=pay&commissionId=commission-admin-1#commission-payment",
            createdAt: "2026-09-12T00:00:00.000Z",
          }],
        }),
      }));
    });

    await waitFor(() => {
      expect(commissionStatus.textContent).toContain("Commission Due");
      expect(commissionStatus.textContent).toContain("12.50 USDT");
      expect(within(commissionStatus).getByRole("button", { name: "Pay commission" })).not.toBeNull();
    });
  });

  it.each(["en", "ar"] as const)("distinguishes carried and manual obligations and localizes the carried reason in %s", async (locale) => {
    commissionRecordsOverride = [
      { commissionId: "carry-1", source: "tolerance_carry_forward", amountDue: 2, paymentAmountDue: 2.000001,
        dueAt: "2026-09-15T00:00:00.000Z", issueReason: "Unpaid balance from an earlier verified commission payment. This is not an additional trading fee." },
      { commissionId: "manual-1", source: "admin_manual", amountDue: 9, paymentAmountDue: 9.000001,
        dueAt: "2026-09-15T00:00:00.000Z", issueReason: "Documented seller adjustment" },
    ];
    render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
    const isAr = locale === "ar";
    await waitFor(() => expect(document.getElementById("commission-status")?.textContent).toContain("11.00 USDT"));
    expect(document.getElementById("commission-status")?.textContent).toContain(isAr
      ? "رصيد غير مدفوع من دفعة عمولة سابقة تم التحقق منها. هذه ليست رسوم تداول إضافية."
      : "Unpaid balance from an earlier verified commission payment. This is not an additional trading fee.");
    await selectPreviousCommission("manual-1", isAr);
    const select = legacyWithin(document.getElementById("commission-payment")!).getByLabelText(isAr ? "سجل الدفعة السابقة" : "Earlier payment record");
    expect(within(select).getByRole("option", { name: isAr ? /عمولة صادرة عن الإدارة/ : /Admin-issued commission/ }).textContent).toContain("9.000001 USDT");
    expect(within(select).getByRole("option", { name: isAr ? /رصيد عمولة مرحّل/ : /Carried commission balance/ }).textContent).toContain("2.000001 USDT");
    await waitFor(() => expect(document.getElementById("commission-payment")?.textContent).toContain("Documented seller adjustment"));
  });

  it("shows a trade-less manual commission as admin-issued and keeps it payable", async () => {
    commissionRecordsOverride = [{
      commissionId: "commission-admin-2",
      amountDue: 9,
      paymentAmountDue: 9.000001,
      dueAt: "2026-09-15T00:00:00.000Z",
      source: "admin_manual",
      issueReason: "Seller support adjustment approved by administration",
    }];
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);

    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain("Admin-issued commission");
      expect(element?.textContent).toContain("Seller support adjustment approved by administration");
      expect(element?.textContent).not.toContain("Trade reference");
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));

    const paymentPanel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element?.textContent).toContain("Admin-issued commission");
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("9.000001 USDT");
      return element!;
    });
    fireEvent.click(legacyWithin(paymentPanel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    expect(paymentPanel.textContent).toContain("TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8");
  });

  it("keeps a suspended seller in the payment workspace while listing creation stays blocked", async () => {
    navigationState.search = "commission=pay&commissionId=commission-trade-93";
    // Exercise the client-side status guard even if a stale workspace summary
    // incorrectly claims listing creation is available.
    workspaceCanCreateListingOverride = true;

    render(<UsdtExchangePage locale="en" initialSessionUser={suspendedSeller} workspaceMode="seller" />);

    const paymentPanel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT");
      return element!;
    });
    fireEvent.click(legacyWithin(paymentPanel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    expect(paymentPanel.textContent).toContain("TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8");
    expect(document.body.textContent).toContain("Seller account suspended");
    expect(fetch).toHaveBeenCalledWith(
      "/api/alpha-exchange/my-listings?commissionId=commission-trade-93",
      expect.objectContaining({ cache: "no-store" }),
    );

    const createListing = document.getElementById("create-listing");
    expect(createListing).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish listing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create Listing" })).toBeNull();
  });

  it("reacts to a commission reminder routed onto an already-mounted exchange page", async () => {
    const view = render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);

    await waitFor(() => {
      expect(document.getElementById("commission-status")).not.toBeNull();
    });
    expect(document.getElementById("commission-payment")).toBeNull();

    navigationState.search = "commission=pay&commissionId=commission-trade-93";
    view.rerender(<UsdtExchangePage locale="en" initialSessionUser={seller} />);

    await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT");
    });
    expect(document.getElementById("commission-payment")?.textContent).toContain("TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8");
  });

  it("opens the exact address while unrelated workspace requests never finish", async () => {
    navigationState.search = "commission=pay&commissionId=commission-trade-93";
    const original = vi.mocked(fetch).getMockImplementation()!;
    let finishPayment!: () => void;
    const gate = new Promise<void>((resolve) => { finishPayment = resolve; });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("discord-sharing") || (url.includes("my-listings") && !url.includes("commissionId="))) return new Promise<Response>(() => {});
      if (url.includes("my-listings?commissionId=")) await gate;
      return original(input, init);
    });
    const view = render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/alpha-exchange/my-listings?commissionId=commission-trade-93", expect.anything()));
    view.rerender(<UsdtExchangePage locale="en" initialSessionUser={{ ...seller }} />);
    await act(async () => { finishPayment(); });
    await waitFor(() => {
      const panel = document.getElementById("commission-payment");
      expect(panel?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT");
      expect(panel?.textContent).toContain("TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8");
    });
  });

  it("keeps the requested commission when a slower general workspace response arrives", async () => {
    navigationState.search = "commission=pay&commissionId=commission-trade-94";
    commissionRecordsOverride = [
      { commissionId: "commission-trade-93", amountDue: 7, paymentAmountDue: 7.000001, dueAt: "2026-09-11T00:00:00Z" },
      { commissionId: "commission-trade-94", amountDue: 9, paymentAmountDue: 9.000002, dueAt: "2026-09-12T00:00:00Z" },
    ];
    const original = vi.mocked(fetch).getMockImplementation()!;
    let finishGeneral!: () => void;
    const gate = new Promise<void>((resolve) => { finishGeneral = resolve; });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).includes("my-listings") && !String(input).includes("commissionId=")) await gate;
      return original(input, init);
    });
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    await waitFor(() => expect(document.getElementById("commission-payment")?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("9.000002 USDT"));
    await act(async () => { finishGeneral(); });
    await waitFor(() => expect(document.getElementById("commission-status")).not.toBeNull());
    expect(document.getElementById("commission-payment")?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("9.000002 USDT");
  });

  it("restores a pending verification banner and still accepts a replacement TxID", async () => {
    commissionRecordVerification = {
      paymentVerificationStatus: "pending_verification",
      paymentVerificationNotes: "Waiting for TRON final confirmation.",
      paymentSignature: "a".repeat(64),
      paymentSubmittedAt: "2026-09-10T12:30:00.000Z",
      paymentExpectedAmountMode: "unique_v1",
    };

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("7.00 USDT");
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));

    const panel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      expect(within(element!).getByTestId("commission-payment-pending").textContent).toContain("Payment verification pending");
      return element!;
    });
    expect(panel.textContent).toContain("Waiting for TRON final confirmation.");
    expect(panel.textContent).toContain("aaaaaaaa…aaaaaaaa");
    expect(panel.textContent).toContain("paste a replacement transaction ID below");

    fireEvent.click(legacyWithin(panel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    const input = legacyWithin(panel).getByPlaceholderText("TRC20 TxID or BEP20 0x hash") as HTMLInputElement;
    const replacementTxId = "b".repeat(64);
    fireEvent.change(input, { target: { value: replacementTxId } });
    expect(input.value).toBe(replacementTxId);
    expect((legacyWithin(panel).getByRole("button", { name: "Verify Payment" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps a grandfathered pending payment bound to its original TxID", async () => {
    commissionRecordVerification = {
      paymentVerificationStatus: "pending_verification",
      paymentVerificationNotes: "Waiting for TRON final confirmation.",
      paymentSignature: "a".repeat(64),
      paymentSubmittedAt: "2026-09-10T12:30:00.000Z",
      paymentExpectedAmountMode: "legacy_base",
    };

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("7.00 USDT");
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));

    const panel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      return element!;
    });
    const pending = legacyWithin(panel).getByTestId("commission-payment-pending");
    expect(pending.textContent).toContain("original TxID is bound");
    expect(pending.textContent).toContain("Automatic verification will continue");
    expect(pending.textContent).toContain("do not pay again");
    expect(pending.textContent).toContain("contact Alpha Traders support");
    expect(panel.textContent).not.toContain("paste a replacement transaction ID below");
    expect(panel.textContent).not.toContain("Pay this commission");
    expect(legacyWithin(panel).queryByRole("button", { name: "Copy exact commission amount" })).toBeNull();
    expect(legacyWithin(panel).queryByRole("button", { name: /Crypto Exchange or Broker/i })).toBeNull();
    expect(legacyWithin(panel).queryByPlaceholderText("TRC20 TxID or BEP20 0x hash")).toBeNull();
    expect(legacyWithin(panel).queryByRole("button", { name: "Verify Payment" })).toBeNull();
  });

  it("restores a failed verification reason and prompts for the corrected TxID", async () => {
    commissionRecordVerification = {
      paymentVerificationStatus: "failed",
      paymentVerificationNotes: "The transfer amount did not exactly match the requested commission.",
      paymentSignature: "c".repeat(64),
      paymentSubmittedAt: "2026-09-10T12:35:00.000Z",
    };

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("7.00 USDT");
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));

    const panel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      expect(within(element!).getByTestId("commission-payment-failed").textContent).toContain("Payment verification failed");
      return element!;
    });
    expect(panel.textContent).toContain("The transfer amount did not exactly match the requested commission.");
    expect(panel.textContent).toContain("cccccccc…cccccccc");
    expect(panel.textContent).toContain("paste the correct transaction ID below");

    fireEvent.click(legacyWithin(panel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    const input = legacyWithin(panel).getByPlaceholderText("TRC20 TxID or BEP20 0x hash") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "d".repeat(64) } });
    expect(input.value).toBe("d".repeat(64));
    expect((legacyWithin(panel).getByRole("button", { name: "Verify Payment" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps a pending submission bound to the selected commission when several dues exist", async () => {
    commissionRecordsOverride = [
      {
        commissionId: "commission-trade-93",
        amountDue: 7,
        paymentAmountDue: 7.000001,
        relatedRequestId: "request-trade-93",
        relatedTradeId: "trade-93",
        relatedTradeDisplayNumber: 93,
        dueAt: "2026-09-11T00:00:00.000Z",
      },
      {
        commissionId: "commission-trade-94",
        amountDue: 8,
        paymentAmountDue: 8.000001,
        relatedRequestId: "request-trade-94",
        relatedTradeId: "trade-94",
        relatedTradeDisplayNumber: 94,
        dueAt: "2026-09-12T00:00:00.000Z",
      },
    ];
    commissionPaymentSideEffect = (commissionId) => {
      commissionRecordsOverride = (commissionRecordsOverride ?? []).map((record) => record.commissionId === commissionId
        ? {
            ...record,
            paymentVerificationStatus: "pending_verification",
            paymentVerificationNotes: "Waiting for TRON final confirmation.",
            paymentSignature: "e".repeat(64),
            paymentSubmittedAt: "2026-09-10T13:00:00.000Z",
          }
        : record);
    };

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("Choose your network and follow payment in one place.");
      return element!;
    });
    await selectPreviousCommission("commission-trade-94");
    const panel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("8.000001 USDT");
      return element!;
    });
    fireEvent.click(legacyWithin(panel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    fireEvent.change(legacyWithin(panel).getByPlaceholderText("TRC20 TxID or BEP20 0x hash"), {
      target: { value: "e".repeat(64) },
    });
    fireEvent.click(legacyWithin(panel).getByRole("button", { name: "Verify Payment" }));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/alpha-exchange/my-listings?commissionId=commission-trade-94",
        expect.objectContaining({ cache: "no-store" }),
      );
      const refreshedPanel = document.getElementById("commission-payment");
      expect(refreshedPanel?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("8.000001 USDT");
      expect((legacyWithin(refreshedPanel!).getByLabelText("Earlier payment record") as HTMLSelectElement).value).toBe("commission-trade-94");
      expect(legacyWithin(refreshedPanel!).getByTestId("commission-payment-pending")).not.toBeNull();
      expect(legacyWithin(refreshedPanel!).getByRole("button", { name: "Verify Payment" })).not.toBeNull();
    });
  });

  it("retires the obsolete legacy form after verification while preserving automatic checkout", async () => {
    commissionRecordsOverride = [{
      commissionId: "commission-trade-93",
      amountDue: 7,
      paymentAmountDue: 7.000001,
      relatedRequestId: "request-trade-93",
      relatedTradeId: "trade-93",
      relatedTradeDisplayNumber: 93,
      dueAt: "2026-09-11T00:00:00.000Z",
    }];
    commissionPaymentResponse = {
      verification: { verified: true, notes: "Verified on TRON." },
    };
    let settleOnSubmit = false;
    commissionPaymentSideEffect = () => {
      if (settleOnSubmit) commissionRecordsOverride = [];
    };

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element).not.toBeNull();
      expect(element?.textContent).toContain("7.00 USDT");
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));
    const panel = await waitFor(() => {
      const element = document.getElementById("commission-payment");
      expect(element).not.toBeNull();
      return element!;
    });
    fireEvent.click(legacyWithin(panel).getByRole("button", { name: /Crypto Exchange or Broker/i }));
    fireEvent.change(legacyWithin(panel).getByPlaceholderText("TRC20 TxID or BEP20 0x hash"), {
      target: { value: "f".repeat(64) },
    });
    settleOnSubmit = true;
    fireEvent.click(legacyWithin(panel).getByRole("button", { name: "Verify Payment" }));

    await waitFor(() => {
      expect(document.getElementById("commission-checkout")).not.toBeNull();
      expect(document.querySelector('[data-testid="commission-previous-payment-instructions"]')).toBeNull();
      expect(document.body.textContent).toContain("Payment verified. All commission dues are settled");
      expect(document.body.textContent).not.toContain("0.000000 USDT");
    });
  });

  it("keeps selling unlocked if an older overdue workspace read finishes after automatic settlement", async () => {
    commissionDueStatus = "overdue";
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const card = await waitFor(() => {
      const current = document.getElementById("commission-status");
      expect(current?.textContent).toContain("Commission Overdue");
      expect(notificationStreamListener).not.toBeNull();
      return current!;
    });
    const original = vi.mocked(fetch).getMockImplementation()!;
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let delayed = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await original(input, init);
      if (!delayed && String(input).includes("/my-listings")) {
        delayed = true;
        await hold;
      }
      return response;
    });
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(delayed).toBe(true));
    commissionRecordsOverride = [];
    act(() => {
      notificationStreamListener?.(new MessageEvent("notifications", {
        data: JSON.stringify({ notifications: [{ id: "final", userId: seller.id, reason: "commission_payment_verified",
          createdAt: "2026-12-01T10:00:00Z", category: "trade", title: "Payment verified", isRead: false }] }),
      }));
    });
    await waitFor(() => expect(card.textContent).toContain("No commission due"));
    await act(async () => { release(); await hold; });
    expect(card.textContent).toContain("No commission due");
    expect(document.getElementById("create-listing")?.textContent).not.toContain("Listing unlocks after payment");
  });

  it.each(["focus", "interval", "notification"])("settles an automatic payment without a submitted TxID on %s refresh", async (refreshMethod) => {
    if (refreshMethod === "interval") vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain("7.00 USDT");
      expect(notificationStreamListener).not.toBeNull();
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));
    await waitFor(() => expect(document.getElementById("commission-payment")?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT"));

    commissionRecordsOverride = [];
    if (refreshMethod === "interval") {
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    } else if (refreshMethod === "focus") {
      fireEvent(window, new Event("focus"));
    } else {
      act(() => {
        notificationStreamListener?.(new MessageEvent("notifications", {
          data: JSON.stringify({
            unreadCount: 1,
            notifications: [{
              id: "notification-final-commission-paid",
              userId: seller.id,
              category: "trade",
              title: "Commission payment verified",
              message: "All commission dues are settled.",
              isRead: false,
              reason: "commission_payment_verified",
              actionHref: "/usdt-exchange",
              createdAt: "2026-09-12T00:00:00.000Z",
            }],
          }),
        }));
      });
    }

    await waitFor(() => {
      expect(document.getElementById("commission-checkout")).not.toBeNull();
      expect(document.querySelector('[data-testid="commission-previous-payment-instructions"]')).toBeNull();
      expect(document.body.textContent).toContain("Payment verified. All commission dues are settled.");
      expect(commissionStatus.textContent).toContain("No commission due");
      expect(document.body.textContent).not.toContain("0.000000 USDT");
    });
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/commissions/pay"))).toBe(false);
  });

  it("retires settled legacy instructions on notification refresh without switching to the remaining commission", async () => {
    const remainingRecord: MockPayableCommission = {
      commissionId: "commission-trade-93",
      amountDue: 7,
      paymentAmountDue: 7.000001,
      relatedTradeDisplayNumber: 93,
      dueAt: "2026-09-11T00:00:00.000Z",
    };
    commissionRecordsOverride = [remainingRecord, {
      commissionId: "commission-trade-94",
      amountDue: 8,
      paymentAmountDue: 8.000001,
      relatedTradeDisplayNumber: 94,
      dueAt: "2026-09-12T00:00:00.000Z",
    }];
    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain("Choose your network and follow payment in one place.");
      expect(notificationStreamListener).not.toBeNull();
      return element!;
    });
    await selectPreviousCommission("commission-trade-94");
    await waitFor(() => expect(document.getElementById("commission-payment")?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("8.000001 USDT"));

    commissionRecordsOverride = [remainingRecord];
    act(() => {
      notificationStreamListener?.(new MessageEvent("notifications", {
        data: JSON.stringify({
          unreadCount: 1,
          notifications: [{
            id: "notification-commission-paid-94",
            userId: seller.id,
            category: "trade",
            title: "Commission payment verified",
            message: "Your payment was verified. One commission remains due.",
            isRead: false,
            reason: "commission_payment_due",
            actionHref: "/usdt-exchange?commission=pay&commissionId=commission-trade-93#commission-payment",
            createdAt: "2026-09-12T00:00:00.000Z",
          }],
        }),
      }));
    });

    await waitFor(() => {
      expect(document.getElementById("commission-checkout")).not.toBeNull();
      expect(document.querySelector('[data-testid="commission-previous-payment-instructions"]')).toBeNull();
      expect(document.body.textContent).toContain("Select the next outstanding commission when you are ready.");
      expect(document.body.textContent).not.toContain("0.000000 USDT");
      expect(commissionStatus.textContent).toContain("7.00 USDT");
    });
    // Remaining debt is available only after an explicit new selection.
    fireEvent.click(within(document.getElementById("create-listing")!).getByRole("button", { name: "Pay commission" }));
    await waitFor(() => expect(document.getElementById("commission-payment")?.querySelector('[data-testid="commission-exact-payment-amount"]')?.getAttribute("title")).toBe("7.000001 USDT"));
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/commissions/pay"))).toBe(false);
  });

  it("retires pending legacy instructions while automatic checkout remains available after settlement", async () => {
    commissionRecordVerification = {
      paymentVerificationStatus: "pending_verification",
      paymentVerificationNotes: "Waiting for TRON final confirmation.",
      paymentSignature: "a".repeat(64),
      paymentSubmittedAt: "2026-09-10T12:30:00.000Z",
    };

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    const commissionStatus = await waitFor(() => {
      const element = document.getElementById("commission-status");
      expect(element?.textContent).toContain("7.00 USDT");
      return element!;
    });
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));
    await waitFor(() => {
      expect(within(document.getElementById("commission-payment")!).getByTestId("commission-payment-pending")).not.toBeNull();
    });

    commissionRecordsOverride = [];
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      expect(document.getElementById("commission-checkout")).not.toBeNull();
      expect(document.querySelector('[data-testid="commission-previous-payment-instructions"]')).toBeNull();
      expect(document.body.textContent).toContain("Payment verified. All commission dues are settled.");
      expect(document.body.textContent).not.toContain("0.000000 USDT");
    });
  });

  it("refreshes a pending commission after the seller returns to the page", async () => {
    commissionRecordVerification = {
      paymentVerificationStatus: "pending_verification",
      paymentVerificationNotes: "Waiting for TRON final confirmation.",
      paymentSignature: "a".repeat(64),
      paymentSubmittedAt: "2026-09-10T12:30:00.000Z",
    };
    const intervalSpy = vi.spyOn(window, "setInterval");

    render(<UsdtExchangePage locale="en" initialSessionUser={seller} />);
    await waitFor(() => {
      expect(document.getElementById("commission-status")).not.toBeNull();
      expect(intervalSpy).toHaveBeenCalledWith(expect.any(Function), 30_000);
    });
    const callsBeforeFocus = vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("/api/alpha-exchange/my-listings")).length;
    commissionRecordVerification = {
      paymentVerificationStatus: "failed",
      paymentVerificationNotes: "The submitted TxID was not found on TRON.",
      paymentSignature: "a".repeat(64),
      paymentSubmittedAt: "2026-09-10T12:30:00.000Z",
    };
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      const callsAfterFocus = vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("/api/alpha-exchange/my-listings")).length;
      expect(callsAfterFocus).toBeGreaterThan(callsBeforeFocus);
    });
    const commissionStatus = document.getElementById("commission-status")!;
    fireEvent.click(within(commissionStatus).getByRole("button", { name: "Pay commission" }));
    await waitFor(() => {
      expect(within(document.getElementById("commission-payment")!).getByTestId("commission-payment-failed").textContent)
        .toContain("The submitted TxID was not found on TRON.");
    });
    intervalSpy.mockRestore();
  });
});
