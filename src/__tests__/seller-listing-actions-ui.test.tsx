import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { USD_ILS_REFERENCE_SYMBOL } from "@alpha-traders/contracts";

vi.mock("next/image", () => ({ default: () => <span /> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}));

const seller = {
  id: "seller-actions-ui", fullName: "Seller", email: "seller@example.test",
  role: "approved_seller" as const, roles: ["approved_seller" as const, "buyer" as const],
  sellerStatus: "approved_seller" as const, sellerApprovalVerified: true,
  whatsappNumber: "", preferredNetworks: [], preferredPaymentMethods: ["Face-to-Face (Meet in Person)"],
  profilePhotoUrl: "", languages: ["English"], bio: "", country: "Israel", city: "",
  onlineStatus: "online" as const, availabilityStatus: "available" as const,
  createdAt: "2026-09-04T00:00:00.000Z",
};
const listing = {
  id: "listing-ui", sellerId: seller.id, sellerDisplayName: "AT-1", status: "active",
  approvalStatus: "approved", availableAmount: "1000", originalAmount: "1000", price: "3.10",
  currency: "ILS", network: "TRC20", minimumTrade: "100", maximumTrade: "1000",
  paymentMethod: "Face-to-Face (Meet in Person)", paymentMethods: ["Face-to-Face (Meet in Person)"],
  sellerDescription: "Original description", createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z",
  expiresAt: "2027-12-01T00:00:00Z", photos: [],
};
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
let mutations: Array<{ method: string; body: Record<string, unknown>; actorId: string | null; signal?: AbortSignal | null }>;
let workspaceListings: Array<typeof listing>;
let appRender: ReturnType<typeof render>;
let mutationResponse: () => Promise<Response>;
let discordResponse: () => Promise<Response>;

