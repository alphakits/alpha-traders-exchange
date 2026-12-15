import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { PageSectionNavigation } from "@/components/layout/page-section-navigation";
import type { ClientSessionUser } from "@/lib/client-session-user";

const push = vi.fn();
const assignDocument = vi.fn();
const originalLocation = window.location;
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => window.location.pathname }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
}));

const buyer: ClientSessionUser = {
  id: "home-buyer", fullName: "Home Buyer", email: "home@example.test", role: "buyer", roles: ["buyer"], sellerStatus: "buyer",
  whatsappNumber: "", preferredNetworks: [], profilePhotoUrl: "", languages: ["English"], bio: "", country: "", city: "",
  onlineStatus: "online", createdAt: "2026-01-01T00:00:00.000Z",
};
let pending = false;
let user = buyer;
let requests: unknown[] = [];
let requestsUnavailable = false;
let requestsMalformed = false;
let requestsLoading: Promise<void> | null = null;
let viewportWidth = 1440;
const mediaListeners = new Set<() => void>();
const trade = { id: "home-active-trade", buyerId: buyer.id, sellerId: "home-seller", listingId: "listing-1", status: "accepted", paymentMethod: "Face-to-Face", usdtAmount: 200, pricePerUsdt: 3.1, totalIls: 620, createdAt: "2026-09-22T10:00:00.000Z", updatedAt: "2026-09-22T10:00:00.000Z", timeline: [] };

