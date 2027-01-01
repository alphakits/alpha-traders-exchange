import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AlphaExchangeAdminDashboard } from "@/components/admin/alpha-exchange-admin-dashboard";

const navigationState = vi.hoisted(() => ({ search: "", router: { refresh: vi.fn() } }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigationState.search),
  useRouter: () => navigationState.router,
}));

const listing = {
  id: "listing-123",
  sellerDisplayName: "Verified Seller",
  availableAmount: "100",
  price: "3.70",
  network: "TRC20",
  bankName: null,
  status: "draft",
  expiresAt: null,
  lastRenewedAt: null,
  expiredAt: null,
  createdAt: "2026-08-22T00:00:00.000Z",
};

const smsDelivery = {
  id: "sms-test-1",
  eventKey: "trade-test:completed",
  eventType: "trade_completed",
  recipientUserId: "test-buyer",
  recipientPhoneMasked: "+97•••01",
  status: "delivered",
  retryCount: 0,
  createdAt: "2026-10-24T00:00:00Z",
  updatedAt: "2026-10-24T00:01:00Z",
  deliveredAt: "2026-10-24T00:01:00Z",
};

function adminPayload(
  listings = [listing],
  approvedSellers: Array<Record<string, unknown>> = [],
  commissionRecords: Array<Record<string, unknown>> = [],
) {
  return {
    users: [],
    applications: [],
    approvedSellers,
    listings,
    purchaseRequests: [],
    commissionRecords,
    auditLogs: [],
    notifications: [],
    privateBeta: {
      inviteCodes: [],
      inviteUses: [],
      pendingInvites: [],
      feedback: [],
      feedbackSummary: { mostCommonRequests: [], criticalBugs: 0, suggestions: 0, resolved: 0 },
      announcements: [],
    },
  };
}

function systemHealthPayload() {
  return {
    status: "degraded",
    checkedAt: "2026-09-03T20:00:00.000Z",
    durationMs: 24,
    release: "7d3dada9e916",
    environment: "production",
    checks: [{
      key: "marketplace_operations",
      label: "Marketplace operations",
      status: "degraded",
      detail: "One marketplace item requires owner attention.",
      latencyMs: 12,
    }],
    operations: {
      status: "attention",
      generatedAt: "2026-09-03T20:00:00.000Z",
      activeTrades: 2,
      pendingPriceOffers: 3,
      stalePriceOffers: 1,
      stalledTrades: 0,
      overdueUsdtReleases: 0,
      dataIntegrityIssues: 0,
      incidents: [{
        id: "stale-price-offer:request-1",
        kind: "stale_price_offer",
        severity: "warning",
        requestId: "request-1",
        tradeId: "trade-1",
        listingId: "listing-123",
        status: "pending",
        ageMinutes: 42,
      }],
    },
  };
}