beforeEach(() => {
  mutations = [];
  workspaceListings = [listing];
  mutationResponse = async () => json({ listing: { ...listing, status: "paused" } });
  discordResponse = async () => json({ linked: false, available: false, listings: [] });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn((query: string) => ({ matches: false, media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })) });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/alpha-exchange/listings") && ["PATCH", "POST", "DELETE"].includes(init?.method ?? "")) {
      mutations.push({ method: init!.method!, body: JSON.parse(String(init!.body)), actorId: new Headers(init?.headers).get("x-alpha-expected-user-id"), signal: init?.signal });
      return mutationResponse();
    }
    if (url.includes("/wise-accounts")) return json({ enabled: false, accounts: [] });
    if (url.includes("/api/market/center")) return json({ snapshot: { status: "live", updatedAt: new Date().toISOString(), stale: false, unavailablePairs: [], pairs: {
      btcUsdt: { key: "btcUsdt", label: "BTC / USDT", price: 81000, source: "test", changePercent: null },
      ethUsdt: { key: "ethUsdt", label: "ETH / USDT", price: 2700, source: "test", changePercent: null },
      usdtIls: { key: "usdtIls", label: "USD / ILS", price: 3.054, source: USD_ILS_REFERENCE_SYMBOL, changePercent: null,
        quoteStatus: "live", quotedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString() },
    } } });
    if (url.includes("/seller-settings")) return json({ bankAccounts: [] });
    if (url.includes("/my-listings")) return json({ listings: workspaceListings, summary: { activeListingLimit: 2, openListingCount: 1, openTradeCount: 0,
      pendingCommissionCount: 0, canCreateListing: true, blockedReason: null }, commissionStatus: { status: "clear", pendingCount: 0, amountDue: 0, totalAmountDue: 0, payableRecords: [] } });
    if (url.includes("/api/alpha-exchange/listings")) return json({ listings: [listing] });
    if (url.includes("/purchase-requests")) return json({ requests: [] });
    if (url.includes("/notifications")) return json({ notifications: [], activity: [], unreadCount: 0 });
    if (url.includes("/seller-application")) return json({ application: null });
    if (url.includes("/discord-sharing")) return discordResponse();
    return json({});
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function openListing(locale: "en" | "ar" = "en") {
  appRender = render(<UsdtExchangePage locale={locale} initialSessionUser={seller} workspaceMode="seller" />);
  const manage = await screen.findByRole("button", { name: locale === "ar" ? "إدارة العروض" : "Manage Listings" }, { timeout: 4_000 });
  await waitFor(() => expect((manage as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(manage);
  const section = document.getElementById("my-listings-section")!;
  const scope = within(section);
  const expand = scope.queryByRole("button", { name: /Show details|عرض التفاصيل/ });
  if (expand) fireEvent.click(expand);
  await scope.findByRole("button", { name: locale === "ar" ? "تعديل" : "Edit" });
  return scope;
}

describe("seller listing action outcomes", () => {
  it("loads usable listing controls when optional Discord sharing never responds", async () => {
    discordResponse = () => new Promise<Response>(() => {});
    const scope = await openListing();
    expect((scope.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(["en", "ar"] as const)("does not claim pause success for a malformed receipt (%s)", async locale => {
    mutationResponse = async () => json({});
    const scope = await openListing(locale);
    fireEvent.click(scope.getByRole("button", { name: locale === "ar" ? "إيقاف مؤقت" : "Pause" }));
    await waitFor(() => expect(mutations).toHaveLength(1));
    await scope.findByRole("button", { name: locale === "ar" ? "إعادة تحميل العروض" : "Reload listings" });
    expect(scope.queryByText(locale === "ar" ? /تم إيقاف العرض مؤقتًا/ : /Listing paused\./)).toBeNull();
    expect((scope.getByRole("button", { name: locale === "ar" ? "إيقاف مؤقت" : "Pause" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("releases a stuck pause request and requires a saved-state reload without resending", async () => {
    const scope = await openListing();
    mutationResponse = () => new Promise<Response>(() => {});
    vi.useFakeTimers();
    fireEvent.click(scope.getByRole("button", { name: "Pause" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(scope.getByRole("button", { name: "Reload listings" })).toBeTruthy();
    expect(scope.queryByRole("button", { name: "Pausing..." })).toBeNull();
    expect(mutations).toHaveLength(1);
    fireEvent.click(scope.getByRole("button", { name: "Reload listings" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(mutations).toHaveLength(1);
    expect((scope.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(["Renew", "Duplicate Listing"])("blocks same-tick duplicate %s requests", async name => {
    mutationResponse = () => new Promise<Response>(() => {});
    const scope = await openListing();
    const button = scope.getByRole("button", { name });
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(mutations).toHaveLength(1);
  });

  it("recovers a duplicate publication with the same ID and shows its current status after a lost response", async () => {
    const scope = await openListing();
    mutationResponse = async () => { throw new Error("Connection interrupted"); };
    fireEvent.click(scope.getByRole("button", { name: "Duplicate Listing" }));
    fireEvent.click(await scope.findByRole("button", { name: "Reload listings" }));
    const duplicate = scope.getByRole("button", { name: "Duplicate Listing" }) as HTMLButtonElement;
    await waitFor(() => expect(duplicate.disabled).toBe(false));
    const operationId = mutations[0].body.clientOperationId;
    expect(operationId).toMatch(/^[a-f0-9-]{36}$/i);
    mutationResponse = async () => json({ clientOperationId: operationId, listing: { ...listing, id: "copied", price: "3.25", status: "paused" } });
    fireEvent.click(duplicate);
    await screen.findAllByText(/Your listing was already published. Current status: Paused/);
    expect(mutations).toHaveLength(2);
    expect(mutations[1].body.clientOperationId).toBe(operationId);
    expect(screen.queryByText(/copied listing is live/)).toBeNull();
  });

  it("sends only changed description instead of resubmitting financial terms", async () => {
    mutationResponse = async () => json({ listing: { ...listing, sellerDescription: "Updated description" } });
    const scope = await openListing();
    fireEvent.click(scope.getByRole("button", { name: "Edit" }));
    fireEvent.change(scope.getByLabelText("Seller description"), { target: { value: "Updated description" } });
    fireEvent.submit(scope.getByLabelText("Seller description").closest("form")!);
    await waitFor(() => expect(mutations).toHaveLength(1));
    expect(mutations[0].body).toEqual({ sellerDescription: "Updated description" });
  });
  it.each([
    { id: "another-listing" }, { sellerId: "another-seller" }, { status: "active" },
    { availableAmount: "not-an-amount" }, { price: "Infinity" }, { updatedAt: "" },
  ])("requires a reload for an unconfirmed pause receipt: %j", async invalid => {
    mutationResponse = async () => json({ listing: { ...listing, status: "paused", ...invalid } });
    const scope = await openListing();
    fireEvent.click(scope.getByRole("button", { name: "Pause" }));
    await scope.findByRole("button", { name: "Reload listings" });
    expect(scope.queryByText(/Listing paused\./)).toBeNull();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].actorId).toBe(seller.id);
  });

  it("also bounds a response whose successful JSON body never finishes", async () => {
    const scope = await openListing();
    mutationResponse = async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }) as Response;
    vi.useFakeTimers();
    fireEvent.click(scope.getByRole("button", { name: "Pause" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(scope.getByRole("button", { name: "Reload listings" })).toBeTruthy();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].signal?.aborted).toBe(true);
  });

  it("abandons the old account's pending mutation and listing state after switching accounts", async () => {
    let resolveMutation!: (response: Response) => void;
    mutationResponse = () => new Promise(resolve => { resolveMutation = resolve; });
    const scope = await openListing();
    fireEvent.click(scope.getByRole("button", { name: "Pause" }));
    expect(mutations[0].actorId).toBe(seller.id);
    const secondSeller = { ...seller, id: "seller-account-two" };
    workspaceListings = [{ ...listing, id: "second-account-listing", sellerId: secondSeller.id }];
    appRender.rerender(<UsdtExchangePage locale="en" initialSessionUser={secondSeller} workspaceMode="seller" />);
    await waitFor(() => expect(document.querySelector('[data-listing-id="second-account-listing"]')).not.toBeNull());
    await act(async () => { resolveMutation(json({ listing: { ...listing, status: "paused" } })); });
    expect(mutations[0].signal?.aborted).toBe(true);
    expect(document.querySelector('[data-listing-id="listing-ui"]')).toBeNull();
    expect(screen.queryByText(/Listing paused\./)).toBeNull();
    expect(mutations).toHaveLength(1);
  });

  it("abandons a pending listing mutation when the same account loses seller access", async () => {
    let resolveMutation!: (response: Response) => void;
    mutationResponse = () => new Promise(resolve => { resolveMutation = resolve; });
    const scope = await openListing();
    fireEvent.click(scope.getByRole("button", { name: "Pause" }));
    appRender.rerender(<UsdtExchangePage locale="en" initialSessionUser={{ ...seller, role: "buyer", roles: ["buyer"], sellerStatus: "buyer", sellerApprovalVerified: false }} workspaceMode="seller" />);
    await act(async () => { resolveMutation(json({ listing: { ...listing, status: "paused" } })); });
    expect(mutations[0].signal?.aborted).toBe(true);
    expect(screen.queryByText(/Listing paused\./)).toBeNull();
    expect(document.querySelector('[data-listing-id="listing-ui"]')).toBeNull();
    expect(mutations).toHaveLength(1);
  });

  it("bounds a stalled Discord share, blocks double submission and only polls status afterward", async () => {
    discordResponse = async () => json({ serverTime: new Date().toISOString(), nextEligibleAt: null, cooldownSecondsRemaining: 0, linked: true, available: true, listings: [] });
    const scope = await openListing();
    const share = await scope.findByRole("button", { name: "Share to Discord" });
    mutationResponse = () => new Promise(() => {});
    vi.useFakeTimers();
    act(() => { share.dispatchEvent(new MouseEvent("click", { bubbles: true })); share.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(mutations).toHaveLength(1);
    expect(mutations[0].body.requestKey).toEqual(expect.any(String));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(scope.queryByRole("button", { name: "Accepting share..." })).toBeNull();
    expect(scope.getByText(/The Discord share could not be confirmed/)).toBeTruthy();
    expect((scope.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(mutations).toHaveLength(1);
    expect(mutations[0].signal?.aborted).toBe(true);
  });

  it("abandons a pending Discord share response after an account switch", async () => {
    const sharing = { serverTime: new Date().toISOString(), nextEligibleAt: null, cooldownSecondsRemaining: 0, linked: true, available: true, listings: [] };
    discordResponse = async () => json(sharing);
    let resolveMutation!: (response: Response) => void;
    mutationResponse = () => new Promise(resolve => { resolveMutation = resolve; });
    const scope = await openListing();
    fireEvent.click(await scope.findByRole("button", { name: "Share to Discord" }));
    const secondSeller = { ...seller, id: "seller-account-two" };
    workspaceListings = [{ ...listing, id: "second-account-listing", sellerId: secondSeller.id }];
    appRender.rerender(<UsdtExchangePage locale="en" initialSessionUser={secondSeller} workspaceMode="seller" />);
    await waitFor(() => expect(document.querySelector('[data-listing-id="second-account-listing"]')).not.toBeNull());
    await act(async () => { resolveMutation(json({ accepted: true, mappingId: "share-old-account", sharing })); });
    expect(mutations[0].signal?.aborted).toBe(true);
    expect(screen.queryByText(/Discord share accepted/)).toBeNull();
    expect(document.querySelector('[data-listing-id="listing-ui"]')).toBeNull();
    expect(mutations).toHaveLength(1);
  });

  it("loads a supported legacy currency listing without imposing a new currency policy", async () => {
    workspaceListings = [{ ...listing, currency: "eur" }];
    const scope = await openListing();
    expect((scope.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false);
  });

});