beforeEach(() => {
  // Opening a trade updates the real URL even with the router mocked. Each
  // case starts on the marketplace, without another case's listing deep link.
  window.history.replaceState({}, "", "/en/usdt-exchange");
  pending = false;
  user = buyer;
  requests = [trade];
  requestsUnavailable = false;
  requestsMalformed = false;
  requestsLoading = null;
  viewportWidth = 1440;
  mediaListeners.clear();
  push.mockReset();
  assignDocument.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: {
    ...originalLocation, assign: assignDocument,
    get href() { return originalLocation.href; },
    get pathname() { return originalLocation.pathname; },
    get search() { return originalLocation.search; },
    get hash() { return originalLocation.hash; },
  } });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn((query: string) => ({
    get matches() {
      const min = query.match(/min-width:\s*(\d+)px/);
      const max = query.match(/max-width:\s*(\d+)px/);
      return min ? viewportWidth >= Number(min[1]) : max ? viewportWidth <= Number(max[1]) : false;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  })) });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    let data: unknown = {};
    if (url.includes("/auth/me")) data = { user };
    else if (url.includes("/auth/profile")) data = user.sellerStatus === "approved_seller"
      ? { profile: { id: user.id }, stats: { kind: "seller", sellerLevel: "silver", nextLevel: "gold", lifetimeCompletedVolumeUsdt: 38_000, amountToNextLevelUsdt: 12_000, progressToNextLevelPercent: 65.71 } }
      : { profile: { id: user.id }, stats: { kind: "buyer", lifetimeCompletedVolumeUsdt: 52_500, activeTrades: 1, completedTrades: 8, reviewsGiven: 4 } };
    else if (url.includes("/seller-application")) data = { application: pending ? { id: "application-home", status: "pending", createdAt: trade.createdAt } : null };
    else if (url.includes("/purchase-requests")) {
      if (requestsLoading) await requestsLoading;
      if (requestsUnavailable) return new Response(JSON.stringify({ error: "Unavailable" }), { status: 503 });
      data = requestsMalformed ? {} : { requests };
    }
    else if (url.includes("/my-listings")) data = { listings: [], summary: { canCreateListing: true }, commissionStatus: { status: "clear", pendingCount: 0 } };
    else if (url.includes("/listings")) data = { listings: [] };
    else if (url.includes("/notifications")) data = { notifications: [], activity: [], unreadCount: 0 };
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(async () => {
  vi.useRealTimers();
  // Let the focus-restoration listener attach, then cancel its pending timers
  // before this test's document is disposed.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  fireEvent.pointerDown(document.body);
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

describe("buyer request limits", () => {
  function prepareMarket(rejection?: string) {
    user = { ...buyer, emailVerified: true, isPhotoVerified: true, adultConfirmed: true };
    const listings = ["A", "A", "B", "C", "D"].map((seller, index) => ({
      id: `buyer-limit-${index}`, sellerId: `seller-${seller}`, sellerDisplayName: `AT-${seller}`,
      originalAmount: "1000", availableAmount: "1000", minimumTrade: "200", maximumTrade: "1000",
      price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer",
      paymentMethods: ["Bank Transfer"], sellerDescription: "", photos: [], responseTime: "5 minutes",
      status: "active", approvalStatus: "approved", createdAt: trade.createdAt, updatedAt: trade.updatedAt,
    }));
    requests = [
      { ...trade, id: "request-a", sellerId: "seller-A", listingId: listings[0]!.id, status: "pending", priceMode: "buyer_offer" },
      { ...trade, id: "request-b", sellerId: "seller-B", listingId: listings[2]!.id, status: "payment_sent" },
      { ...trade, id: "cancelled-c", sellerId: "seller-C", status: "cancelled" },
      { ...trade, id: "somebody-else", sellerId: "seller-C", buyerId: "different-buyer" },
      { ...trade, id: "sale", sellerId: buyer.id, buyerId: "different-buyer" },
    ];
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    const submitted = vi.fn();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/alpha-exchange/listings") return Promise.resolve(Response.json({ listings }));
      if (String(input) === "/api/alpha-exchange/purchase-requests" && init?.method === "POST") {
        submitted(JSON.parse(String(init.body)));
        return Promise.resolve(Response.json({ code: rejection, details: { purchaseRequestId: "server-request" } }, { status: 409 }));
      }
      return fallback(input, init);
    }));
    return submitted;
  }

  it.each([[390, "ar"], [1440, "en"]] as const)("counts an open price offer across every listing of its seller and reopens capacity after cancellation (%dpx, %s)", async (width, locale) => {
    viewportWidth = width;
    const ar = locale === "ar";
    const submitted = prepareMarket();
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    await screen.findByText(ar ? "2 من 3 طلبات شراء مفتوحة" : "2 of 3 purchase requests open", {}, { timeout: 10000 });
    const card = (index: number) => within(document.getElementById(`listing-buyer-limit-${index}`)!);
    const buy = ar ? /شراء USDT من/ : /Buy USDT from/;
    const offer = ar ? /تقديم عرض سعر إلى/ : /Make a price offer to/;
    for (const index of [0, 1, 2]) {
      expect(card(index).queryByRole("button", { name: buy })).toBeNull();
      expect(card(index).queryByRole("button", { name: offer })).toBeNull();
      expect(card(index).getByRole("link", { name: ar ? "فتح الطلب الحالي" : "Open existing request" }).getAttribute("href"))
        .toBe(index === 2 ? "/trade-room/request-b" : "/trade-room/request-a");
    }
    expect(card(3).getByRole("button", { name: buy })).toBeTruthy();
    fireEvent.click(card(3).getByRole("button", { name: offer }));
    await waitFor(() => expect(document.getElementById("buyer-offered-price")).toBeTruthy());
    requests = [...requests, { ...trade, id: "request-d", sellerId: "seller-D", status: "accepted" }];
    await act(async () => { fireEvent.focus(window); });
    const dialog = within(screen.getByRole("dialog"));
    const viewAll = ar ? "عرض مشترياتي" : "View my purchases";
    expect((await dialog.findByRole("link", { name: viewAll })).getAttribute("href")).toBe("/trades?side=buyer");
    expect(document.getElementById("buy-usdt-form")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: ar ? "العودة إلى العروض" : "Back to listings" }));
    expect(card(3).getByRole("link", { name: viewAll }).getAttribute("href")).toBe("/trades?side=buyer");
    expect(card(3).queryByRole("button", { name: buy })).toBeNull();
    requests = [...requests.slice(0, -1), { ...trade, id: "request-d", sellerId: "seller-D", status: "cancelled" }];
    await act(async () => { fireEvent.focus(window); });
    expect(await card(3).findByRole("button", { name: buy })).toBeTruthy();
    expect(submitted).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it.each(["ACTIVE_TRADE_EXISTS", "PURCHASE_REQUEST_ALREADY_SUBMITTED"])("submits a third distinct seller request and handles a concurrent %s without a forced redirect", async code => {
    const submitted = prepareMarket(code);
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    await screen.findByText("2 of 3 purchase requests open", {}, { timeout: 10000 });
    const card = within(document.getElementById("listing-buyer-limit-3")!);
    const offer = code === "PURCHASE_REQUEST_ALREADY_SUBMITTED";
    fireEvent.click(card.getByRole("button", { name: offer ? /Make a price offer to/ : /Buy USDT from/ }));
    fireEvent.change(await screen.findByPlaceholderText(/wallet address/i), { target: { value: "TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8" } });
    if (offer) fireEvent.change(screen.getByLabelText(/Your Price per USDT/), { target: { value: "3.10" } });
    fireEvent.submit(document.getElementById("buy-usdt-form")!);
    expect(submitted).toHaveBeenCalledWith(expect.objectContaining({ listingId: "buyer-limit-3", priceMode: offer ? "buyer_offer" : "listing_price" }));
    const dialog = within(screen.getByRole("dialog"));
    const action = await dialog.findByRole("link", { name: offer ? "Open existing request" : "View my purchases" });
    expect(action.getAttribute("href")).toBe(offer ? "/trade-room/server-request" : "/trades?side=buyer");
    expect(document.getElementById("buy-usdt-form")).toBeNull();
    expect(submitted).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it("shows all open purchases on phones and guards seller-profile deep links", async () => {
    viewportWidth = 390;
    const submitted = prepareMarket();
    window.history.replaceState({}, "", "/en/usdt-exchange?listing=buyer-limit-1");
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const dialog = within(await screen.findByRole("dialog", {}, { timeout: 10000 }));
    expect((await dialog.findByRole("link", { name: "Open existing request" })).getAttribute("href")).toBe("/trade-room/request-a");
    expect(document.getElementById("buy-usdt-form")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Back to listings" }));
    fireEvent.click(screen.getByRole("button", { name: /^Active Trades:/ }));
    expect(push).toHaveBeenCalledWith("/trades?side=buyer");
    expect(assignDocument).not.toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
  });
});

describe("compact Exchange home", () => {
  it.each([
    ["buyer", 1440, "en"], ["buyer", 390, "ar"],
    ["seller", 1440, "ar"], ["seller", 390, "en"],
  ] as const)("opens the correct Buy Requests workspace from the %s welcome dashboard at %dpx (%s)", async (side, width, locale) => {
    viewportWidth = width;
    const isAr = locale === "ar";
    user = { ...buyer, emailVerified: true, isPhotoVerified: true, adultConfirmed: true,
      ...(side === "seller" ? { role: "approved_seller" as const, roles: ["approved_seller", "buyer"] as ClientSessionUser["roles"], sellerStatus: "approved_seller" as const, sellerApprovalVerified: true } : {}),
    };
    requests = [{ ...trade, ...(side === "seller" ? { sellerId: user.id, buyerId: "another-buyer" } : {}) }];
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} workspaceMode={side} usdtRequestsEnabled />);
    const shortcut = await screen.findByTestId("welcome-buy-requests");
    const welcome = container.querySelector(`[data-account-role="${side === "seller" ? "approved_seller" : "buyer"}"]`) as HTMLElement;
    expect(welcome.contains(shortcut)).toBe(true);
    expect(within(welcome).getByRole("link", { name: isAr ? "طلبات الشراء" : "Buy Requests" })).toBe(shortcut);
    expect(shortcut.getAttribute("href")).toBe(`/usdt-exchange/requests?scope=${side === "seller" ? "available" : "mine"}`);
    expect(screen.getAllByTestId("welcome-buy-requests")).toHaveLength(1);
    await waitFor(() => expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1));

    // Adding the new shortcut must preserve the current trade/listing actions
    // in each responsive welcome layout, including the compact phone branch.
    if (width >= 1024) {
      expect(welcome.querySelector("#workspace-summary")).toBeTruthy();
      // This case checks shortcut navigation, after the lazy workspace is ready.
      // Settle cold module transforms separately from the click/focus deadline.
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(document.getElementById(side === "seller" ? "create-listing" : "my-trade-requests-section")).toBeTruthy());
      fireEvent.click(within(welcome).getByRole("button", { name: side === "seller"
        ? (isAr ? "إنشاء عرض" : "Create Listing")
        : (isAr ? "طلبات صفقاتي" : "My Trade Requests") }));
      await waitFor(() => expect(document.activeElement?.id).toBe(side === "seller" ? "create-listing" : "my-trade-requests-section"));
    } else {
      expect(welcome.querySelector("#workspace-summary")).toBeNull();
      expect(within(welcome).getByRole("link", { name: isAr ? "تصفح البائعين" : "Browse Sellers" }).getAttribute("href")).toBe("/usdt-exchange#marketplace");
      const workspace = within(container.querySelector("#workspace-summary") as HTMLElement);
      if (side === "seller") {
        await waitFor(() => expect(document.getElementById("purchase-requests-section")).toBeTruthy());
        fireEvent.click(workspace.getByRole("button", { name: isAr ? /^طلبات الشراء:/ : /^Purchase Requests:/ }));
        await waitFor(() => expect(document.activeElement?.id).toBe("purchase-requests-section"));
      } else {
        fireEvent.click(workspace.getByRole("button", { name: isAr ? /^الصفقات النشطة:/ : /^Active Trades:/ }));
        await waitFor(() => expect(assignDocument).toHaveBeenLastCalledWith(`/${locale}/trade-room/home-active-trade`));
      }
    }
  });

  it.each(["buyer", "seller"] as const)("hides the %s welcome Buy Requests shortcut when the feature is disabled", async side => {
    user = { ...buyer, emailVerified: true, isPhotoVerified: true, adultConfirmed: true,
      ...(side === "seller" ? { role: "approved_seller" as const, roles: ["approved_seller", "buyer"] as ClientSessionUser["roles"], sellerStatus: "approved_seller" as const, sellerApprovalVerified: true } : {}),
    };
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode={side} usdtRequestsEnabled={false} />);
    await waitFor(() => expect(container.querySelector("#workspace-summary")).toBeTruthy());
    expect(screen.queryByTestId("welcome-buy-requests")).toBeNull();
    expect(screen.queryByRole("link", { name: "Buy Requests" })).toBeNull();
    const welcome = container.querySelector(`[data-account-role="${side === "seller" ? "approved_seller" : "buyer"}"]`) as HTMLElement;
    expect(within(welcome).getByRole("button", { name: side === "seller" ? "Create Listing" : "My Trade Requests" })).toBeTruthy();
  });

  it.each(["emailVerified", "isPhotoVerified", "adultConfirmed"] as const)("does not expose the welcome Buy Requests shortcut without %s", async required => {
    user = { ...buyer, emailVerified: true, isPhotoVerified: true, adultConfirmed: true, [required]: false };
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="buyer" usdtRequestsEnabled />);
    await waitFor(() => expect(container.querySelector("#workspace-summary")).toBeTruthy());
    expect(screen.queryByTestId("welcome-buy-requests")).toBeNull();
  });

  it.each([[1440, "en"], [390, "ar"]] as const)("keeps server workspace controls inert until the final viewport is ready (%s px, %s)", async (width, locale) => {
    viewportWidth = width;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    const element = <UsdtExchangePage locale={locale} initialSessionUser={user} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      // The server cannot know whether these controls will move into the
      // desktop welcome panel. They must not accept a key press before then.
      expect(container.querySelector("#workspace-summary")?.hasAttribute("inert")).toBe(true);
      await act(async () => { root = hydrateRoot(container, element); });
      const workspace = container.querySelector("#workspace-summary") as HTMLElement;
      expect(workspace.hasAttribute("inert")).toBe(false);
      expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
      const button = within(workspace).getByRole("button", { name: locale === "ar" ? /^عروضي:/ : /^My Listings:/ });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(document.activeElement?.id).toBe("my-listings-section"));
    } finally {
      await act(async () => { root?.unmount(); });
      container.remove();
    }
  });

  it("submits an explicit USD Wise purchase with the buyer's reviewed sending account", async () => {
    requests = [];
    user = { ...buyer, emailVerified: true, isPhotoVerified: true, adultConfirmed: true };
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    const listing = { id: "wise-listing", sellerId: "wise-seller", sellerDisplayName: "AT-Wise", photos: [],
      originalAmount: "1000", availableAmount: "1000", price: "1.02", currency: "USD", network: "TRC20", paymentMethod: "Bank Transfer", paymentMethods: ["Bank Transfer"], bankTransferProvider: "wise",
      minimumTrade: "100", maximumTrade: "1000", sellerDescription: "", responseTime: "5 minutes", status: "active", approvalStatus: "approved",
      createdAt: "2026-09-22T10:00:00.000Z", updatedAt: "2026-09-22T10:00:00.000Z" };
    let submitted: Record<string, unknown> | undefined;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/alpha-exchange/listings") return Promise.resolve(Response.json({ listings: [listing] }));
      if (String(input) === "/api/alpha-exchange/wise-accounts") return Promise.resolve(Response.json({ enabled: true, accounts: [{ id: "buyer-wise", provider: "wise", currency: "USD", accountHolderName: "Home Buyer", accountLast4: "0042", routingLast4: "0021", accountType: "checking", ownershipReviewStatus: "manually_reviewed" }] }));
      if (String(input) === "/api/alpha-exchange/purchase-requests" && init?.method === "POST") {
        submitted = JSON.parse(String(init.body));
        return Promise.resolve(Response.json({ error: "Draft fixture received" }, { status: 400 }));
      }
      return fallback(input, init);
    }));
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    fireEvent.click(await screen.findByRole("button", { name: /Buy USDT from AT-Wise/ }));
    fireEvent.change(await screen.findByLabelText(/USDT Amount/, {}, { timeout: 10000 }), { target: { value: "200" } });
    fireEvent.change(screen.getByPlaceholderText(/wallet address/i), { target: { value: "TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8" } });
    expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(await screen.findByLabelText("Your personal Wise account for sending USD"), { target: { value: "buyer-wise" } });
    expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("dialog").textContent).toContain("206.04 USD");
    fireEvent.submit(document.getElementById("buy-usdt-form")!);
    await waitFor(() => expect(submitted).toBeDefined());
    expect(submitted).toMatchObject({ currency: "USD", bankTransferProvider: "wise", buyerWiseAccountId: "buyer-wise", listingId: "wise-listing", paymentMethod: "Bank Transfer", usdtAmount: "200", priceMode: "listing_price" });
    expect(submitted).not.toHaveProperty("accountNumber");
    expect(submitted).not.toHaveProperty("routingNumber");
    expect(submitted).not.toHaveProperty("transactionPurpose");
  }, 20000);

  it.each([["buy", "fetch"], ["offer", "body"]] as const)("releases a stalled %s request %s without repeating it or navigating on a late response", async (mode, phase) => {
    requests = [];
    user = { ...buyer, emailVerified: true };
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    let finish!: (value: unknown) => void;
    const stalled = new Promise((resolve) => { finish = resolve; });
    const listing = { id: "recovery-listing", sellerId: "recovery-seller", sellerDisplayName: "AT-Recovery", photos: [],
      originalAmount: "1000", availableAmount: "1000", price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", paymentMethods: ["Bank Transfer"],
      minimumTrade: "100", maximumTrade: "1000", sellerDescription: "", responseTime: "5 minutes", status: "active", approvalStatus: "approved",
      createdAt: "2026-09-22T10:00:00.000Z", updatedAt: "2026-09-22T10:00:00.000Z" };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/alpha-exchange/listings") return Promise.resolve(Response.json({ listings: [listing] }));
      if (String(input) === "/api/alpha-exchange/purchase-requests" && init?.method === "POST") {
        return phase === "fetch" ? stalled : Promise.resolve({ ok: true, status: 200, headers: new Headers(), text: () => stalled });
      }
      return fallback(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const open = await screen.findByRole("button", { name: mode === "offer" ? /Make a price offer to/ : /Buy USDT from/ });
    fireEvent.click(open);
    await waitFor(() => expect(document.getElementById("buyer-usdt-amount")).toBeTruthy());
    fireEvent.change(document.getElementById("buyer-usdt-amount")!, { target: { value: "200" } });
    const wallet = screen.getByPlaceholderText(/wallet address/i);
    fireEvent.change(wallet, { target: { value: "TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8" } });
    if (mode === "offer") {
      // A late listing-query restoration must not change this into a normal buy.
      expect(screen.getByRole("button", { name: "Submit Price Offer" })).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/Your Price per USDT/), { target: { value: "3.10" } });
    }
    vi.useFakeTimers();
    fireEvent.submit(document.getElementById("buy-usdt-form")!);
    const mutations = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST" && String(init.body).includes("recovery-listing"));
    expect(mutations()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(screen.getByText("We could not confirm the request status. Check your trades before resubmitting.")).toBeTruthy();
    expect((screen.getByRole("button", { name: mode === "offer" ? "Submit Price Offer" : "Start Trade" }) as HTMLButtonElement).disabled).toBe(false);
    expect(mutations()).toHaveLength(1);
    const payload = { purchase: { ...trade, id: "late-created-trade" }, destination: "/trade-room/late-created-trade" };
    await act(async () => { finish(phase === "fetch" ? Response.json(payload) : JSON.stringify(payload)); });
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    expect((document.getElementById("buyer-usdt-amount") as HTMLInputElement).value).toBe("200");
  });

  it.each([[390, "en", "guest"], [1440, "ar", "student"]] as const)("routes a %dpx %s viewer to activation and reveals both actions on return", async (width, locale, role) => {
    viewportWidth = width;
    requests = [];
    user = { ...buyer, role, roles: [role], emailVerified: true };
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    const listings = Array.from({ length: 10 }, (_, i) => ({
      id: `listing-${i}`, sellerId: `seller-${i}`, sellerDisplayName: `AT-${i}`, photos: [],
      originalAmount: "1000", availableAmount: "1000", price: "3.20", currency: "ILS", network: "TRC20",
      paymentMethod: "Bank Transfer", paymentMethods: ["Bank Transfer"], minimumTrade: "100", maximumTrade: "1000",
      sellerDescription: "", responseTime: "5 minutes", status: "active", approvalStatus: "approved",
      createdAt: trade.createdAt, updatedAt: trade.updatedAt,
    }));
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === "/api/alpha-exchange/listings" ? Promise.resolve(Response.json({ listings })) : fallback(input, init)));
    window.history.replaceState({}, "", `/${locale}/usdt-exchange?listing=listing-9`);
    const page = render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    const actions = async () => {
      await waitFor(() => expect(document.getElementById("listing-listing-9")).toBeTruthy());
      return within(document.getElementById("listing-listing-9")!);
    };
    const before = await actions();
    expect(document.getElementById("buy-usdt-form")).toBeNull();
    expect(before.queryByRole("button", { name: /Make a price offer to|تقديم عرض سعر إلى/ })).toBeNull();
    fireEvent.click(before.getByRole("button", { name: locale === "en" ? "Set Up Buyer Access" : "إعداد حساب المشتري" }));
    expect(assignDocument).toHaveBeenCalledWith(`/${locale}/onboarding?mode=buyer&listing=listing-9`);
    page.unmount();
    user = { ...buyer, emailVerified: true };
    window.history.replaceState({}, "", `/${locale}/usdt-exchange?buyerListing=listing-9`);
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    const after = await actions();
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(after.getByRole("button", { name: /Buy USDT from|شراء USDT من/ })).toBeTruthy();
    expect(after.getByRole("button", { name: /Make a price offer to|تقديم عرض سعر إلى/ })).toBeTruthy();
    expect(document.getElementById("buy-usdt-form")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });

  it.each([[390, "en"], [390, "ar"], [1440, "en"], [1440, "ar"]] as const)("restores a direct listing link and preserves a new offer after closing it (%dpx, %s)", async (width, locale) => {
    viewportWidth = width;
    requests = [];
    user = { ...buyer, emailVerified: true };
    const listing = { id: "direct-link-listing", sellerId: "direct-link-seller", sellerDisplayName: "AT-Direct", photos: [],
      originalAmount: "1000", availableAmount: "227.053412", price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", paymentMethods: ["Bank Transfer"],
      minimumTrade: "100", maximumTrade: "1000", sellerDescription: "", responseTime: "5 minutes", status: "active", approvalStatus: "approved",
      createdAt: "2026-09-22T10:00:00.000Z", updatedAt: "2026-09-22T10:00:00.000Z" };
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === "/api/alpha-exchange/listings"
        ? Promise.resolve(Response.json({ listings: [listing] })) : fallback(input, init)));
    window.history.replaceState({}, "", `/${locale}/usdt-exchange?listing=direct-link-listing`);
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    await waitFor(() => expect(document.getElementById("buyer-usdt-amount")).toBeTruthy());
    expect(document.getElementById("buyer-offered-price")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.getElementById("buyer-usdt-amount")).toBeNull();
    expect(new URLSearchParams(window.location.search).has("listing")).toBe(false);
    const card = document.getElementById("listing-direct-link-listing")!;
    expect(Boolean(card.querySelector("details"))).toBe(width < 1024);
    const limits = card.querySelector(".listing-trade-limits");
    expect(limits?.textContent).toContain("200 – 227.053412 USDT");
    expect(limits?.closest("details")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? /تقديم عرض سعر إلى/ : /Make a price offer to/ }));
    await waitFor(() => expect(document.getElementById("buyer-offered-price")).toBeTruthy());
    expect((document.getElementById("buyer-offered-price") as HTMLInputElement).value).toBe("3.19");
    expect(new URLSearchParams(window.location.search).get("listing")).toBe("direct-link-listing");
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });

  it.each([
    { width: 390, locale: "en" as const },
    { width: 1440, locale: "ar" as const },
  ])("reveals seller insights when the asynchronously mounted section becomes visible ($width px, $locale)", async ({ width, locale }) => {
    viewportWidth = width;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    const observations = new Map<Element, { notify: IntersectionObserverCallback; observer: IntersectionObserver }>();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        observations.set(target, { notify: this.callback, observer: this as unknown as IntersectionObserver });
      }
      disconnect = vi.fn();
    });

    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    // The first render also compiles the lazy workspace module on cold test
    // workers. Wait for that boundary before exercising the visibility observer.
    const placeholder = await screen.findByRole("heading", { name: locale === "ar" ? "جاري تحميل الرؤى المتقدمة" : "Advanced insights load on demand" }, { timeout: 10_000 });
    // The observer must attach after the lazy workspace module has mounted.
    // Market cards have their own observers. Exercise the one attached to the
    // seller insights card, independently of component mount order.
    const observedInsights = () => [...observations.entries()].find(([element]) => element.contains(placeholder));
    await waitFor(() => expect(observedInsights()).toBeDefined());
    const [target, { notify, observer }] = observedInsights()!;
    // Observe the visible card, so a quick scroll cannot skip a one-pixel sentinel.
    expect(target.contains(placeholder)).toBe(true);
    const entry = (isIntersecting: boolean): IntersectionObserverEntry => ({
      target, isIntersecting, time: 0, rootBounds: null,
      intersectionRatio: isIntersecting ? 1 : 0,
      boundingClientRect: target.getBoundingClientRect(),
      intersectionRect: target.getBoundingClientRect(),
    });
    await act(async () => notify([entry(false)], observer));
    expect(screen.queryByRole("heading", { name: locale === "ar" ? "ملف البائع" : "Seller Profile" })).toBeNull();
    await act(async () => notify([entry(true)], observer));
    expect(await screen.findByRole("heading", { name: locale === "ar" ? "ملف البائع" : "Seller Profile" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: locale === "ar" ? "الخط الزمني للنشاط" : "Activity Timeline" })).toBeTruthy();
    expect(document.contains(placeholder)).toBe(false);
    expect(observer.disconnect).toHaveBeenCalled();
  });

  it("renders seller insights when the browser has no visibility observer", async () => {
    viewportWidth = 390;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    expect(await screen.findByRole("heading", { name: "Seller Profile" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Advanced insights load on demand" })).toBeNull();
  });

  it.each([390, 1440])("never renders an anonymous buyer workspace at %spx", async width => {
    viewportWidth = width;
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={null} />);
    await act(async () => {});
    expect(container.textContent).toBe("");
    expect(screen.queryByText("Returning to your buyer workspace")).toBeNull();
    expect(screen.queryByText("#AT-000000")).toBeNull();
    expect(screen.queryByText("Start a Trade")).toBeNull();
  });

  it.each(["en", "ar"] as const)("keeps rank progress, moves browsing up, and opens the active trade in one click (%s)", async (locale) => {
    viewportWidth = 390;
    const isAr = locale === "ar";
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} workspaceMode="buyer" />);
    await screen.findByText(isAr ? "مشتري ذهبي" : "Gold Buyer");
    const progress = screen.getByRole("progressbar", { name: isAr ? "تقدم رتبة المشتري" : "Buyer rank progress" });
    // 52,500 USDT is Gold, 2.5% into the 50,000–150,000 segment; the visible progress rounds to 3%.
    expect(progress.getAttribute("aria-valuenow")).toBe("3");
    expect(progress.closest("details")).toBeNull();
    const browse = screen.getByRole("link", { name: isAr ? "تصفح البائعين" : "Browse Sellers" });
    expect(browse.getAttribute("href")).toBe("/usdt-exchange#marketplace");
    expect(screen.queryByText("AT ID")).toBeNull();
    await screen.findByText(isAr ? "انضم كبائع معتمد" : "Become an Approved Seller");
    expect(screen.queryByText(isAr ? "ابحث عن بائع معتمد" : "Find an Approved Seller")).toBeNull();
    const workspace = within(container.querySelector("#workspace-summary")! as HTMLElement);
    expect(workspace.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /العروض المباشرة/ : /Live Listings/ }));
    expect(push).toHaveBeenLastCalledWith("/usdt-exchange#marketplace");
    await waitFor(() => expect(workspace.getByRole("button", { name: isAr ? /الصفقات النشطة/ : /Active Trades/ }).textContent).toContain("1"));
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /الصفقات النشطة/ : /Active Trades/ }));
    expect(assignDocument).toHaveBeenLastCalledWith(`/${locale}/trade-room/home-active-trade`);
    await screen.findByText(isAr ? "سجل صفقاتي" : "My Trade History");
    expect(screen.queryByText(isAr ? "جلسة المستخدم" : "Session")).toBeNull();
    expect(screen.queryByText(isAr ? "تفضيلات الإشعارات" : "Notification Preferences")).toBeNull();
  });

  it("hides the application promotion after a buyer has submitted a request", async () => {
    pending = true;
    render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="buyer" />);
    await screen.findByText("My Trade History");
    await waitFor(() => expect(screen.queryByText("Become an Approved Seller")).toBeNull());
  });

  it("replaces the buyer promotion with approved seller listing management", async () => {
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="seller" />);
    expect(screen.getByRole("heading", { name: "Approved Seller" })).toBeTruthy();
    expect(screen.queryByText("Become an Approved Seller")).toBeNull();
    await screen.findAllByRole("heading", { name: "Silver Seller" });
    const welcome = document.querySelector('[data-account-role="approved_seller"]')!;
    expect(within(welcome as HTMLElement).getByText("38,000.00", { exact: true })).toBeTruthy();
    expect(within(welcome as HTMLElement).getByText("12,000.00 USDT", { exact: true })).toBeTruthy();
    expect(within(welcome as HTMLElement).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("66");
    await waitFor(() => expect(document.getElementById("my-listings-section")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "View and Manage Listings" }));
    expect(document.activeElement?.id).toBe("my-listings-section");
  });

  it("does not offer approved seller management to a suspended account", async () => {
    user = { ...buyer, sellerStatus: "suspended" };
    await act(async () => {
      render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="seller" />);
    });
    expect(screen.queryByRole("button", { name: "View and Manage Listings" })).toBeNull();
  });

  it("keeps the marketplace welcome and workspace without the redundant discovery card", async () => {
    viewportWidth = 390;
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const welcome = within(container.querySelector('[data-account-role="buyer"]') as HTMLElement);
    expect(welcome.getByRole("link", { name: /^AT-\d{6}$/ }).getAttribute("href")).toBe("/profile");
    expect(welcome.getByRole("button", { name: "Copy AT ID" })).toBeTruthy();
    expect(within(container.querySelector("#workspace-summary")! as HTMLElement).getAllByRole("button")).toHaveLength(6);
    await screen.findByText("Become an Approved Seller");
    expect(screen.queryByText("Find an Approved Seller")).toBeNull();
  });

  it.each(["en", "ar"] as const)("opens only the seller's active requests and keeps one integrated workspace (%s)", async (locale) => {
    const isAr = locale === "ar";
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [
      { ...trade, id: "seller-current", sellerId: user.id },
      { ...trade, id: "seller-pending", sellerId: user.id, status: "pending" },
      ...["completed", "review_open", "locked", "cancelled", "declined"].map(status => ({ ...trade, id: `seller-${status}`, sellerId: user.id, status })),
      { ...trade, id: "seller-completed-timestamp", sellerId: user.id, completedAt: trade.updatedAt },
      { ...trade, id: "own-buyer-trade", sellerId: "another-seller" },
    ];
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    await waitFor(() => expect(document.getElementById("my-listings-section")).toBeTruthy());
    const welcome = container.querySelector('[data-account-role="approved_seller"]') as HTMLElement;
    expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
    expect(welcome.querySelector("#workspace-summary")).toBeTruthy();
    const workspace = within(welcome.querySelector("#workspace-summary") as HTMLElement);
    expect(workspace.getAllByRole("button")).toHaveLength(6);
    expect(within(welcome).getAllByRole("button", { name: isAr ? "إنشاء عرض" : "Create Listing" })).toHaveLength(1);
    const filter = await screen.findByRole("combobox", { name: isAr ? "تصفية طلبات الشراء" : "Filter purchase requests" });
    fireEvent.change(filter, { target: { value: "review_open" } });
    fireEvent.change(screen.getByPlaceholderText(isAr ? "ابحث بمعرّف الصفقة أو المشتري أو العرض..." : "Search by trade ID, buyer, listing..."), { target: { value: "old search" } });
    fireEvent.click(within(welcome).getByRole("button", { name: isAr ? "الصفقات النشطة" : "Active Trades" }));
    await waitFor(() => expect(document.activeElement?.id).toBe("purchase-requests-section"));
    expect((filter as HTMLSelectElement).value).toBe("active");
    const section = document.getElementById("purchase-requests-section")!;
    await waitFor(() => expect(section.querySelectorAll('[aria-controls^="seller-trade-details-"]')).toHaveLength(2));
    expect(section.querySelector('[aria-controls="seller-trade-details-seller-current"]')).toBeTruthy();
    expect(section.querySelector('[aria-controls="seller-trade-details-seller-pending"]')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^طلبات الشراء:/ : /^Purchase Requests:/ }));
    expect((filter as HTMLSelectElement).value).toBe("all");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^عروضي:/ : /^My Listings:/ }));
    expect(document.activeElement?.id).toBe("my-listings-section");
    fireEvent.click(within(welcome).getByRole("button", { name: isAr ? "إنشاء عرض" : "Create Listing" }));
    expect(document.activeElement?.id).toBe("create-listing");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^الإشعارات:/ : /^Notifications:/ }));
    expect(document.activeElement?.id).toBe("notification-center-section");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^سوق اليوم:/ : /^Today's Market:/ }));
    expect(document.activeElement?.id).toBe("market-overview");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^ملفي وإنجازاتي:/ : /^My Profile & Achievements:/ }));
    expect(push).toHaveBeenLastCalledWith("/profile");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^إعدادات الحساب:/ : /^Account Settings:/ }));
    expect(push).toHaveBeenLastCalledWith("/settings");
  });

  it.each(["en", "ar"] as const)("explains an empty active queue even when completed requests exist (%s)", async (locale) => {
    const isAr = locale === "ar";
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [{ ...trade, id: "finished-sale", sellerId: user.id, status: "completed" }];
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} workspaceMode="seller" />);
    fireEvent.click(screen.getByRole("button", { name: isAr ? "الصفقات النشطة" : "Active Trades" }));
    expect(await screen.findByText(isAr ? "لا توجد صفقات نشطة حالياً." : "There are no active trades currently.")).toBeTruthy();
    expect(document.activeElement?.id).toBe("purchase-requests-section");
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: isAr ? "عرض عروضي" : "View My Listings" }));
    expect(document.activeElement?.id).toBe("my-listings-section");
    fireEvent.click(screen.getByRole("button", { name: isAr ? "عرض جميع الطلبات" : "View All Requests" }));
    await waitFor(() => expect(document.querySelector('[aria-controls="seller-trade-details-finished-sale"]')).toBeTruthy());
  });

  it("shows a retry instead of an empty-trades claim when the request fails", async () => {
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [];
    requestsUnavailable = true;
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    fireEvent.click(screen.getByRole("button", { name: "Active Trades" }));
    await screen.findByText("We couldn't load your latest trades. Please try again.");
    expect(screen.queryByText("There are no active trades currently.")).toBeNull();
    requestsUnavailable = false;
    fireEvent.click(within(document.getElementById("purchase-requests-section")!).getByRole("button", { name: "Retry" }));
    await screen.findByText("There are no active trades currently.");
  });

  it.each([390, 932, 1440])("honors an immediate Create Listing click while the seller workspace mounts at %dpx", async (width) => {
    viewportWidth = width;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="seller" />);
    const welcome = within(container.querySelector('[data-account-role="approved_seller"]') as HTMLElement);
    const workspace = within(container.querySelector("#workspace-summary") as HTMLElement);
    fireEvent.click(width >= 1280
      ? welcome.getByRole("button", { name: "Create Listing" })
      : workspace.getByRole("button", { name: /^Create Listing:/ }));
    await waitFor(() => expect(document.activeElement?.id).toBe("create-listing"));
    fireEvent.click(workspace.getByRole("button", { name: /^Today's Market:/ }));
    expect(push).toHaveBeenLastCalledWith("/usdt-exchange#market-overview");
  });

  it.each([["en", 390], ["ar", 390], ["en", 1440], ["ar", 1440]] as const)("every Create Listing button opens the form, including the empty marketplace (%s, %dpx)", async (locale, width) => {
    viewportWidth = width;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    const emptyMessage = locale === "ar" ? "لا توجد عروض USDT نشطة متاحة الآن." : "No active USDT listings are available right now.";
    await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === emptyMessage);
    await waitFor(() => expect(document.getElementById("create-listing")).toBeTruthy());
    const buttons = screen.getAllByRole("button", { name: locale === "ar" ? "إنشاء عرض" : "Create Listing" });
    expect(buttons.length).toBeGreaterThan(1);
    for (const button of buttons) {
      fireEvent.click(button);
      expect(document.activeElement?.id).toBe("create-listing");
    }
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it.each([
    ["en", 390, undefined], ["ar", 390, undefined],
    ["en", 932, undefined], ["ar", 932, undefined],
    ["en", 390, "seller"], ["ar", 390, "seller"],
  ] as const)("preserves the existing phone layout and navigation (%s, %dpx, %s)", async (locale, width, mode) => {
    viewportWidth = width;
    const isAr = locale === "ar";
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [{ ...trade, id: "phone-existing-trade", sellerId: user.id }];
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} workspaceMode={mode} />);
    await waitFor(() => expect(document.getElementById("purchase-requests-section")).toBeTruthy());
    const welcome = container.querySelector('[data-account-role="approved_seller"]') as HTMLElement;
    expect(welcome.querySelector(".exchange-welcome-signature__workspace")).toBeNull();
    expect(welcome.querySelector("#workspace-summary")).toBeNull();
    expect(within(welcome).getByRole("link", { name: /^AT-\d{6}$/ }).getAttribute("href")).toBe("/profile");
    expect(within(welcome).getByRole("button", { name: isAr ? "نسخ معرّف AT" : "Copy AT ID" })).toBeTruthy();
    expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
    const workspace = within(container.querySelector("#workspace-summary") as HTMLElement);
    expect(workspace.getAllByRole("button")).toHaveLength(7);
    expect(workspace.getByRole("button", { name: isAr ? /^إنشاء عرض:/ : /^Create Listing:/ })).toBeTruthy();
    const filter = within(document.getElementById("purchase-requests-section")!).getByRole("combobox") as HTMLSelectElement;
    expect(filter.querySelector('option[value="active"]')).toBeNull();
    fireEvent.change(filter, { target: { value: "accepted" } });
    const search = screen.getByPlaceholderText(isAr ? "ابحث بمعرّف الصفقة أو المشتري أو العرض..." : "Search by trade ID, buyer, listing...") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "existing search" } });
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^طلبات الشراء:/ : /^Purchase Requests:/ }));
    expect(filter.value).toBe("accepted");
    expect(search.value).toBe("existing search");
    if (mode) {
      expect(within(welcome).getByRole("link", { name: isAr ? "تصفح البائعين" : "Browse Sellers" }).getAttribute("href")).toBe("/usdt-exchange#marketplace");
      expect(within(welcome).queryByRole("button", { name: isAr ? "الصفقات النشطة" : "Active Trades" })).toBeNull();
    } else {
      fireEvent.click(within(welcome).getByRole("button", { name: isAr ? "الصفقات النشطة" : "Active Trades" }));
      expect(assignDocument).toHaveBeenLastCalledWith(`/${locale}/trade-room/phone-existing-trade`);
    }
  });

  it("explains an empty phone workspace without navigating away", async () => {
    viewportWidth = 390;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [];
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    await screen.findByText("No purchase requests yet.");
    expect(screen.queryByText("There are no active trades currently.")).toBeNull();
    const welcome = within(container.querySelector('[data-account-role="approved_seller"]') as HTMLElement);
    fireEvent.click(welcome.getByRole("button", { name: "Active Trades" }));
    await screen.findByText("You have no active trades right now.");
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it.each(["en", "ar"] as const)("ignores completed, locked and other users' trades on phones (%s)", async locale => {
    viewportWidth = 390;
    const isAr = locale === "ar";
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [
      ...["completed", "review_open", "locked", "cancelled", "declined"].map(status => ({ ...trade, id: status, sellerId: user.id, status })),
      { ...trade, id: "completed-timestamp", sellerId: user.id, completedAt: trade.updatedAt },
      { ...trade, id: "different-seller" },
    ];
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    fireEvent.click(screen.getByRole("button", { name: isAr ? "الصفقات النشطة" : "Active Trades" }));
    await screen.findByText(isAr ? "ليس لديك أي صفقات نشطة الآن." : "You have no active trades right now.");
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it.each(["buyer", "seller"] as const)("shares an in-flight read and opens the trade after an early phone click (%s)", async side => {
    viewportWidth = 390;
    let finishLoading!: () => void;
    requestsLoading = new Promise(resolve => { finishLoading = resolve; });
    if (side === "seller") user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [{ ...trade, sellerId: side === "seller" ? user.id : trade.sellerId }];
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const button = screen.getByRole("button", { name: side === "seller" ? "Active Trades" : /^Active Trades:/ });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.focus(window);
    await screen.findByText("Loading your active trades…");
    expect(screen.queryByText("You have no active trades right now.")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    const purchaseReads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/purchase-requests"));
    expect(purchaseReads()).toHaveLength(1);
    await act(async () => finishLoading());
    await waitFor(() => expect(assignDocument).toHaveBeenCalledWith("/en/trade-room/home-active-trade"));
    expect(assignDocument).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed phone read separate from an empty account and retries on tap", async () => {
    viewportWidth = 390;
    requestsUnavailable = true;
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const button = screen.getByRole("button", { name: /^Active Trades:/ });
    fireEvent.click(button);
    await screen.findByText("We couldn't load your trades. Tap Active Trades to try again.");
    expect(screen.queryByText("You have no active trades right now.")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    requestsUnavailable = false;
    fireEvent.click(button);
    await waitFor(() => expect(assignDocument).toHaveBeenCalledWith("/en/trade-room/home-active-trade"));
  });

  it.each(["fetch", "body"])("releases a stalled Active Trades %s so a phone user can open the current trade", async (phase) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    viewportWidth = 390;
    const original = vi.mocked(fetch).getMockImplementation()!;
    let stalled = true;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (stalled && String(input).includes("/purchase-requests")) {
        return phase === "fetch" ? new Promise<Response>(() => {})
          : Promise.resolve({ ok: true, status: 200, headers: new Headers(), json: () => new Promise(() => {}) } as Response);
      }
      return original(input, init);
    });
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const button = screen.getByRole("button", { name: /^Active Trades:/ });
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByText("We couldn't load your trades. Tap Active Trades to try again.")).toBeTruthy();
    expect(screen.queryByText("You have no active trades right now.")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    stalled = false;
    fireEvent.click(button);
    await waitFor(() => expect(assignDocument).toHaveBeenCalledWith("/en/trade-room/home-active-trade"));
  });

  it("does not navigate after leaving the workspace during a pending read", async () => {
    viewportWidth = 390;
    let finishLoading!: () => void;
    requestsLoading = new Promise(resolve => { finishLoading = resolve; });
    const { unmount } = render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    fireEvent.click(screen.getByRole("button", { name: /^Active Trades:/ }));
    await screen.findByText("Loading your active trades…");
    unmount();
    await act(async () => finishLoading());
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it("does not interpret a malformed response as an empty account", async () => {
    viewportWidth = 390;
    requestsMalformed = true;
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    fireEvent.click(screen.getByRole("button", { name: /^Active Trades:/ }));
    await screen.findByText("We couldn't load your trades. Tap Active Trades to try again.");
    expect(screen.queryByText("You have no active trades right now.")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it("does not reload profile totals when an unchanged trade poll completes", async () => {
    viewportWidth = 390;
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    const welcome = screen.getByRole("region", { name: "Welcome back, Home Buyer" });
    await within(welcome).findByText("Gold Buyer", { exact: true });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Active Trades:/ }).textContent).toContain("1"));
    await act(async () => {});
    const callsTo = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes(path)).length;
    const profilesBefore = callsTo("/auth/profile");
    const readsBefore = callsTo("/purchase-requests");
    await act(async () => { fireEvent.focus(window); });
    await waitFor(() => expect(callsTo("/purchase-requests")).toBeGreaterThan(readsBefore));
    await act(async () => {});
    expect(callsTo("/auth/profile")).toBe(profilesBefore);
  });

  it("moves one workspace at the desktop breakpoint and restores phone filters on resize", async () => {
    viewportWidth = 1023;
    user = { ...buyer, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", sellerApprovalVerified: true };
    requests = [{ ...trade, sellerId: user.id }, { ...trade, id: "finished-sale", sellerId: user.id, status: "completed" }];
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    await waitFor(() => expect(document.getElementById("purchase-requests-section")).toBeTruthy());
    const welcome = container.querySelector('[data-account-role="approved_seller"]') as HTMLElement;
    expect(welcome.querySelector("#workspace-summary")).toBeNull();
    act(() => { viewportWidth = 1024; mediaListeners.forEach(listener => listener()); });
    expect(welcome.querySelector("#workspace-summary")).toBeTruthy();
    expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
    fireEvent.click(within(welcome).getByRole("button", { name: "Active Trades" }));
    expect((screen.getByRole("combobox", { name: "Filter purchase requests" }) as HTMLSelectElement).value).toBe("active");
    await waitFor(() => expect(assignDocument).toHaveBeenLastCalledWith("/en/trade-room/home-active-trade"));
    act(() => { viewportWidth = 390; mediaListeners.forEach(listener => listener()); });
    expect(welcome.querySelector("#workspace-summary")).toBeNull();
    expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
    expect((within(document.getElementById("purchase-requests-section")!).getByRole("combobox") as HTMLSelectElement).value).toBe("all");
    expect(document.querySelector('[aria-controls="seller-trade-details-finished-sale"]')).toBeTruthy();
  });

});

describe("desktop buyer workspace", () => {
  it("rounds completed-purchase summaries only after combining fractional USDT", async () => {
    requests = [
      { ...trade, id: "fractional-first", status: "completed", usdtAmount: "1234.564999", fiatAmount: "3900.00", currency: "ILS" },
      { ...trade, id: "fractional-last", status: "completed", usdtAmount: "0.000002", fiatAmount: "0.01", currency: "ILS" },
    ];
    const fallback = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => String(input).includes("/auth/profile")
      ? Promise.resolve(Response.json({ profile: { id: user.id }, stats: { kind: "buyer", lifetimeCompletedVolumeUsdt: 1234.565001, activeTrades: 0, completedTrades: 2, reviewsGiven: 0 } }))
      : fallback(input, init));
    render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="buyer" />);
    const totalLabel = await screen.findByText("Trading Summary");
    // The two micro-USDT must cross the display rounding boundary. Rounding each row first would incorrectly produce 1,234.56.
    await waitFor(() => expect(totalLabel.parentElement?.textContent).toContain("1,234.57 USDT"));
    const displayed = screen.getAllByText("1,234.56 USDT");
    expect(displayed.some(node => node.closest('button[aria-controls="buyer-trade-details-fractional-first"]'))).toBe(true);
    expect(displayed.some(node => node.parentElement?.textContent?.includes("•"))).toBe(true);
    const welcome = screen.getByRole("region", { name: "Welcome back, Home Buyer" });
    await within(welcome).findByText("Bronze Buyer", { exact: true });
    expect(within(welcome).getAllByRole("definition").some(node => node.textContent === "2 completed purchases")).toBe(true);
  });

  it("keeps USD and ILS average purchase prices separate", async () => {
    requests = [
      { ...trade, id: "ils-completed", status: "completed", currency: "ILS", usdtAmount: "200", fiatAmount: "640" },
      { ...trade, id: "usd-completed", status: "completed", currency: "USD", bankTransferProvider: "wise", usdtAmount: "100", fiatAmount: "102", pricePerUsdt: "1.02" },
    ];
    render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="buyer" />);
    const averageLabel = await screen.findByText((_, element) =>
      element?.tagName === "SPAN" && element.textContent === "Average Purchase Price");
    await waitFor(() => expect(averageLabel.parentElement?.textContent).toContain("3.20 ILS"), { timeout: 10000 });
    expect(averageLabel.parentElement?.textContent).toContain("1.02 USD");
    expect(averageLabel.parentElement?.textContent).not.toContain("2.47");
    fireEvent.click(document.querySelector('[aria-controls="buyer-trade-details-usd-completed"]')!);
    const details = document.getElementById("buyer-trade-details-usd-completed")!;
    expect(details.textContent).toContain("1.02 USD");
    expect(details.textContent).not.toContain("₪1.02");
  });

  it.each([["en", undefined], ["ar", undefined], ["en", "buyer"], ["ar", "buyer"]] as const)("integrates one workspace and navigates every buyer control (%s, %s)", async (locale, mode) => {
    const isAr = locale === "ar";
    requests = [
      { ...trade, id: "buyer-current" },
      { ...trade, id: "buyer-pending", status: "pending" },
      ...["completed", "review_open", "locked", "cancelled", "declined"].map(status => ({ ...trade, id: `buyer-${status}`, status })),
      { ...trade, id: "buyer-completed-timestamp", completedAt: trade.updatedAt },
      { ...trade, id: "different-buyer", buyerId: "another-buyer" },
    ];
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} workspaceMode={mode} />);
    const welcomeRegion = screen.getByRole("region", { name: isAr ? "مرحباً بعودتك، Home Buyer" : "Welcome back, Home Buyer" });
    await within(welcomeRegion).findByText(isAr ? "مشتري ذهبي" : "Gold Buyer", { exact: true });
    const filter = await screen.findByRole("combobox", { name: isAr ? "تصفية صفقات المشتري" : "Filter buyer trades" }) as HTMLSelectElement;
    await screen.findByText(isAr ? "انضم كبائع معتمد" : "Become an Approved Seller");
    expect(screen.queryByText(isAr ? "ابحث عن بائع معتمد" : "Find an Approved Seller")).toBeNull();
    const welcome = within(container.querySelector('[data-account-role="buyer"]') as HTMLElement);
    const workspaceElement = container.querySelector('[data-account-role="buyer"] #workspace-summary') as HTMLElement;
    expect(workspaceElement).toBeTruthy();
    expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
    const workspace = within(workspaceElement);
    expect(workspace.getAllByRole("button")).toHaveLength(6);
    const activeTrades = workspace.getByRole("button", { name: isAr ? /^الصفقات النشطة:/ : /^Active Trades:/ });
    await waitFor(() => expect(activeTrades.textContent).toContain("2"));
    fireEvent.change(filter, { target: { value: "cancelled" } });
    const search = screen.getByPlaceholderText(isAr ? "ابحث بمعرّف الصفقة أو العرض..." : "Search by trade ID or listing...") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "stale filter" } });
    fireEvent.click(activeTrades);
    expect(filter.value).toBe("active");
    expect(search.value).toBe("");
    await waitFor(() => expect(document.activeElement?.id).toBe("my-trade-requests-section"));
    const history = document.getElementById("my-trade-requests-section")!;
    expect(history.querySelectorAll('[aria-controls^="buyer-trade-details-"]')).toHaveLength(2);
    expect(history.querySelector('[aria-controls="buyer-trade-details-buyer-current"]')).toBeTruthy();
    expect(history.querySelector('[aria-controls="buyer-trade-details-buyer-pending"]')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
    fireEvent.click(history.querySelector('[aria-controls="buyer-trade-details-buyer-current"]')!);
    fireEvent.click(within(document.getElementById("buyer-trade-details-buyer-current")!).getByRole("button", { name: isAr ? "متابعة الصفقة النقدية" : "Continue Cash Trade" }));
    expect(assignDocument).toHaveBeenLastCalledWith(`/${locale}/trade-room/buyer-current`);
    fireEvent.click(welcome.getByRole("button", { name: isAr ? "طلبات صفقاتي" : "My Trade Requests" }));
    expect(filter.value).toBe("all");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^الإشعارات:/ : /^Notifications:/ }));
    expect(document.activeElement?.id).toBe("notification-center-section");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^نظرة عامة على السوق:/ : /^Market Overview:/ }));
    if (mode) expect(push).toHaveBeenLastCalledWith("/usdt-exchange#market-overview");
    else expect(document.activeElement?.id).toBe("market-overview");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^ملفي وإنجازاتي:/ : /^My Profile & Achievements:/ }));
    expect(push).toHaveBeenLastCalledWith("/profile");
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^إعدادات الحساب:/ : /^Account Settings:/ }));
    expect(push).toHaveBeenLastCalledWith("/settings");
    for (const button of [welcome.getByRole("button", { name: isAr ? "تصفح البائعين" : "Browse Sellers" }), workspace.getByRole("button", { name: isAr ? /^العروض المباشرة:/ : /^Live Listings:/ })]) {
      fireEvent.click(button);
      if (mode) expect(push).toHaveBeenLastCalledWith("/usdt-exchange#buyer-marketplace-listings");
      else expect(document.activeElement?.id).toBe("buyer-marketplace-listings");
    }
  });

  it.each(["en", "ar"] as const)("explains an empty active queue and links back to listings and history (%s)", async (locale) => {
    const isAr = locale === "ar";
    requests = [{ ...trade, id: "completed-purchase", status: "completed" }];
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    const workspace = within(container.querySelector("#workspace-summary") as HTMLElement);
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^الصفقات النشطة:/ : /^Active Trades:/ }));
    await screen.findByText(isAr ? "لا توجد صفقات نشطة حالياً." : "There are no active trades currently.");
    expect(document.activeElement?.id).toBe("my-trade-requests-section");
    const history = within(document.getElementById("my-trade-requests-section")!);
    fireEvent.click(history.getByRole("button", { name: isAr ? "تصفح البائعين" : "Browse Sellers" }));
    expect(document.activeElement?.id).toBe("buyer-marketplace-listings");
    fireEvent.click(history.getByRole("button", { name: isAr ? "عرض جميع الصفقات" : "View All Trades" }));
    expect(document.querySelector('[aria-controls="buyer-trade-details-completed-purchase"]')).toBeTruthy();
    fireEvent.change(history.getByRole("combobox"), { target: { value: "completed" } });
    expect(document.querySelector('[aria-controls="buyer-trade-details-completed-purchase"]')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(assignDocument).not.toHaveBeenCalled();
  });

  it("shows loading and retry states instead of incorrectly claiming there are no active trades", async () => {
    let finishLoading!: () => void;
    requestsLoading = new Promise(resolve => { finishLoading = resolve; });
    requests = [];
    requestsUnavailable = true;
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="buyer" />);
    const workspace = within(container.querySelector("#workspace-summary") as HTMLElement);
    fireEvent.click(workspace.getByRole("button", { name: /^Active Trades:/ }));
    await screen.findByRole("status", { name: "Loading trades" });
    expect(screen.queryByText("There are no active trades currently.")).toBeNull();
    await act(async () => finishLoading());
    await screen.findByText("We couldn't load your latest trades. Please try again.");
    expect(screen.queryByText("There are no active trades currently.")).toBeNull();
    requestsUnavailable = false;
    fireEvent.click(within(document.getElementById("my-trade-requests-section")!).getByRole("button", { name: "Retry" }));
    await screen.findByText("There are no active trades currently.");
    fireEvent.click(within(document.getElementById("my-trade-requests-section")!).getByRole("button", { name: "Browse Sellers" }));
    expect(push).toHaveBeenLastCalledWith("/usdt-exchange#buyer-marketplace-listings");
  });

  it.each([["en", 390], ["ar", 390], ["en", 932], ["ar", 932]] as const)("preserves the buyer phone marketplace and its navigation (%s, %dpx)", async (locale, width) => {
    viewportWidth = width;
    const isAr = locale === "ar";
    const { container } = render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    await screen.findByText(isAr ? "انضم كبائع معتمد" : "Become an Approved Seller");
    expect(screen.queryByText(isAr ? "ابحث عن بائع معتمد" : "Find an Approved Seller")).toBeNull();
    const welcome = container.querySelector('[data-account-role="buyer"]') as HTMLElement;
    expect(welcome.querySelector("#workspace-summary")).toBeNull();
    const workspace = within(container.querySelector("#workspace-summary") as HTMLElement);
    expect(workspace.getAllByRole("button")).toHaveLength(6);
    expect(within(welcome).getByRole("button", { name: isAr ? "تصفّح السوق" : "Browse Marketplace" })).toBeTruthy();
    expect(workspace.queryByRole("button", { name: isAr ? /^إعدادات الحساب:/ : /^Account Settings:/ })).toBeNull();
    await waitFor(() => expect(workspace.getByRole("button", { name: isAr ? /^الصفقات النشطة:/ : /^Active Trades:/ }).textContent).toContain("1"));
    fireEvent.click(workspace.getByRole("button", { name: isAr ? /^الصفقات النشطة:/ : /^Active Trades:/ }));
    expect(assignDocument).toHaveBeenLastCalledWith(`/${locale}/trade-room/home-active-trade`);
    const history = await screen.findByText(isAr ? "سجل صفقاتي" : "My Trade History");
    expect(history).toBeTruthy();
    expect(document.querySelector('#my-trade-requests-section option[value="active"]')).toBeNull();
  });

  it("restores the phone view and full history when shrinking a desktop buyer window", async () => {
    viewportWidth = 1024;
    requests = [{ ...trade, status: "completed" }];
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    fireEvent.click(within(container.querySelector("#workspace-summary") as HTMLElement).getByRole("button", { name: /^Active Trades:/ }));
    await screen.findByText("There are no active trades currently.");
    act(() => { viewportWidth = 1023; mediaListeners.forEach(listener => listener()); });
    expect(container.querySelector('[data-account-role="buyer"] #workspace-summary')).toBeNull();
    expect(container.querySelectorAll("#workspace-summary")).toHaveLength(1);
    expect((within(document.getElementById("my-trade-requests-section")!).getByRole("combobox") as HTMLSelectElement).value).toBe("all");
    expect(document.querySelector('[aria-controls="buyer-trade-details-home-active-trade"]')).toBeTruthy();
    await screen.findByText("Become an Approved Seller");
    expect(screen.queryByText("Find an Approved Seller")).toBeNull();
  });

  it("focuses the actual listings after a desktop dashboard deep link", async () => {
    window.history.replaceState({}, "", "/en/usdt-exchange#buyer-marketplace-listings");
    try {
      render(<><PageSectionNavigation /><UsdtExchangePage locale="en" initialSessionUser={user} /></>);
      await waitFor(() => expect(document.activeElement?.id).toBe("buyer-marketplace-listings"));
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("does not apply the buyer redesign to the owner account", async () => {
    user = { ...buyer, role: "owner", roles: ["owner", "buyer"] };
    const { container } = render(<UsdtExchangePage locale="en" initialSessionUser={user} workspaceMode="buyer" />);
    const welcome = container.querySelector('[data-account-role="owner"]') as HTMLElement;
    expect(welcome.querySelector("#workspace-summary")).toBeNull();
    expect(within(welcome).getByRole("link", { name: "Owner Dashboard" }).getAttribute("href")).toBe("/admin/alpha-exchange");
    await screen.findByText("My Trade History");
    expect(screen.queryByRole("heading", { name: "Buyer Dashboard" })).toBeNull();
  });
  it.each(["owner", "admin"] as const)("does not invent a buyer workspace for a %s without the buyer role", async (role) => {
    user = { ...buyer, role, roles: [role] };
    render(<UsdtExchangePage locale="en" initialSessionUser={user} />);
    expect(screen.queryByText("My Trade History")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Buyer Dashboard" })).toBeNull();
    expect(screen.getByRole("button", { name: role === "owner" ? "Owner Dashboard" : "Admin Dashboard" })).toBeTruthy();
  });

  it.each(["en", "ar"] as const)("opens the owner's active list directly from the marketplace (%s)", async (locale) => {
    user = { ...buyer, role: "owner", roles: ["owner", "buyer"] };
    render(<UsdtExchangePage locale={locale} initialSessionUser={user} />);
    fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "الصفقات النشطة" : "Active Trades" }));
    expect(push).toHaveBeenCalledWith("/admin/alpha-exchange?section=purchase-requests&status=active");
  });
});