describe("AlphaExchangeAdminDashboard admin destinations", () => {
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    navigationState.router.refresh.mockReset();
    sessionStorage.clear();
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.open = false; } });
    navigationState.search = "section=marketplace-listings&listing=listing-123";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload());
    }));
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    scrollIntoView.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["en", "ar"] as const)("uses the explicit media-free overview read for the owner (%s)", async locale => {
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === "/api/alpha-exchange/admin-prep?view=overview")).toBe(true));
  });

  it("retains the existing read path for the nonowner component contract", async () => {
    render(<AlphaExchangeAdminDashboard />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input) === "/api/alpha-exchange/admin-prep")).toBe(true));
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("view=overview"))).toBe(false);
  });

  it.each(["en", "ar"] as const)("keeps independent evidence and full history reachable from the overview modal (%s)", async locale => {
    navigationState.search = "section=purchase-requests&requestId=overview-request&details=1";
    const purchaseRequests = [{ id: "overview-request", buyerId: "buyer-1", buyerName: "Buyer", sellerId: "seller-1", listingId: listing.id,
      status: "completed", usdtAmount: "100", fiatAmount: "320", currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      messages: [{ id: "image-only", message: "", createdAt: "2026-09-23T00:00:00.000Z" }], timeline: [],
      buyerEvidence: { id: "buyer-evidence", fileName: "buyer-receipt.png", mimeType: "image/png" },
      sellerEvidence: { id: "seller-evidence", fileName: "seller-receipt.pdf", mimeType: "application/pdf" },
      createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z" }];
    vi.mocked(fetch).mockImplementation(async () => Response.json({ ...adminPayload(), purchaseRequests }));
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    const dialog = await screen.findByRole("dialog", { name: locale === "ar" ? "تفاصيل طلب الشراء" : "Purchase Request Details" });
    expect(within(dialog).getByRole("link", { name: locale === "ar" ? "فتح سجل غرفة الصفقة" : "Open trade room history" }).getAttribute("href"))
      .toBe(`/${locale}/trade-room/overview-request?view=history`);
    for (const [side, extension] of [["buyer", "png"], ["seller", "pdf"]] as const) {
      fireEvent.click(within(dialog).getByRole("button", { name: `${side}-receipt.${extension}` }));
      const evidence = screen.getByRole("dialog", { name: `${side}-receipt.${extension}` });
      expect(within(evidence).getByRole("link", { name: locale === "ar" ? "تنزيل الملف" : "Download file" }).getAttribute("href"))
        .toBe(`/api/alpha-exchange/purchase-requests/overview-request/evidence/${side}-evidence`);
      fireEvent.click(within(evidence).getByRole("button", { name: locale === "ar" ? "إغلاق" : "Close" }));
    }
  });

  it.each(["en", "ar"] as const)("keeps account security reachable while the dashboard read is pending or unavailable (%s)", async locale => {
    navigationState.search = "";
    let finishRead!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(resolve => { finishRead = resolve; }));
    const view = render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    try {
      const queue = screen.getByRole("region", { name: locale === "ar" ? "قائمة متابعة المالك" : "Owner attention queue" });
      const security = within(queue).getByRole("link", { name: locale === "ar" ? "أمان حساب المالك" : "Owner account security" });
      expect(security.getAttribute("href")).toBe(`/${locale}/settings?tab=security`);
      expect(queue.getAttribute("aria-busy")).toBe("true");
      expect(within(queue).getByRole("status").textContent).toBe(locale === "ar" ? "جارٍ تحميل أولويات المتابعة…" : "Loading follow-up priorities…");
      expect(within(queue).queryByText("(0)")).toBeNull();
      expect(within(queue).queryByRole("button")).toBeNull();
      await act(async () => finishRead(new Response(null, { status: 503 })));
      expect(queue.getAttribute("aria-busy")).toBe("true");
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
      await act(async () => finishRead(new Response(null, { status: 503 })));
      expect(queue.getAttribute("aria-busy")).toBe("false");
      expect(within(queue).getByRole("link").getAttribute("href")).toBe(`/${locale}/settings?tab=security`);
      expect(within(queue).getByRole("status").textContent).toBe(locale === "ar" ? "أولويات المتابعة غير متاحة. أعد تحديث اللوحة." : "Follow-up priorities are unavailable. Refresh the dashboard.");
      expect(within(queue).queryByText("(0)")).toBeNull();
      expect(navigationState.router.refresh).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      await act(async () => finishRead(new Response(null, { status: 503 })));
    }
  });

  it("loads owner account data without waiting for the optional SMS request", async () => {
    let resolveSms!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("sms-deliveries")
      ? new Promise<Response>(resolve => { resolveSms = resolve; }) : Response.json(adminPayload()));
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByRole("heading", { name: "Marketplace Listings" })).toBeTruthy();
    await act(async () => resolveSms(Response.json({ deliveries: [] })));
  });

  it.each(["en", "ar"] as const)("shows SMS history loading until an empty read is confirmed (%s)", async locale => {
    navigationState.search = "section=sms-deliveries";
    let finishSms!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("sms-deliveries")
      ? new Promise<Response>(resolve => { finishSms = resolve; }) : Response.json(adminPayload()));
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    expect(await screen.findByText(locale === "ar" ? "جارٍ تحميل سجل رسائل SMS…" : "Loading SMS delivery history…")).toBeTruthy();
    const empty = locale === "ar" ? "لا توجد رسائل SMS مسجّلة بعد." : "No SMS deliveries recorded yet.";
    expect(screen.queryByText(empty)).toBeNull();
    await act(async () => finishSms(Response.json({ deliveries: [] })));
    expect(await screen.findByText(empty)).toBeTruthy();
  });

  it.each([
    ["en", "http"], ["ar", "http"], ["en", "transport"], ["ar", "transport"],
    ["en", "shape"], ["ar", "shape"],
  ] as const)("does not present failed SMS history as empty (%s, %s)", async (locale, failure) => {
    navigationState.search = "section=sms-deliveries";
    vi.mocked(fetch).mockImplementation(async input => {
      if (!String(input).includes("sms-deliveries")) return Response.json(adminPayload());
      if (failure === "transport") throw new TypeError("private provider diagnostic");
      return failure === "http" ? new Response(null, { status: 503 }) : Response.json({ deliveries: null });
    });
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    expect(await screen.findByText(locale === "ar" ? "تعذر تحميل سجل رسائل SMS. أعد المحاولة." : "SMS delivery history could not be loaded. Try again.")).toBeTruthy();
    expect(screen.queryByText(locale === "ar" ? "لا توجد رسائل SMS مسجّلة بعد." : "No SMS deliveries recorded yet.")).toBeNull();
    expect(screen.queryByText("private provider diagnostic")).toBeNull();
    expect(navigationState.router.refresh).not.toHaveBeenCalled();
  });

  it.each(["en", "ar"] as const)("retries SMS history with a read only and reports confirmed empty history (%s)", async locale => {
    navigationState.search = "section=sms-deliveries";
    let attempts = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (!String(input).includes("sms-deliveries")) return Response.json(adminPayload());
      return ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json({ deliveries: [] });
    });
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "إعادة تحميل سجل رسائل SMS" : "Retry SMS history" }));
    expect(await screen.findByText(locale === "ar" ? "لا توجد رسائل SMS مسجّلة بعد." : "No SMS deliveries recorded yet.")).toBeTruthy();
    expect(attempts).toBe(2);
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("admin-prep"))).toHaveLength(1);
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("renders a confirmed SMS history record with its masked recipient", async () => {
    navigationState.search = "section=sms-deliveries";
    vi.mocked(fetch).mockImplementation(async input => Response.json(String(input).includes("sms-deliveries")
      ? { deliveries: [smsDelivery] } : adminPayload()));
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByText(smsDelivery.recipientPhoneMasked)).toBeTruthy();
    expect(screen.getByText("Delivered")).toBeTruthy();
    expect(screen.queryByText("No SMS deliveries recorded yet.")).toBeNull();
  });

  it.each([
    null,
    { ...smsDelivery, updatedAt: "not-a-date" },
    { ...smsDelivery, lastError: { diagnostic: "not display text" } },
    { ...smsDelivery, status: "unknown" },
  ])("rejects a malformed SMS history row without rendering an empty-success state (%j)", async delivery => {
    navigationState.search = "section=sms-deliveries";
    vi.mocked(fetch).mockImplementation(async input => Response.json(String(input).includes("sms-deliveries")
      ? { deliveries: [delivery] } : adminPayload()));
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByText("SMS delivery history could not be loaded. Try again.")).toBeTruthy();
    expect(screen.queryByText("No SMS deliveries recorded yet.")).toBeNull();
  });

  it.each([401, 403])("clears owner records when SMS history confirms access loss (%s)", async status => {
    let finishSms!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("sms-deliveries")
      ? new Promise<Response>(resolve => { finishSms = resolve; }) : Response.json(adminPayload()));
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByText("Verified Seller")).toBeTruthy();
    await act(async () => finishSms(new Response(null, { status })));
    expect(screen.queryByText("Verified Seller")).toBeNull();
    expect(navigationState.router.refresh).toHaveBeenCalledTimes(1);
  });

  it.each(["success", "failure"])("ignores an older SMS history %s after a newer dashboard read", async result => {
    navigationState.search = "section=sms-deliveries";
    let finishOld!: (response: Response) => void;
    let smsReads = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (!String(input).includes("sms-deliveries")) return Response.json(adminPayload());
      if (++smsReads === 1) return new Promise<Response>(resolve => { finishOld = resolve; });
      return Response.json({ deliveries: [smsDelivery] });
    });
    const { rerender } = render(<AlphaExchangeAdminDashboard isOwner />);
    await screen.findByText("Loading SMS delivery history…");
    rerender(<AlphaExchangeAdminDashboard isOwner locale="ar" />);
    expect(await screen.findByText(smsDelivery.recipientPhoneMasked)).toBeTruthy();
    await act(async () => finishOld(result === "success"
      ? Response.json({ deliveries: [{ ...smsDelivery, id: "sms-old", recipientPhoneMasked: "+97•••99" }] })
      : new Response(null, { status: 503 })));
    expect(screen.getByText(smsDelivery.recipientPhoneMasked)).toBeTruthy();
    expect(screen.queryByText("+97•••99")).toBeNull();
    expect(screen.queryByText("SMS delivery history could not be loaded. Try again.")).toBeNull();
    expect(screen.queryByText("تعذر تحميل سجل رسائل SMS. أعد المحاولة.")).toBeNull();
  });

  it("shows buyer and suspended-account names beside AT IDs in audit and notification history", async () => {
    navigationState.search = "section=audit-logs";
    const buyer = { id: "identity-buyer", fullName: "AT-100001 (Private Buyer)", role: "buyer" };
    const suspended = { id: "identity-suspended", fullName: "AT-200002 (Private Suspended Seller)", role: "buyer", sellerStatus: "suspended" };
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("sms-deliveries") ? Response.json({ deliveries: [] }) : Response.json({
      ...adminPayload(), users: [buyer, suspended],
      auditLogs: [{ id: "audit-identity", actorUserId: buyer.id, targetUserId: suspended.id, action: "admin_override", details: "Account action", createdAt: "2026-09-26T12:00:00Z" }],
      notifications: [{ id: "notification-identity", userId: buyer.id, title: "Notice", message: "Updated", category: "system", isRead: false, createdAt: "2026-09-26T12:00:00Z" }],
    }));
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect((await screen.findAllByText(buyer.fullName)).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(suspended.fullName)).toBeTruthy();
    expect(screen.queryByText(buyer.id)).toBeNull();
    expect(screen.queryByText(suspended.id)).toBeNull();
  });

  it.each(["en", "ar"] as const)("shows the exact listing amount, sends approval once and clears recovery on the canonical response (%s)", async locale => {
    const exactListing = { ...listing, availableAmount: "1234.567891" };
    let resolveWrite!: (response: Response) => void;
    let approved = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") return new Promise<Response>(resolve => { resolveWrite = resolve; });
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload([{ ...exactListing, status: approved ? "active" : "draft" }]));
    });
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    const approve = await screen.findByRole("button", { name: locale === "ar" ? "موافقة" : "Approve" });
    expect(within(approve.closest("tr")!).getAllByRole("cell")[1]?.textContent).toBe("1,234.567891");
    fireEvent.click(approve); fireEvent.click(approve);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    approved = true;
    await act(async () => resolveWrite(Response.json({ listing: { ...exactListing, status: "active", approvalStatus: "approved" } })));
    expect(await screen.findByText(locale === "ar" ? "تمت الموافقة على العرض." : "Listing approved.")).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
  });

  it("retains an ambiguous listing action across remount without repeating it", async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => init?.method === "PATCH"
      ? Response.json({ listing: { id: "wrong-listing" } })
      : String(input).includes("sms-deliveries") ? Response.json({ deliveries: [] }) : Response.json(adminPayload()));
    const view = render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByText(/We are checking the action status automatically/);
    expect(screen.queryByText("Listing approved.")).toBeNull();
    view.unmount();
    render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toHaveLength(1);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it("completes a saved action and updates its row even when the surrounding read fails", async () => {
    let failedRead = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") { failedRead = true; return Response.json({ listing: { ...listing, status: "active", approvalStatus: "approved" } }); }
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return failedRead ? new Response(null, { status: 503 }) : Response.json(adminPayload());
    });
    render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Listing approved.")).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it.each(["unknown", "saved"] as const)("keeps other accounts available while the %s result completes without a verification button", async outcome => {
    navigationState.search = "section=users";
    const first = { id: "pending-account", fullName: "AT-100001 (First Buyer)", role: "buyer", roles: ["buyer"], sellerStatus: "buyer", disabled: false, email: "first@example.test", createdAt: "2026-09-26T12:00:00Z" };
    const second = { ...first, id: "other-account", fullName: "AT-100002 (Other Buyer)", email: "other@example.test" };
    let disabled = false;
    let failedRead = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "POST") {
        if (outcome === "unknown") throw new TypeError("Connection lost before the result was received");
        failedRead = true;
        return Response.json({ success: true });
      }
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return failedRead ? new Response(null, { status: 503 })
        : Response.json({ ...adminPayload([]), users: [{ ...first, disabled }, second] });
    });
    const view = render(<AlphaExchangeAdminDashboard isOwner />);
    const accountButton = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) })).getByRole("button", { name: "Manage account" }) as HTMLButtonElement;
    await screen.findByText(first.fullName);
    fireEvent.click(accountButton("First Buyer"));
    let dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (required for the audit record)"), { target: { value: "Test account access change" } });
    fireEvent.submit(dialog.querySelector("form")!);
    const pending = () => JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!);
    const writes = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST" || init?.method === "PATCH");
    if (outcome === "saved") {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(pending()).toEqual([]);
    } else {
      await within(dialog).findByText(/Checking the result automatically/);
      expect(pending()).toMatchObject([{ targetId: first.id, command: "disable", outcome: "unknown" }]);
      expect(within(dialog).queryByRole("button", { name: "Refresh account" })).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    }
    expect(writes()).toHaveLength(1);
    expect(accountButton("Other Buyer").disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
    fireEvent.click(accountButton("Other Buyer"));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(second.fullName)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Confirm action" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    if (outcome === "unknown") {
      disabled = true;
      view.rerender(<AlphaExchangeAdminDashboard isOwner locale="ar" />);
      await waitFor(() => expect(pending()).toEqual([]));
    }
    expect(writes()).toHaveLength(1);
  });

  it("automatically recovers an exact canonical rank with reads only and no extra confirmation", async () => {
    const seller = { id: "rank-seller", fullName: "AT-123456 (Test Seller)", role: "approved_seller", roles: ["approved_seller"], sellerPrestigeRank: "gold" };
    sessionStorage.setItem("alpha-owner-pending-operations-v1", JSON.stringify([{ id: "pending-rank", targetId: seller.id, command: "rank", value: "gold", outcome: "unknown" }]));
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("sms-deliveries")
      ? Response.json({ deliveries: [] }) : Response.json({ ...adminPayload([listing], [seller]), users: [seller] }));
    render(<AlphaExchangeAdminDashboard isOwner />);
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toHaveLength(0));
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("does not let a slower old dashboard refresh overwrite a newer response", async () => {
    let resolveOld!: (response: Response) => void; let reads = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (++reads === 1) return new Promise<Response>(resolve => { resolveOld = resolve; });
      return Response.json(adminPayload([{ ...listing, sellerDisplayName: "New seller state" }]));
    });
    const view = render(<AlphaExchangeAdminDashboard isOwner />);
    view.rerender(<AlphaExchangeAdminDashboard isOwner locale="ar" />);
    await screen.findByText("New seller state");
    await act(async () => resolveOld(Response.json(adminPayload([{ ...listing, sellerDisplayName: "Stale seller state" }]))));
    expect(screen.queryByText("Stale seller state")).toBeNull();
    expect(screen.getByText("New seller state")).toBeTruthy();
  });

  it.each(["en", "ar"] as const)("shows only in-progress trades from the active destination and keeps history accessible (%s)", async (locale) => {
    navigationState.search = "section=purchase-requests&status=active";
    const active = ["accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"];
    const inactive = ["pending", "completed", "review_open", "locked", "cancelled", "declined"];
    const purchaseRequests = [...active, ...inactive].map(status => ({
      id: `request-${status}`, buyerId: "buyer-1", buyerName: `Buyer ${status}`, sellerId: "seller-1", listingId: listing.id,
      status, usdtAmount: status === "cancelled" ? "1234.567891" : "100", fiatAmount: status === "cancelled" ? "3950.62" : "320", currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z",
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...adminPayload(), purchaseRequests })));
    const view = render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    await screen.findByRole("heading", { name: locale === "ar" ? "الصفقات النشطة" : "Active Trades" });
    const rows = within(screen.getByRole("table"));
    for (const status of active) expect(rows.getByText(`Buyer ${status}`)).toBeTruthy();
    for (const status of inactive) expect(rows.queryByText(`Buyer ${status}`)).toBeNull();
    expect(screen.queryByText(locale === "ar" ? "سجل انتهاء المهلة" : "Timeout History")).toBeNull();
    const filter = screen.getByRole("combobox", { name: locale === "ar" ? "تصفية الصفقات حسب الحالة" : "Filter trades by status" });
    expect((filter as HTMLSelectElement).value).toBe("active");
    fireEvent.change(filter, { target: { value: "completed" } });
    expect(rows.getAllByRole("button", { name: locale === "ar" ? "عرض التفاصيل" : "View Details" })).toHaveLength(3);
    expect(rows.getByText("Buyer completed")).toBeTruthy();
    navigationState.search = "section=purchase-requests&status=active&requestId=request-cancelled&details=1";
    view.rerender(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    const dialog = await screen.findByRole("dialog", { name: locale === "ar" ? "تفاصيل طلب الشراء" : "Purchase Request Details" });
    expect(within(dialog).getByText("1,234.567891", { exact: true })).toBeTruthy();
    expect((filter as HTMLSelectElement).value).toBe("all");
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it.each(["en", "ar"] as const)("reconciles analytics totals with active and completed trade filters (%s)", async (locale) => {
    navigationState.search = "section=analytics";
    const statuses = ["accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "pending", "completed", "review_open", "locked", "cancelled", "declined"];
    const purchaseRequests = statuses.map(status => ({
      id: `request-${status}`, buyerId: "buyer-1", buyerName: `Buyer ${status}`, sellerId: "seller-1", listingId: listing.id,
      status, usdtAmount: "100", fiatAmount: "320", currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z",
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      ...adminPayload(), purchaseRequests,
      ownerBusiness: {
        today: { estimatedCommission: 0, tradeVolumeUsdt: 0 },
        thisWeek: { topSeller: "" },
        financialOverview: { estimatedCommissionThisWeek: 0, estimatedCommissionThisMonth: 0 },
      },
    })));
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    await screen.findByRole("heading", { name: locale === "ar" ? "التحليلات" : "Analytics" });
    const activeCard = screen.getByText(locale === "ar" ? "الصفقات النشطة" : "Active Trades").parentElement!;
    const completedCard = screen.getByText(locale === "ar" ? "الصفقات المكتملة" : "Completed Trades").parentElement!;
    expect(within(activeCard).getByRole("heading").textContent).toBe("5");
    expect(within(completedCard).getByRole("heading").textContent).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "فتح طلبات الشراء والصفقات" : "Open Purchase Requests" }));
    const filter = await screen.findByRole("combobox", { name: locale === "ar" ? "تصفية الصفقات حسب الحالة" : "Filter trades by status" });
    fireEvent.change(filter, { target: { value: "active" } });
    expect(within(screen.getByRole("table")).getAllByRole("button")).toHaveLength(5);
    fireEvent.change(filter, { target: { value: "completed" } });
    expect(within(screen.getByRole("table")).getAllByRole("button")).toHaveLength(3);
  });

  it.each([
    ["en", undefined], ["ar", undefined],
    ["en", null], ["ar", null],
    ["en", "Recorded Trade Bank"], ["ar", "Recorded Trade Bank"],
  ] as const)("shows only the historical trade bank in the owner table (%s, %s)", async (locale, bankName) => {
    navigationState.search = "section=purchase-requests";
    const purchaseRequests = [{
      id: "request-bank-history", buyerId: "buyer-1", buyerName: "Historical Buyer", sellerId: "seller-1", listingId: listing.id,
      bankName, status: "review_open", usdtAmount: "100", fiatAmount: "320", currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z",
    }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      ...adminPayload(), listings: [{ ...listing, bankName: "Changed Current Listing Bank" }], purchaseRequests,
    })));
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    await screen.findByRole("heading", { name: locale === "ar" ? "طلبات الشراء والصفقات" : "Purchase Requests" });
    const row = within(screen.getByRole("table")).getAllByRole("row")[1]!;
    const bankCell = within(row).getAllByRole("cell")[5]!;
    expect(bankCell.textContent).toBe(bankName ?? (locale === "ar" ? "غير مسجّل" : "Not recorded"));
    expect(row.textContent).not.toContain("Changed Current Listing Bank");
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("labels a Wise request price in USD in the queue and details", async () => {
    navigationState.search = "section=purchase-requests";
    const request = { id: "wise-request", buyerId: "buyer-1", buyerName: "Wise Buyer", sellerId: "seller-1", listingId: listing.id,
      status: "pending", usdtAmount: "100", fiatAmount: "102", pricePerUsdt: "1.02", currency: "USD", bankTransferProvider: "wise", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z" };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...adminPayload(), purchaseRequests: [request] })));
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === "Price 1.02 USD", {}, { timeout: 10000 })).toBeTruthy();
    expect(screen.queryByText("₪1.02")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View Details" }));
    const dialog = await screen.findByRole("dialog", { name: "Purchase Request Details" });
    expect(within(dialog).getByText("1.02 USD")).toBeTruthy();
  });

  it("keeps commission trade currencies in the card and CSV without guessing an orphan's currency", async () => {
    navigationState.search = "section=commissions";
    const request = { id: "wise-request", buyerId: "buyer-1", buyerName: "Wise Buyer", sellerId: "seller-1", listingId: listing.id,
      status: "completed", usdtAmount: "100", fiatAmount: "102", pricePerUsdt: "1.02", currency: "USD", bankTransferProvider: "wise", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z" };
    const record = { id: "wise-commission", source: "trade", purchaseRequestId: request.id, sellerId: request.sellerId, buyerId: request.buyerId, rate: 0.02, grossAmount: 102, commissionAmount: 2, paymentStatus: "pending", createdAt: request.createdAt, updatedAt: request.updatedAt };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...adminPayload([listing], [], [record, { ...record, id: "orphan-commission", purchaseRequestId: "missing-request" }, { ...record, id: "snapshot-commission", purchaseRequestId: "pruned-request", grossCurrency: "USD" }]), purchaseRequests: [request] })));
    const blobs: Blob[] = [];
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return "blob:synthetic-export"; });
      static revokeObjectURL = vi.fn();
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      render(<AlphaExchangeAdminDashboard isOwner />);
      const card = await screen.findByTestId("commission-card-wise-commission");
      expect(within(card).getByText("102.00 USD")).toBeTruthy();
      const orphan = screen.getByTestId("commission-card-orphan-commission");
      expect(within(orphan).getByText("Currency unavailable")).toBeTruthy();
      expect(orphan.textContent).not.toContain("₪");
      expect(within(screen.getByTestId("commission-card-snapshot-commission")).getByText("102.00 USD")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      const csv = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(blobs[0]);
      });
      expect(csv.split("\n")[0]).toContain("Trade Currency");
      expect(csv).toContain('"102.00","USD","2"');
      expect(csv).toContain("Currency unavailable");
    } finally { click.mockRestore(); }
  });

  it.each([
    ["en", "purchase-requests"], ["ar", "purchase-requests"],
    ["en", "commissions"], ["ar", "commissions"],
  ] as const)("exports every filtered %s %s result across pages in selected order", async (locale, section) => {
    navigationState.search = `section=${section}`;
    const t = (en: string, ar: string) => locale === "ar" ? ar : en;
    const purchaseRequests = Array.from({ length: 12 }, (_, i) => ({
      id: `request-export-${i}`, buyerId: `buyer-${i}`, buyerName: `${i === 10 ? "Excluded" : "Kept"} Buyer ${String(i + 1).padStart(2, "0")}`,
      sellerId: "seller-1", listingId: listing.id, status: i === 11 ? "pending" : "review_open",
      usdtAmount: 100, fiatAmount: 320, currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: `2026-09-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`, updatedAt: "2026-09-23T00:00:00.000Z",
    }));
    const commissionRecords = Array.from({ length: 11 }, (_, i) => ({
      id: `commission-export-${i}`, source: "admin_manual", sellerId: "seller-1", issuedByUserId: "owner-1",
      issueReason: `${i === 10 ? "Excluded" : "Kept"} reason ${String(i + 1).padStart(2, "0")}`,
      rate: 0, grossAmount: 0, commissionAmount: i + 1, paymentStatus: "pending",
      createdAt: `2026-09-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`, updatedAt: "2026-09-23T00:00:00.000Z",
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...adminPayload([listing], [], commissionRecords), purchaseRequests })));
    const blobs: Blob[] = [];
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return "blob:synthetic-export"; });
      static revokeObjectURL = vi.fn();
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      render(<AlphaExchangeAdminDashboard isOwner locale={locale}/>);
      await screen.findByRole("heading", { name: section === "commissions" ? t("Commissions", "العمولات") : t("Purchase Requests", "طلبات الشراء والصفقات") });
      fireEvent.change(screen.getByPlaceholderText(section === "commissions"
        ? t("Search commission, trade, seller, reason...", "ابحث بالعمولة أو الصفقة أو البائع أو السبب...")
        : t("Search buyer, seller, listing...", "ابحث بالمشتري أو البائع أو العرض...")), { target: { value: "Kept" } });
      if (section === "purchase-requests") fireEvent.change(screen.getByRole("combobox", { name: t("Filter trades by status", "تصفية الصفقات حسب الحالة") }), { target: { value: "completed" } });
      const sort = screen.getAllByRole("combobox").find(element => within(element).queryByRole("option", { name: t("Sort: Oldest", "الترتيب: الأقدم") }));
      fireEvent.change(sort!, { target: { value: "oldest" } });
      fireEvent.click(screen.getByRole("button", { name: t("Next", "التالي") }));
      const exportButton = screen.getByRole("button", { name: section === "commissions" ? t("Export CSV", "تصدير CSV") : t("Export Trades", "تصدير الصفقات") });
      fireEvent.click(exportButton);
      const csv = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(blobs[0]);
      });
      const lines = csv.split("\n");
      expect(lines).toHaveLength(11);
      expect(csv).not.toContain("Excluded");
      expect(csv).not.toContain("Kept Buyer 12");
      for (let i = 1; i <= 10; i++) expect(lines[i]).toContain(`Kept ${section === "commissions" ? "reason" : "Buyer"} ${String(i).padStart(2, "0")}`);
      expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
    } finally { click.mockRestore(); }
  });

  it.each(["en", "ar"] as const)("shows a clear empty active list (%s)", async (locale) => {
    navigationState.search = "section=purchase-requests&status=active";
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    expect(await screen.findByText(locale === "ar" ? "لا توجد صفقات نشطة الآن." : "No active trades right now.")).toBeTruthy();
    expect(screen.queryByText(locale === "ar" ? "سجل انتهاء المهلة" : "Timeout History")).toBeNull();
  });

  it("includes review-open and locked trades in Completed and links owner details to the read-only room", async () => {
    navigationState.search = "section=purchase-requests";
    const purchaseRequests = ["review_open", "locked", "completed", "pending"].map((status, index) => ({
      id: `request-${index}`, buyerId: "buyer-1", buyerName: `Buyer ${index}`, sellerId: "seller-1", listingId: listing.id,
      status, usdtAmount: "100", fiatAmount: "320", currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z",
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...adminPayload(), purchaseRequests })));
    render(<AlphaExchangeAdminDashboard isOwner />);
    await screen.findByRole("heading", { name: "Purchase Requests" });
    const statusFilter = screen.getAllByRole("combobox").find((element) => within(element).queryByRole("option", { name: "Status: All" }));
    expect(statusFilter).toBeTruthy();
    fireEvent.change(statusFilter!, { target: { value: "completed" } });
    expect(screen.getAllByRole("button", { name: "View Details" })).toHaveLength(3);
    expect(screen.queryByText("Buyer 3")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "View Details" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Purchase Request Details" });
    expect(within(dialog).getByRole("link", { name: "Open trade room history" }).getAttribute("href")).toBe("/en/trade-room/request-0?view=history");
  });

  it.each(["current", "unavailable", "stale"] as const)("saves a dashboard correction once and reconciles the %s readback", async readback => {
    navigationState.search = "section=purchase-requests";
    const trade = {
      id: "request-337", displayNumber: 337, buyerId: "buyer-1", buyerName: "Buyer", sellerId: "seller-1", listingId: listing.id,
      status: "review_open", usdtAmount: "10000", fiatAmount: "35249.00", currency: "ILS", paymentMethod: "Bank Transfer",
      network: "TRC20", timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z",
    };
    const before = {
      usdtAmount: trade.usdtAmount, fiatAmount: trade.fiatAmount, buyerFeeUsdt: "100", sellerFeeUsdt: "100", commissionUsdt: "200",
      sellerLifetimeVolumeUsdt: "10000", buyerLifetimeVolumeUsdt: "10000", listingAvailableUsdt: "15000",
      listingStatus: "active", sellerRank: "gold", buyerRank: "bronze",
    };
    const after = { ...before, usdtAmount: "5390", fiatAmount: "18999.21", buyerFeeUsdt: "53.9", sellerFeeUsdt: "53.9",
      commissionUsdt: "107.8", listingAvailableUsdt: "19610", sellerLifetimeVolumeUsdt: "5390", buyerLifetimeVolumeUsdt: "5390" };
    const modes: string[] = [];
    let savedOperationId: string | null = null;
    let readbackState = readback;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/request-337/correction")) {
        const { mode, operationId } = JSON.parse(String(init?.body));
        modes.push(mode);
        if (mode === "apply") savedOperationId = operationId;
        return Response.json({ ok: true, previewHash: "reviewed-hash",
          preview: { requestId: trade.id, currency: trade.currency, before, after, outstandingUsdt: "107.8", creditUsdt: "0" } });
      }
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (savedOperationId && readbackState === "unavailable") return Response.json({}, { status: 503 });
      const currentTrade = savedOperationId && readbackState === "current"
        ? { ...trade, completedTradeCorrectionId: savedOperationId, usdtAmount: after.usdtAmount, fiatAmount: after.fiatAmount } : trade;
      return Response.json({ ...adminPayload(), purchaseRequests: [currentTrade] });
    });

    render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.change(await screen.findByPlaceholderText("Search buyer, seller, listing..."), { target: { value: "337" } });
    fireEvent.click(await screen.findByRole("button", { name: "View Details" }));
    const detail = within(screen.getByRole("dialog", { name: "Purchase Request Details" }));
    const openCorrection = () => detail.getByRole<HTMLButtonElement>("button", { name: "Correct completed trade" });
    fireEvent.click(openCorrection());
    fireEvent.change(detail.getByRole("textbox", { name: "USDT sold" }), { target: { value: "5390" } });
    fireEvent.change(detail.getByLabelText("Reason for the audit log"), { target: { value: "Confirmed delivered amount" } });
    fireEvent.click(detail.getByRole("button", { name: "Preview correction" }));
    fireEvent.click(await detail.findByRole("button", { name: "Confirm correction" }));
    await detail.findByText("Correction saved in the audit history.");

    const warning = "Saved. Refresh to see the latest trade details.";
    if (readback !== "current") {
      await detail.findByText(warning);
      expect(openCorrection().disabled).toBe(true);
      expect(detail.queryByRole("button", { name: "Retry the same correction" })).toBeNull();
      readbackState = "current";
      if (readback === "unavailable") fireEvent(window, new Event("online"));
      else fireEvent.click(detail.getByRole("button", { name: "Refresh trade details" }));
    }
    await detail.findByText(/^5,390(?:\.00)?$/, { selector: "bdi" });
    expect(detail.queryByText(warning)).toBeNull();
    fireEvent.click(openCorrection());
    expect(detail.getByRole<HTMLInputElement>("textbox", { name: "USDT sold" }).value).toBe("5390");
    expect(modes).toEqual(["preview", "apply"]);
  });

  it.each(["completed", "review_open", "locked"])("returns from %s history with owner controls and safe completion state", async (status) => {
    navigationState.search = "section=purchase-requests&requestId=history-request&details=1";
    const purchaseRequests = [{
      id: "history-request", buyerId: "buyer-1", buyerName: "Historical Buyer", sellerId: "seller-1", listingId: listing.id,
      status, usdtAmount: "100", fiatAmount: "320", currency: "ILS", paymentMethod: "Bank Transfer", network: "TRC20",
      timeline: [], createdAt: "2026-09-23T00:00:00.000Z", updatedAt: "2026-09-23T00:00:00.000Z",
    }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...adminPayload(), purchaseRequests })));
    const { rerender } = render(<AlphaExchangeAdminDashboard isOwner />);
    const dialog = await screen.findByRole("dialog", { name: "Purchase Request Details" });
    expect(within(dialog).getByRole("button", { name: "Correct completed trade" })).toBeTruthy();
    expect(within(dialog).getByText("Historical Buyer")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Open trade room history" }).getAttribute("href")).toBe("/en/trade-room/history-request?view=history");
    expect((within(dialog).getByRole("button", { name: "Mark as completed" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Force close trade" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(dialog).getByRole("button", { name: "Unlock Review" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close request details" }));
    rerender(<AlphaExchangeAdminDashboard isOwner />);
    expect(screen.queryByRole("dialog", { name: "Purchase Request Details" })).toBeNull();
  });

  it("selects, filters, focuses, and scrolls to an exact listing target once per navigation", async () => {
    const { rerender } = render(<AlphaExchangeAdminDashboard />);

    await screen.findByRole("heading", { name: "Marketplace Listings" });
    const row = await waitFor(() => document.getElementById("marketplace-listing-listing-123"));
    expect(row).toBeTruthy();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(row);
    expect(row?.className).toContain("bg-[#C9A227]/10");

    navigationState.search = "section=marketplace-listings";
    rerender(<AlphaExchangeAdminDashboard />);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));

    navigationState.search = "section=marketplace-listings&listing=listing-123";
    rerender(<AlphaExchangeAdminDashboard />);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
  });

  it("keeps the listing section safe when an exact target is missing", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload([]));
    });
    navigationState.search = "section=marketplace-listings&listing=listing-missing";

    render(<AlphaExchangeAdminDashboard />);

    expect(await screen.findByRole("heading", { name: "Marketplace Listings" })).toBeTruthy();
    expect(await screen.findByText("The requested marketplace listing is no longer available.")).toBeTruthy();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("keeps the core dashboard available when the optional SMS feed fails", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("sms-deliveries")) throw new Error("SMS feed unavailable");
      return Response.json(adminPayload());
    });

    render(<AlphaExchangeAdminDashboard />);

    expect(await screen.findByRole("heading", { name: "Marketplace Listings" })).toBeTruthy();
    expect(screen.queryByText("We could not load dashboard data right now. Please refresh and try again.")).toBeNull();
  });

  it("renders the mobile owner listing destination in Arabic without English fallback copy", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload([]));
    });
    navigationState.search = "section=marketplace-listings&listing=listing-missing";

    render(<AlphaExchangeAdminDashboard locale="ar" />);

    expect(await screen.findByRole("heading", { name: "عروض السوق" })).toBeTruthy();
    expect(await screen.findByText("عرض السوق المطلوب لم يعد متاحًا.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "فتح طلبات الشراء والصفقات" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Marketplace Listings" })).toBeNull();
  });

  it("requires and submits both language editions for a beta announcement", async () => {
    navigationState.search = "section=private-beta";
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).endsWith("/private-beta/announcements") && init?.method === "POST") {
        return Response.json({ announcement: { id: "announcement-1" } }, { status: 201 });
      }
      return Response.json(adminPayload());
    });

    render(<AlphaExchangeAdminDashboard locale="ar" />);

    expect(await screen.findByText("التحكم بالوصول")).toBeTruthy();
    const publishButton = screen.getByRole("button", { name: "نشر الإعلان" }) as HTMLButtonElement;
    expect(publishButton.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("العنوان بالإنجليزية"), { target: { value: "Scheduled maintenance" } });
    fireEvent.change(screen.getByLabelText("النص بالإنجليزية"), { target: { value: "The market will be unavailable briefly." } });
    fireEvent.change(screen.getByLabelText("العنوان بالعربية"), { target: { value: "صيانة مجدولة" } });
    fireEvent.change(screen.getByLabelText("النص بالعربية"), { target: { value: "سيتوقف السوق لفترة قصيرة." } });
    expect(publishButton.disabled).toBe(false);
    fireEvent.click(publishButton);

    await waitFor(() => {
      const request = vi.mocked(fetch).mock.calls.find(([input, init]) => String(input).endsWith("/private-beta/announcements") && init?.method === "POST");
      expect(request).toBeTruthy();
      expect(JSON.parse(String(request?.[1]?.body))).toEqual({
        type: "maintenance",
        titleEn: "Scheduled maintenance",
        messageEn: "The market will be unavailable briefly.",
        titleAr: "صيانة مجدولة",
        messageAr: "سيتوقف السوق لفترة قصيرة.",
      });
    });
  });

  it("uses logical search spacing in the Arabic admin dashboard", async () => {
    navigationState.search = "section=marketplace-listings";

    render(<AlphaExchangeAdminDashboard locale="ar" />);

    await screen.findByRole("heading", { name: "عروض السوق" });
    const search = screen.getByPlaceholderText("ابحث بالبائع أو الكمية أو السعر...");
    const icon = search.parentElement?.querySelector("svg");
    expect(search.className).toContain("ps-9");
    expect(icon?.getAttribute("class")).toContain("start-3");
    expect(icon?.getAttribute("class")).not.toContain("left-3");
  });

  it("issues a real manual seller commission from the Commissions section", async () => {
    navigationState.search = "section=commissions";
    vi.stubGlobal("confirm", vi.fn(() => true));
    const seller = {
      id: "seller-manual-1",
      fullName: "Manual Commission Seller",
      email: "manual-seller@example.test",
      whatsappNumber: "+972500000000",
      role: "approved_seller",
      roles: ["buyer", "approved_seller"],
      sellerStatus: "approved_seller",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    };
    const issuedCommission = {
      id: "commission-admin-manual-1",
      source: "admin_manual",
      sellerId: seller.id,
      issuedByUserId: "admin-1",
      issueReason: "Documented settlement adjustment",
      rate: 0,
      grossAmount: 0,
      commissionAmount: 1234.5,
      paymentStatus: "pending",
      dueAt: "2026-09-20T20:59:59.999Z",
      createdAt: "2026-09-12T00:00:00.000Z",
      updatedAt: "2026-09-12T00:00:00.000Z",
    };
    let issued = false;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (url.endsWith("/api/alpha-exchange/admin/commissions") && init?.method === "POST") {
        issued = true;
        return Response.json({ commission: issuedCommission }, { status: 201 });
      }
      return Response.json(adminPayload([listing], [seller], issued ? [issuedCommission] : []));
    });

    render(<AlphaExchangeAdminDashboard />);

    expect(await screen.findByRole("heading", { name: "Commissions" })).toBeTruthy();
    expect(screen.getByText("Issue Seller Commission")).toBeTruthy();
    expect(screen.getByText(/separate from Recovery Fees/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Seller"), { target: { value: seller.id } });
    const amountInput = screen.getByLabelText("Commission amount (USDT)") as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: "1000001" } });
    fireEvent.change(screen.getByLabelText("Seller-visible reason"), { target: { value: "Documented settlement adjustment" } });
    const issueButton = screen.getByRole("button", { name: "Issue Commission & Notify Seller" }) as HTMLButtonElement;
    expect(issueButton.disabled).toBe(true);
    fireEvent.change(amountInput, { target: { value: "1234.50" } });
    expect(amountInput.value).toBe("1,234.50");
    expect(issueButton.disabled).toBe(false);
    fireEvent.click(issueButton);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      const request = vi.mocked(fetch).mock.calls.find(([input, init]) => String(input).endsWith("/api/alpha-exchange/admin/commissions") && init?.method === "POST");
      expect(request).toBeTruthy();
      expect(JSON.parse(String(request?.[1]?.body))).toEqual({
        sellerId: seller.id,
        commissionAmount: 1234.5,
        reason: "Documented settlement adjustment",
        clientOperationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      });
    });
    expect(await screen.findByText("Admin-issued")).toBeTruthy();
    expect(screen.getByText("Documented settlement adjustment")).toBeTruthy();
    expect(screen.queryByText("Trade #commission-admin-manual-1")).toBeNull();
  });

  it("renders phone-safe commission cards and marks a payment paid through the in-page dialog", async () => {
    navigationState.search = "section=commissions";
    const seller = {
      id: "seller-rayan-1",
      fullName: "Rayan Mariah",
      email: "rayan@example.test",
      whatsappNumber: "+972500000001",
      role: "approved_seller",
      roles: ["buyer", "approved_seller"],
      sellerStatus: "approved_seller",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    };
    const commission = {
      id: "commission-rayan-1",
      source: "admin_manual",
      sellerId: seller.id,
      issuedByUserId: "admin-1",
      issueReason: "Trade commission adjustment",
      rate: 0,
      grossAmount: 0,
      commissionAmount: 4.18,
      paymentExpectedAmount: 4.180001,
      paymentExpectedAmountMode: "unique_v1",
      paymentExpectedAmountAssignedAt: "2026-09-12T17:30:00.000Z",
      paymentStatus: "overdue",
      dueAt: "2026-09-12T20:30:00.000Z",
      createdAt: "2026-09-04T17:30:00.000Z",
      updatedAt: "2026-09-12T17:30:00.000Z",
    };
    const paidCommission = {
      ...commission,
      paymentStatus: "paid",
      paymentVerificationStatus: "verified",
      paymentVerificationNotes: "Received via Binance internal transfer 410678442518.",
      paidAt: "2026-09-13T12:15:30.000Z",
      updatedAt: "2026-09-13T12:15:30.000Z",
    };
    let settled = false;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (url.endsWith(`/api/alpha-exchange/admin/commissions/${commission.id}`) && init?.method === "PATCH") {
        settled = true;
        return Response.json({ commission: paidCommission });
      }
      return Response.json(adminPayload([listing], [seller], [settled ? paidCommission : commission]));
    });

    render(<AlphaExchangeAdminDashboard />);

    expect(await screen.findByRole("heading", { name: "Commissions" })).toBeTruthy();
    const cardList = screen.getByTestId("commission-card-list");
    const card = within(cardList).getByTestId(`commission-card-${commission.id}`);
    expect(within(card).getByText("Rayan Mariah")).toBeTruthy();
    expect(within(card).getByText("Exact payment")).toBeTruthy();
    expect(within(card).getByTitle("4.180001 USDT").textContent).toBe("4.180001 USDT");
    expect(screen.queryByRole("table")).toBeNull();

    const markPaid = within(card).getByRole("button", { name: "Mark Paid" });
    expect(markPaid.className).toContain("w-full");
    expect(markPaid.className).toContain("h-12");
    fireEvent.click(markPaid);

    const dialog = await screen.findByRole("dialog", { name: "Confirm commission payment" });
    expect(within(dialog).getByText("Rayan Mariah")).toBeTruthy();
    expect(within(dialog).getByText("Requested payment").parentElement?.textContent).toContain("4.180001 USDT");
    const reason = within(dialog).getByLabelText("Payment reference or reason") as HTMLTextAreaElement;
    fireEvent.change(reason, { target: { value: "Received via Binance internal transfer 410678442518." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm & Mark Paid" }));

    await waitFor(() => {
      const request = vi.mocked(fetch).mock.calls.find(([input, init]) => (
        String(input).endsWith(`/api/alpha-exchange/admin/commissions/${commission.id}`)
        && init?.method === "PATCH"
      ));
      expect(request).toBeTruthy();
      expect(JSON.parse(String(request?.[1]?.body))).toEqual({
        clientOperationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
        paymentStatus: "paid",
        paymentVerificationStatus: "verified",
        paymentVerificationNotes: "Received via Binance internal transfer 410678442518.",
        reason: "Received via Binance internal transfer 410678442518.",
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm commission payment" })).toBeNull());
    expect(await screen.findByText("Payment settled")).toBeTruthy();
    expect(screen.getByText("Commission marked paid.")).toBeTruthy();
  });

  it("keeps the payment dialog open and prevents replay when settlement has no confirmed outcome", async () => {
    navigationState.search = "section=commissions";
    const seller = {
      id: "seller-payment-error",
      fullName: "Payment Error Seller",
      email: "payment-error@example.test",
      whatsappNumber: "+972500000002",
      role: "approved_seller",
      roles: ["buyer", "approved_seller"],
      sellerStatus: "approved_seller",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    };
    const commission = {
      id: "commission-payment-error",
      source: "admin_manual",
      sellerId: seller.id,
      issueReason: "Manual payment test",
      rate: 0,
      grossAmount: 0,
      commissionAmount: 5.68,
      paymentExpectedAmount: 5.680001,
      paymentStatus: "pending",
      dueAt: "2026-09-20T00:00:00.000Z",
      createdAt: "2026-09-13T00:00:00.000Z",
      updatedAt: "2026-09-13T00:00:00.000Z",
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (url.endsWith(`/api/alpha-exchange/admin/commissions/${commission.id}`) && init?.method === "PATCH") {
        return Response.json({ error: "Commission record changed. Refresh and try again." }, { status: 409 });
      }
      return Response.json(adminPayload([listing], [seller], [commission]));
    });

    render(<AlphaExchangeAdminDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Paid" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm commission payment" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm & Mark Paid" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain("We are checking the action status automatically.");
    expect(screen.getByRole("dialog", { name: "Confirm commission payment" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm & Mark Paid" }));
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });


  it.each(["en", "ar"] as const)("completes Mark Paid immediately when its canonical response succeeds but dashboard refresh fails (%s)", async locale => {
    navigationState.search = "section=commissions";
    const seller = { id: "seller-direct", fullName: "Direct Payment Seller", email: "direct@example.test", role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    const commission = { id: "fee-direct", source: "admin_manual", sellerId: seller.id, issueReason: "Adjustment", rate: 0, grossAmount: 0, commissionAmount: 4.18, paymentStatus: "pending", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    const paid = { ...commission, paymentStatus: "paid", paymentVerificationStatus: "verified", updatedAt: "2026-09-02T00:00:00Z" };
    let changed = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") { changed = true; return Response.json({ commission: paid }); }
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return changed ? new Response(null, { status: 503 }) : Response.json(adminPayload([], [seller], [commission]));
    });
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "تسجيل كمدفوعة" : "Mark Paid" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: locale === "ar" ? "تأكيد وتسجيل كمدفوعة" : "Confirm & Mark Paid" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(locale === "ar" ? "تم تسجيل العمولة كمدفوعة." : "Commission marked paid.")).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
    expect(screen.queryByRole("button", { name: /Verify current state|تحقق من الحالة الحالية/ })).toBeNull();
    expect(screen.queryByRole("button", { name: locale === "ar" ? "تسجيل كمدفوعة" : "Mark Paid" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it.each(["en", "ar"] as const)("recovers a lost Mark Paid response automatically from the canonical commission without another write (%s)", async locale => {
    navigationState.search = "section=commissions";
    const seller = { id: "seller-recovered", fullName: "Recovered Payment Seller", email: "recovered@example.test", role: "approved_seller", sellerStatus: "approved_seller", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    const commission = { id: "fee-recovered", source: "admin_manual", sellerId: seller.id, rate: 0, grossAmount: 0, commissionAmount: 5, paymentStatus: "pending", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    const paid = { ...commission, paymentStatus: "paid", paymentVerificationStatus: "verified" };
    let settled = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") { settled = true; throw new TypeError("Response lost after commit"); }
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload([], [seller], [settled ? paid : commission]));
    });
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "تسجيل كمدفوعة" : "Mark Paid" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: locale === "ar" ? "تأكيد وتسجيل كمدفوعة" : "Confirm & Mark Paid" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(locale === "ar" ? "تم تسجيل العمولة كمدفوعة." : "Commission marked paid.")).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Verify current state|تحقق من الحالة الحالية/ })).toBeNull();
  });

  it("surfaces a definite payment rejection and permits one deliberate corrected attempt", async () => {
    navigationState.search = "section=commissions";
    const seller = { id: "seller-validation", fullName: "Validation Seller", role: "approved_seller", sellerStatus: "approved_seller", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    const commission = { id: "fee-validation", source: "admin_manual", sellerId: seller.id, rate: 0, grossAmount: 0, commissionAmount: 5, paymentStatus: "pending", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    let writes = 0;
    const paid = { ...commission, paymentStatus: "paid", paymentVerificationStatus: "verified" };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") return ++writes === 1
        ? Response.json({ code: "owner_command_validation", commandOutcome: "rejected", mutationAttempted: false, error: "Add a valid payment reference." }, { status: 400 })
        : Response.json({ commission: paid });
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload([], [seller], [writes > 1 ? paid : commission]));
    });
    render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Paid" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm & Mark Paid" }));
    expect(await within(dialog).findByText("Add a valid payment reference.")).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
    expect(writes).toBe(1);
    fireEvent.change(within(dialog).getByLabelText("Payment reference or reason"), { target: { value: "Corrected reference" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm & Mark Paid" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes).toBe(2);
  });

  it("completes a delayed canonical payment recovery automatically after reconnection", async () => {
    navigationState.search = "section=commissions";
    const seller = { id: "seller-delayed", fullName: "Delayed Seller", role: "approved_seller", sellerStatus: "approved_seller", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    const commission = { id: "fee-delayed", source: "admin_manual", sellerId: seller.id, rate: 0, grossAmount: 0, commissionAmount: 5, paymentStatus: "pending", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" };
    let canonicalPaid = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") throw new TypeError("Connection lost");
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      return Response.json(adminPayload([], [seller], [canonicalPaid ? { ...commission, paymentStatus: "paid", paymentVerificationStatus: "verified" } : commission]));
    });
    render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Paid" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm & Mark Paid" }));
    await within(dialog).findByRole("alert");
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toHaveLength(1);
    canonicalPaid = true;
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 3000 });
    expect(screen.getByText("Commission marked paid.")).toBeTruthy();
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });


  it("continues recoverable reads after fast backoff, pauses hidden or offline, and stops on unmount", async () => {
    navigationState.search = "section=audit-logs";
    sessionStorage.setItem("alpha-owner-pending-operations-v1", JSON.stringify([{
      id: "pending-timer", command: "dashboard_action", targetId: "dashboard:/api/alpha-exchange/admin/commissions/fee-timer", outcome: "unknown",
      value: JSON.stringify({ version: 1, path: "/api/alpha-exchange/admin/commissions/fee-timer", method: "PATCH", fields: { paymentStatus: "paid", paymentVerificationStatus: "verified" } }),
    }]));
    const visibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
    const connection = Object.getOwnPropertyDescriptor(navigator, "onLine");
    let hidden = false, online = true, reads = 0;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => hidden ? "hidden" : "visible" });
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      reads++; return Response.json(adminPayload([]));
    });
    vi.useFakeTimers();
    const view = render(<AlphaExchangeAdminDashboard isOwner />);
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      const fastReads = reads;
      expect(fastReads).toBeGreaterThanOrEqual(5);
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(reads).toBeGreaterThan(fastReads);
      hidden = true;
      const beforeHidden = reads;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(reads).toBe(beforeHidden);
      hidden = false;
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(reads).toBeGreaterThan(beforeHidden);
      online = false;
      const beforeOffline = reads;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(reads).toBe(beforeOffline);
      online = true;
      fireEvent(window, new Event("online"));
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(reads).toBeGreaterThan(beforeOffline);
      view.unmount();
      const beforeUnmount = reads;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(reads).toBe(beforeUnmount);
      expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
    } finally {
      view.unmount();
      vi.useRealTimers();
      if (visibility) Object.defineProperty(document, "visibilityState", visibility); else Reflect.deleteProperty(document, "visibilityState");
      if (connection) Object.defineProperty(navigator, "onLine", connection); else Reflect.deleteProperty(navigator, "onLine");
    }
  });


  it("automatically refreshes a confirmed account change after the broad dashboard read fails", async () => {
    navigationState.search = "section=users";
    const buyer = { id: "retry-buyer", fullName: "AT-100009 (Retry Buyer)", email: "retry@example.test", role: "buyer", roles: ["buyer"], sellerStatus: "buyer", disabled: false, createdAt: "2026-09-26T12:00:00Z" };
    let saved = false, failedReads = 0;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "POST") { saved = true; return Response.json({ success: true }); }
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (saved && failedReads++ < 2) return new Response(null, { status: 503 });
      return Response.json({ ...adminPayload([]), users: [{ ...buyer, disabled: saved }] });
    });
    render(<AlphaExchangeAdminDashboard isOwner />);
    fireEvent.click(await screen.findByRole("button", { name: "Manage account" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (required for the audit record)"), { target: { value: "Confirmed access change" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
    await waitFor(() => expect(within(screen.getByRole("row", { name: /Retry Buyer/ })).getByText("Disabled")).toBeTruthy(), { timeout: 4000 });
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
  });

  it("requires and submits both language editions for an emergency broadcast", async () => {
    navigationState.search = "section=emergency";
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("prompt", vi.fn(() => "Operational notice"));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).endsWith("/notifications/broadcast") && init?.method === "POST") {
        return Response.json({ success: true });
      }
      return Response.json(adminPayload());
    });

    render(<AlphaExchangeAdminDashboard locale="ar" />);

    expect(await screen.findByText("إجراءات الطوارئ")).toBeTruthy();
    const broadcastButton = screen.getByRole("button", { name: "إرسال إلى الجميع" }) as HTMLButtonElement;
    expect(broadcastButton.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("العنوان بالإنجليزية"), { target: { value: "Scheduled maintenance" } });
    fireEvent.change(screen.getByLabelText("النص بالإنجليزية"), { target: { value: "Trading will pause briefly." } });
    fireEvent.change(screen.getByLabelText("العنوان بالعربية"), { target: { value: "صيانة مجدولة" } });
    fireEvent.change(screen.getByLabelText("النص بالعربية"), { target: { value: "سيتوقف التداول لفترة قصيرة." } });
    expect(broadcastButton.disabled).toBe(false);
    fireEvent.click(broadcastButton);
    fireEvent.click(await screen.findByRole("button", { name: "تأكيد" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "سبب هذا الإرسال:" }), { target: { value: "Operational notice" } });
    fireEvent.click(screen.getByRole("button", { name: "تأكيد" }));

    await waitFor(() => {
      const broadcastRequest = vi.mocked(fetch).mock.calls.find(([input, init]) => String(input).endsWith("/notifications/broadcast") && init?.method === "POST");
      expect(broadcastRequest).toBeTruthy();
      expect(JSON.parse(String(broadcastRequest?.[1]?.body))).toEqual({
        titleEn: "Scheduled maintenance",
        bodyEn: "Trading will pause briefly.",
        titleAr: "صيانة مجدولة",
        bodyAr: "سيتوقف التداول لفترة قصيرة.",
        type: "info",
        reason: "Operational notice",
      });
    });
  });

  it("shows live marketplace incidents and opens the exact trade for review", async () => {
    navigationState.search = "section=system-health";
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).includes("/api/admin/system-health")) return Response.json(systemHealthPayload());
      return Response.json(adminPayload());
    });

    render(<AlphaExchangeAdminDashboard />);

    expect(await screen.findByText("Marketplace Operational Guard")).toBeTruthy();
    expect(screen.getByText((_, element) => element?.textContent === "Price offer waiting for seller response" && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeTruthy();
    expect(screen.getByText("Stale offers")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Trade" }));

    expect(await screen.findByRole("heading", { name: "Purchase Requests" })).toBeTruthy();
    expect((screen.getByPlaceholderText("Search buyer, seller, listing...") as HTMLInputElement).value).toBe("request-1");
  });

  it.each([401, 403])("clears old health data and refreshes canonical access after HTTP %s", async status => {
    navigationState.search = "section=system-health";
    let denied = false;
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).includes("/api/admin/system-health")) {
        return denied ? Response.json({ error: "Access unavailable" }, { status }) : Response.json(systemHealthPayload());
      }
      return Response.json(adminPayload());
    });
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByText("Marketplace Operational Guard")).toBeTruthy();
    denied = true;
    fireEvent.click(screen.getByRole("button", { name: /^Check Now$/ }));
    await waitFor(() => expect(navigationState.router.refresh).toHaveBeenCalledOnce());
    expect(screen.queryByText("Marketplace Operational Guard")).toBeNull();
    expect(screen.queryByText("Website health could not be loaded. Try again.")).toBeNull();
  });

  it.each(["en", "ar"] as const)("limits healthy claims to measured checks and marks a stale owner snapshot (%s)", async locale => {
    navigationState.search = "section=system-health";
    const first = systemHealthPayload();
    const payload = {
      ...first, status: "healthy",
      checks: [{ key: "email", status: "healthy", label: "Email configuration", detail: "Configuration present." }],
      operations: { ...first.operations, incidents: [], stalePriceOffers: 0, status: "healthy" },
    };
    let healthRead = Promise.resolve(Response.json(payload));
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).includes("/api/admin/system-health")) return healthRead;
      return Response.json(adminPayload());
    });
    render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
    const check = locale === "ar" ? "فحص الآن" : "Check Now";
    const configured = locale === "ar" ? "الإعدادات متوفرة" : "Configured";
    const previous = locale === "ar" ? "نتائج سابقة فقط" : "Previous results only";
    expect(await screen.findByText(first.release)).toBeTruthy();
    expect(screen.queryByText(/All systems healthy|جميع الأنظمة تعمل/)).toBeNull();
    expect(screen.getByText(configured)).toBeTruthy();
    healthRead = Promise.resolve(new Response(null, { status: 503 }));
    fireEvent.click(screen.getByRole("button", { name: check }));
    expect(await screen.findByText(previous)).toBeTruthy();
    expect(screen.getByText(first.release)).toBeTruthy();
    expect(screen.queryByText(configured)).toBeNull();
    expect(screen.queryByText(/No issues detected|لم تُرصد مشاكل|Readiness checks passed|اجتازت فحوصات الجاهزية/)).toBeNull();
    let respond!: (value: Response) => void;
    healthRead = new Promise(resolve => { respond = resolve; });
    fireEvent.click(screen.getByRole("button", { name: check }));
    expect(screen.getByText(previous)).toBeTruthy();
    await act(async () => respond(Response.json(payload)));
    expect(await screen.findByText(configured)).toBeTruthy();
    expect(screen.queryByText(previous)).toBeNull();
  });

  it("preserves owner data through a temporary health error and recovers with a read", async () => {
    navigationState.search = "section=system-health";
    let unavailable = false;
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).includes("/api/admin/system-health")) {
        return unavailable ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json(systemHealthPayload());
      }
      return Response.json(adminPayload());
    });
    render(<AlphaExchangeAdminDashboard isOwner />);
    expect(await screen.findByText("Marketplace Operational Guard")).toBeTruthy();
    unavailable = true;
    fireEvent.click(screen.getByRole("button", { name: /^Check Now$/ }));
    expect(await screen.findByText("Website health could not be loaded. Try again.")).toBeTruthy();
    expect(screen.getByText("Marketplace Operational Guard")).toBeTruthy();
    expect(navigationState.router.refresh).not.toHaveBeenCalled();
    unavailable = false;
    fireEvent.click(screen.getByRole("button", { name: /^Check Now$/ }));
    await waitFor(() => expect(screen.queryByText("Website health could not be loaded. Try again.")).toBeNull());
    expect(screen.getByText("Marketplace Operational Guard")).toBeTruthy();
  });

  it("ignores an earlier health response after the dashboard loses access", async () => {
    navigationState.search = "section=system-health";
    let dashboardReads = 0;
    const healthResolvers: Array<(response: Response) => void> = [];
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).includes("/api/admin/system-health")) return new Promise<Response>(resolve => healthResolvers.push(resolve));
      return ++dashboardReads === 1 ? Response.json(adminPayload()) : Response.json({ error: "Signed out" }, { status: 401 });
    });
    const view = render(<AlphaExchangeAdminDashboard isOwner />);
    await waitFor(() => expect(healthResolvers.length).toBe(1));
    view.rerender(<AlphaExchangeAdminDashboard isOwner locale="ar" />);
    await waitFor(() => expect(navigationState.router.refresh).toHaveBeenCalledOnce());
    await act(async () => healthResolvers.forEach(resolve => resolve(Response.json(systemHealthPayload()))));
    expect(screen.queryByText("Marketplace Operational Guard")).toBeNull();
    expect(screen.queryByText("مراقبة عمليات السوق")).toBeNull();
  });

  it("renders the operational guard completely in Arabic", async () => {
    navigationState.search = "section=system-health";
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      if (String(input).includes("/api/admin/system-health")) return Response.json(systemHealthPayload());
      return Response.json(adminPayload());
    });

    render(<AlphaExchangeAdminDashboard locale="ar" />);

    expect(await screen.findByText("مراقبة عمليات السوق")).toBeTruthy();
    expect(screen.getByText((_, element) => element?.textContent === "عرض سعر بانتظار رد البائع" && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeTruthy();
    expect(screen.getByText("عروض بلا رد")).toBeTruthy();
    expect(screen.getByRole("button", { name: "فتح الصفقة" })).toBeTruthy();
    expect(screen.queryByText("Marketplace Operational Guard")).toBeNull();
  });

  it.each(["en", "ar"] as const)("recovers the mounted dashboard error with a localized read-only retry (%s)", async locale => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let unavailable = true;
    let dashboardReads = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      dashboardReads += 1;
      return unavailable ? Response.json({ private: "server detail" }, { status: 503 }) : Response.json(adminPayload());
    });
    try {
      render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
      const retry = await screen.findByRole("button", { name: locale === "ar" ? "إعادة تحميل البيانات" : "Try loading again" });
      expect(screen.getByRole("alert").textContent).toContain(locale === "ar" ? "تعذّر على الخادم" : "The server could not complete the dashboard request");
      expect(within(screen.getByRole("alert")).getByText("ODR-HTTP-503")).toBeTruthy();
      expect(dashboardReads).toBe(2);
      unavailable = false;
      fireEvent.click(retry);
      await screen.findByRole("heading", { name: locale === "ar" ? "عروض السوق" : "Marketplace Listings" });
      expect(screen.queryByRole("button", { name: locale === "ar" ? "إعادة تحميل البيانات" : "Try loading again" })).toBeNull();
      expect(dashboardReads).toBe(3);
      expect(navigationState.router.refresh).not.toHaveBeenCalled();
      expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
      expect(JSON.stringify(warning.mock.calls)).not.toContain("server detail");
    } finally { warning.mockRestore(); }
  });

  it("keeps the initial dashboard read alive for a historical body finishing after fifteen seconds", async () => {
    vi.useFakeTimers();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      const response = Response.json(adminPayload());
      vi.spyOn(response, "json").mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(adminPayload()), 16_000)));
      return response;
    });
    try {
      render(<AlphaExchangeAdminDashboard isOwner />);
      await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("heading", { name: "Marketplace Listings" })).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(screen.getByRole("heading", { name: "Marketplace Listings" })).toBeTruthy();
      expect(screen.queryByText("We could not load dashboard data right now. Please refresh and try again.")).toBeNull();
      expect(warning).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); warning.mockRestore(); }
  });

  it.each(["en", "ar"] as const)("identifies an HTTP200 stalled body and recovers by read-only retry (%s)", async locale => {
    vi.useFakeTimers();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let stalled = true;
    let dashboardReads = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (String(input).includes("sms-deliveries")) return Response.json({ deliveries: [] });
      dashboardReads += 1;
      const response = Response.json(adminPayload());
      if (stalled) vi.spyOn(response, "json").mockImplementation(() => new Promise(() => undefined));
      return response;
    });
    try {
      render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
      expect(screen.getByRole("alert").textContent).toContain(locale === "ar" ? "استغرق تحميل لوحة الإدارة وقتًا أطول من المتوقع." : "Dashboard loading took too long.");
      expect(within(screen.getByRole("alert")).getByText("ODR-TIMEOUT")).toBeTruthy();
      expect(warning).toHaveBeenCalledWith("[owner-dashboard-read]", expect.objectContaining({ reason: "deadline", status: 200, jsonContentType: true, attempts: 1 }));
      stalled = false;
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "إعادة تحميل البيانات" : "Try loading again" })); });
      expect(screen.getByRole("heading", { name: locale === "ar" ? "عروض السوق" : "Marketplace Listings" })).toBeTruthy();
      expect(screen.queryByText("ODR-TIMEOUT")).toBeNull();
      expect(dashboardReads).toBe(2);
      expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
    } finally { vi.useRealTimers(); warning.mockRestore(); }
  });

  it("keeps invalid HTTP200 snapshots unavailable and reports only safe shape counts", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(fetch).mockResolvedValue(Response.json({ ...adminPayload(), users: [{ privateName: "do not log" }] }));
    try {
      render(<AlphaExchangeAdminDashboard isOwner />);
      await screen.findByRole("button", { name: "Try loading again" });
      expect(screen.queryByRole("heading", { name: "Marketplace Listings" })).toBeNull();
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
      expect(warning).toHaveBeenCalledWith("[owner-dashboard-read]", expect.objectContaining({
        reason: "invalid_shape", status: 200, shape: expect.objectContaining({ users: { array: true, count: 1, invalidIds: 1 } }),
      }));
      expect(JSON.stringify(warning.mock.calls)).not.toContain("do not log");
    } finally { warning.mockRestore(); }
  });

  it.each([
  [
    "en",
    "http",
    "ODR-HTTP-503",
    "The server could not complete the dashboard request."
  ],
  [
    "ar",
    "http",
    "ODR-HTTP-503",
    "تعذّر على الخادم إكمال طلب لوحة الإدارة."
  ],
  [
    "en",
    "network",
    "ODR-CONNECTION",
    "The connection was interrupted while loading dashboard data."
  ],
  [
    "ar",
    "network",
    "ODR-CONNECTION",
    "انقطع الاتصال أثناء تحميل بيانات لوحة الإدارة."
  ],
  [
    "en",
    "body_network",
    "ODR-CONNECTION",
    "The connection was interrupted while loading dashboard data."
  ],
  [
    "ar",
    "body_network",
    "ODR-CONNECTION",
    "انقطع الاتصال أثناء تحميل بيانات لوحة الإدارة."
  ],
  [
    "en",
    "content",
    "ODR-CONTENT",
    "The server returned an unexpected type of response."
  ],
  [
    "ar",
    "content",
    "ODR-CONTENT",
    "أعاد الخادم استجابة من نوع غير متوقع."
  ],
  [
    "en",
    "json",
    "ODR-JSON",
    "The dashboard response could not be read."
  ],
  [
    "ar",
    "json",
    "ODR-JSON",
    "تعذّرت قراءة استجابة لوحة الإدارة."
  ],
  [
    "en",
    "shape",
    "ODR-SHAPE",
    "The dashboard response contained incomplete or invalid data."
  ],
  [
    "ar",
    "shape",
    "ODR-SHAPE",
    "احتوت استجابة لوحة الإدارة على بيانات ناقصة أو غير صالحة."
  ]
] as const)("identifies %s dashboard %s failure without exposing response details", async (locale, failure, reference, explanation) => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(fetch).mockImplementation(async () => {
      if (failure === "network") throw new TypeError("private transport credential");
      if (failure === "http") return Response.json({ privateName: "private server body" }, { status: 503 });
      if (failure === "content") return new Response("<html>private account page</html>", { headers: { "Content-Type": "text/html" } });
      if (failure === "json") return new Response("{private invalid body", { headers: { "Content-Type": "application/json" } });
      if (failure === "shape") return Response.json({ ...adminPayload(), users: [{ privateName: "private invalid account" }] });
      const response = Response.json(adminPayload());
      vi.spyOn(response, "json").mockRejectedValue(new TypeError("private interrupted body"));
      return response;
    });
    try {
      render(<AlphaExchangeAdminDashboard isOwner locale={locale} />);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(explanation);
      expect(within(alert).getByText(reference).getAttribute("dir")).toBe("ltr");
      expect(alert.textContent).toContain(locale === "ar" ? "مرجع الدعم" : "Support reference");
      expect(alert.textContent).not.toContain("private");
      expect(screen.queryByRole("heading", { name: locale === "ar" ? "عروض السوق" : "Marketplace Listings" })).toBeNull();
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(["http", "network", "body_network"].includes(failure) ? 2 : 1);
      expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
      expect(navigationState.router.refresh).not.toHaveBeenCalled();
      expect(JSON.stringify(warning.mock.calls)).not.toContain("private");
    } finally { warning.mockRestore(); }
  });

});
