import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateCardlessUsdtAmount } from "@alpha-traders/contracts";
import { UsdtRequestsWorkspace } from "./usdt-requests-workspace";
import type { DemandView, DemandWorkspace } from "@/types/usdt-demand";

const mocks = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), query: "", session: { user: { id: "buyer" } } as { user: { id: string } | null } }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.query) }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }), Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/components/auth/canonical-session-provider", () => ({ useOptionalCanonicalSession: () => mocks.session }));
const base: DemandWorkspace = { actorId: "buyer", canRespond: false, reference: { price: "3.30", minimum: "2.95", maximum: "3.65" }, requests: [], listings: [], nextCursor: null };
function demand(): DemandView {
  return { id: "demand-one", requesterName: "AT-100", amount: calculateCardlessUsdtAmount("1000", "3.30", true)!, price: "3.30", network: "TRC20", paymentMethod: "Cardless ATM Withdrawal", city: "", revision: 1, state: "open", isMine: true, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), updatedAt: new Date().toISOString(), offers: [] };
}
function mockFocusFrames() {
  let nextId = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { pending.set(++nextId, callback); return nextId; }));
  const cancel = vi.fn((id: number) => { pending.delete(id); });
  vi.stubGlobal("cancelAnimationFrame", cancel);
  return { cancel, pending, flush: () => act(() => {
    const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(callback => callback(0));
  }) };
}
async function openFocusForm(locale: "en" | "ar" = "en") {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(base)));
  const view = render(<><header className="alpha-site-header" style={{ position: "sticky" }} /><UsdtRequestsWorkspace locale={locale} actorId="buyer" /><nav data-mobile-bottom-navigation style={{ position: "fixed" }} /></>);
  fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "إنشاء طلب" : "Create a request" }));
  return view;
}
beforeEach(() => { vi.clearAllMocks(); mocks.query = ""; mocks.session = { user: { id: "buyer" } }; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("USDT request workspace", () => {
  it("translates a server publication denial in Arabic and keeps the entered amount", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => options?.method === "POST"
      ? Response.json({ code: "DAILY_LIMIT", error: "raw English diagnostic" }, { status: 429 }) : Response.json(base)));
    render(<UsdtRequestsWorkspace locale="ar" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "إنشاء طلب" }));
    fireEvent.change(screen.getByLabelText("المبلغ (USDT)"), { target: { value: "5,000" } });
    fireEvent.submit(screen.getByRole("form", { name: "تفاصيل الطلب" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("يمكنك نشر طلبين خلال أي 24 ساعة");
    expect(alert.textContent).not.toContain("raw English diagnostic");
    expect((screen.getByLabelText("المبلغ (USDT)") as HTMLInputElement).value).toBe("5,000");
    expect(mocks.push).not.toHaveBeenCalled();
  });
  it.each(["en", "ar"] as const)("does not expose unknown API diagnostics in the %s workspace", async locale => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ code: "UNEXPECTED_INTERNAL", error: "private server diagnostic", message: "private fallback diagnostic" }, { status: 503 })));
    render(<UsdtRequestsWorkspace locale={locale} actorId="buyer" />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(locale === "ar" ? "تعذر تأكيد النتيجة" : "Could not confirm the result");
    expect(alert.textContent).not.toContain("diagnostic");
  });
  it.each(["en", "ar"] as const)("does not recalculate historical response totals using edited request terms in %s", async locale => {
    const row: DemandView = { ...demand(), revision: 2, amount: "5000", paymentMethod: "Bank Transfer", offers: [
      { id: "old-offer", listingId: "listing-one", price: "3.20", revision: 1, state: "superseded", sellerName: "AT-200", isMine: false, available: false },
      { id: "current-offer", listingId: "listing-two", price: "3.25", revision: 2, state: "open", sellerName: "AT-300", isMine: false, available: true },
    ] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [row] })));
    render(<UsdtRequestsWorkspace locale={locale} actorId="buyer" demandId="demand-one" />);
    await screen.findByText("AT-200");
    const oldCard = document.getElementById("offer-old-offer")!;
    expect(oldCard.textContent).toContain("₪3.20");
    expect(oldCard.textContent).not.toContain("₪16,160.00");
    expect(oldCard.textContent).toContain(locale === "ar" ? "رد على شروط طلب سابقة" : "Response to earlier request terms");
    expect(document.getElementById("offer-current-offer")?.textContent).toContain("₪16,412.50");
  });
  it("distinguishes publication allowance from open trades with sellers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      ...base, publishing: { remaining: 1, nextAllowedAt: null }, buyerCapacity: { used: 2, maximum: 3 },
    })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    const allowance = await screen.findByRole("region", { name: "Your request allowance" });
    expect(allowance.textContent).toContain("Publications left");
    expect(allowance.textContent).toContain("One public post at a time");
    expect(allowance.textContent).toContain("2 of 3 open requests or trades with sellers. One per seller, including price offers.");
  });
  it.each(["en", "ar"] as const)("keeps seller conflicts visible and only allows review of eligible responses in %s", async locale => {
    const row: DemandView = { ...demand(), paymentMethod: "Bank Transfer", offers: [
      { id: "blocked", listingId: "listing-one", price: "3.20", revision: 1, state: "open", sellerName: "AT-200", isMine: false, available: false, matchBlockCode: "PURCHASE_REQUEST_ALREADY_SUBMITTED" },
      { id: "eligible", listingId: "listing-two", price: "3.25", revision: 1, state: "open", sellerName: "AT-300", isMine: false, available: true },
    ] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [row] })));
    render(<UsdtRequestsWorkspace locale={locale} actorId="buyer" demandId={row.id} />);
    await screen.findByText("AT-200");
    const blocked = document.getElementById("offer-blocked")!;
    expect(blocked.closest("details")).toBeNull();
    expect(blocked.textContent).toContain(locale === "ar" ? "مع هذا البائع" : "with this seller");
    expect(within(blocked).queryByRole("button")).toBeNull();
    const review = screen.getByRole("button", { name: locale === "ar" ? "مراجعة الرد" : "Review response" });
    expect(review.closest("article")?.id).toBe("offer-eligible");
    fireEvent.click(review);
    const formName = locale === "ar" ? "مراجعة الصفقة" : "Trade review";
    expect(screen.getByRole("form", { name: formName })).toBeTruthy();
    Object.assign(row.offers[1], { available: false, matchBlockCode: "ACTIVE_TRADE_EXISTS" });
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(screen.queryByRole("form", { name: formName })).toBeNull());
    expect(document.getElementById("offer-eligible")!.textContent).toContain(locale === "ar" ? "بائعين مختلفين" : "different sellers");
    expect(screen.queryByRole("button", { name: locale === "ar" ? "مراجعة الرد" : "Review response" })).toBeNull();
  });
  it("keeps amount typing and the submitted value intact when the reveal frame runs late", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => frames.push(callback)));
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => Response.json(options?.method === "POST"
      ? { destination: "/usdt-exchange/requests/new" } : base));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    const amount = screen.getByLabelText("Amount (USDT)") as HTMLInputElement;
    await act(async () => { amount.focus(); });
    const typeDigit = (digit: string) => {
      const focused = document.activeElement as HTMLInputElement;
      fireEvent.input(focused, { target: { value: focused.value + digit } });
    };
    typeDigit("5");
    expect(amount.value).toBe("5");
    expect(frames).toHaveLength(2); // Delayed reveal plus the native-focus visibility check.
    act(() => { frames.splice(0).forEach(callback => callback(0)); });
    expect(document.activeElement).toBe(amount);
    for (const digit of "000") typeDigit(digit);
    expect(amount.value).toBe("5,000");
    expect((screen.getByLabelText("Payment method") as HTMLSelectElement).value).toBe("Bank Transfer");
    fireEvent.submit(screen.getByRole("form", { name: "Request details" }));
    await waitFor(() => expect(fetcher.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true));
    const submission = fetcher.mock.calls.find(([, options]) => options?.method === "POST")!;
    expect(JSON.parse(String(submission[1]?.body)).terms).toMatchObject({ amount: "5000", paymentMethod: "Bank Transfer" });
  });

  it("still hands keyboard focus to the first form control when the user has not entered the form", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => frames.push(callback)));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(base)));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    const create = await screen.findByRole("button", { name: "Create a request" });
    await act(async () => { create.focus(); });
    fireEvent.click(create);
    act(() => { frames.splice(0).forEach(callback => callback(0)); });
    expect(document.activeElement).toBe(screen.getByLabelText("Payment method"));
  });

  it.each(["select", "button"])("preserves a %s the user focused inside the form before the reveal frame", async control => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => frames.push(callback)));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(base)));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    const selected = control === "select" ? screen.getByLabelText("Network") : screen.getByRole("button", { name: "5,000.00 USDT" });
    await act(async () => { selected.focus(); });
    act(() => { frames.splice(0).forEach(callback => callback(0)); });
    expect(document.activeElement).toBe(selected);
  });

  it.each(["en", "ar"] as const)("brings the natively focused price above phone navigation without changing focus or its value (%s)", async locale => {
    const frames = mockFocusFrames();
    vi.stubGlobal("innerHeight", 640);
    vi.stubGlobal("visualViewport", undefined);
    await openFocusForm(locale);
    frames.flush(); frames.flush();
    const price = document.getElementById("request-price") as HTMLInputElement;
    const header = document.querySelector(".alpha-site-header")!;
    const nav = document.querySelector("[data-mobile-bottom-navigation]")!;
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 80));
    vi.spyOn(nav, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 576, 320, 64));
    let priceTop = 700;
    vi.spyOn(price, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, priceTop, 280, 48));
    const scroll = vi.fn((options: ScrollToOptions) => { priceTop -= options.top ?? 0; });
    vi.stubGlobal("scrollBy", scroll);
    fireEvent.input(price, { target: { value: "3.30" } });
    act(() => { price.focus(); });
    expect(scroll).not.toHaveBeenCalled(); // Wait for the browser's own focus scroll first.
    frames.flush();
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledWith({ top: 180, left: 0, behavior: "instant" });
    expect(price.getBoundingClientRect().bottom).toBeLessThan(nav.getBoundingClientRect().top);
    expect(price.getBoundingClientRect().top).toBeGreaterThan(header.getBoundingClientRect().bottom);
    expect(document.activeElement).toBe(price);
    expect(price.value).toBe("3.30");
  });

  it("uses the visible keyboard/zoom viewport and clears the sticky header without animation", async () => {
    const frames = mockFocusFrames();
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("visualViewport", { offsetTop: 40, height: 300 });
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    const scroll = vi.fn(); vi.stubGlobal("scrollBy", scroll);
    await openFocusForm(); frames.flush(); frames.flush();
    const price = document.getElementById("request-price")!;
    vi.spyOn(document.querySelector(".alpha-site-header")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 90));
    // The layout viewport's bottom navigation is below the on-screen keyboard.
    vi.spyOn(document.querySelector("[data-mobile-bottom-navigation]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 736, 320, 64));
    const bounds = vi.spyOn(price, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 310, 280, 48));
    act(() => { price.focus(); }); frames.flush();
    expect(scroll).toHaveBeenLastCalledWith({ top: 26, left: 0, behavior: "instant" });
    act(() => { price.blur(); }); bounds.mockReturnValue(new DOMRect(20, 70, 280, 48));
    act(() => { price.focus(); }); frames.flush();
    expect(scroll).toHaveBeenLastCalledWith({ top: -28, left: 0, behavior: "instant" });
    expect(document.activeElement).toBe(price);
  });

  it("does not shift controls that native focus already placed inside the safe viewport", async () => {
    const frames = mockFocusFrames();
    vi.stubGlobal("innerHeight", 640); vi.stubGlobal("visualViewport", undefined);
    const scroll = vi.fn(); vi.stubGlobal("scrollBy", scroll);
    await openFocusForm(); frames.flush(); frames.flush();
    const price = document.getElementById("request-price")!;
    vi.spyOn(document.querySelector(".alpha-site-header")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 80));
    vi.spyOn(document.querySelector("[data-mobile-bottom-navigation]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 576, 320, 64));
    vi.spyOn(price, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 200, 280, 48));
    act(() => { price.focus(); }); frames.flush();
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(price);
  });

  it("ignores a queued check when focus has left the workspace and cancels it on unmount", async () => {
    const frames = mockFocusFrames();
    const scroll = vi.fn(); vi.stubGlobal("scrollBy", scroll);
    const view = await openFocusForm(); frames.flush(); frames.flush();
    const price = document.getElementById("request-price")!;
    const outside = document.querySelector("[data-mobile-bottom-navigation]") as HTMLElement;
    outside.tabIndex = 0;
    vi.spyOn(price, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 1500, 280, 48));
    act(() => { price.focus(); outside.focus(); }); frames.flush();
    expect(scroll).not.toHaveBeenCalled(); expect(document.activeElement).toBe(outside);
    act(() => { price.focus(); });
    expect(frames.pending.size).toBe(1);
    const queued = [...frames.pending.values()];
    view.unmount();
    expect(frames.pending.size).toBe(0); expect(frames.cancel).toHaveBeenCalled();
    // Even an already-delivered callback cannot scroll a detached form.
    act(() => queued.forEach(callback => callback(0)));
    expect(scroll).not.toHaveBeenCalled();
  });

  it("shows canonical public identities in buyer cards, seller responses and final review", async () => {
    const requester = { accountId: "AT-123456", displayName: "AT-123456", profileHref: "/u/seller-buyer", approvedSeller: false, sellerRank: null, completedPurchases: 12, buyerProgress: { rank: "bronze" as const, nextRank: "silver" as const, progressPercent: 0 } };
    const seller = { accountId: "AT-654321", displayName: "AT-654321", profileHref: "/u/seller-approved", approvedSeller: true, sellerRank: "gold" as const, completedPurchases: null, buyerProgress: null };
    const row: DemandView = { ...demand(), requester, paymentMethod: "Bank Transfer", amount: "5000", offers: [{ id: "offer-one", listingId: "listing-one", price: "3.30", state: "open", revision: 1, sellerName: seller.displayName, seller, isMine: false, available: true }] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [row] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    await screen.findByText("AT-123456");
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByRole("link", { name: /View profile: AT-123456/ }).getAttribute("href")).toBe("/u/seller-buyer");
    expect(screen.getByRole("link", { name: /View profile: AT-654321/ }).getAttribute("target")).toBe("_blank");
    fireEvent.click(screen.getByRole("button", { name: "Review response" }));
    expect(screen.getAllByText("AT-654321")).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: /View profile: AT-654321/ })).toHaveLength(2);
    expect(screen.getAllByTestId("request-counterparty-identity")).toHaveLength(3);
  });
  it("opens the seller feed from its menu URL and preserves the chosen view in navigation", async () => {
    mocks.query = "scope=available";
    mocks.session = { user: { id: "seller" } };
    const fetcher = vi.fn<(url: string) => Promise<Response>>(async () => Response.json({ ...base, actorId: "seller", canRespond: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="seller" />);
    expect((await screen.findByRole("button", { name: "Buyer requests · Sell USDT" })).getAttribute("aria-pressed")).toBe("true");
    expect(fetcher.mock.calls[0][0]).toContain("scope=available");
    fireEvent.click(screen.getByRole("button", { name: "My buying requests" }));
    expect(mocks.replace).toHaveBeenCalledWith("/usdt-exchange/requests?scope=mine", { scroll: false });
    await screen.findByRole("button", { name: "Create a request" });
  });
  it("returns a buyer with a seller-feed URL to their own requests", async () => {
    mocks.query = "scope=available";
    const fetcher = vi.fn(async (url: string) => Response.json({ ...base, requests: url.includes("scope=mine") ? [demand()] : [] }));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    await screen.findByText("AT-100");
    expect(mocks.replace).toHaveBeenCalledWith("/usdt-exchange/requests?scope=mine", { scroll: false });
    expect(screen.getByRole("button", { name: "My buying requests" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("keeps seller back navigation in the buyer-request feed", async () => {
    mocks.session = { user: { id: "seller" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, actorId: "seller", canRespond: true, requests: [{ ...demand(), isMine: false }] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="seller" demandId="demand-one" />);
    await screen.findByText("AT-100");
    expect(screen.getByRole("link", { name: "Back to requests" }).getAttribute("href")).toBe("/usdt-exchange/requests?scope=available");
  });
  it("blocks price actions after refresh failure and recovers without losing the buyer draft", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    let failed = false;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (failed) throw new TypeError("Failed to fetch");
      return Response.json(base);
    }));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    fireEvent.change(screen.getByLabelText("Amount (USDT)"), { target: { value: "5,000" } });
    expect((screen.getByRole("button", { name: "Publish request" }) as HTMLButtonElement).disabled).toBe(false);
    failed = true; fireEvent.focus(window);
    await waitFor(() => expect(screen.getAllByRole("status").some(node => node.textContent?.includes("We could not refresh the latest price"))).toBe(true));
    expect((screen.getByRole("button", { name: "Publish request" }) as HTMLButtonElement).disabled).toBe(true);
    failed = false; fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Publish request" }) as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByLabelText("Amount (USDT)") as HTMLInputElement).value).toBe("5,000");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows a useful recovery message for a non-JSON server failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Unavailable</html>", { status: 503 })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Refresh the request and check its status");
    expect(screen.queryByRole("button", { name: "Create a request" })).toBeNull();
  });
  it("stops using a quote at its provider expiry without waiting for the next poll", async () => {
    let time = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => time);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, reference: { ...base.reference!, validUntil: new Date(time + 500).toISOString() } })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    fireEvent.change(screen.getByLabelText("Amount (USDT)"), { target: { value: "5,000" } });
    expect((screen.getByRole("button", { name: "Publish request" }) as HTMLButtonElement).disabled).toBe(false);
    time += 1000;
    await waitFor(() => expect((screen.getByRole("button", { name: "Publish request" }) as HTMLButtonElement).disabled).toBe(true), { timeout: 2000 });
    expect(screen.getByText("Waiting for a fresh quote")).toBeTruthy();
  });
  it("clears old account data when an API refresh reports a different signed-in account", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    let actor = "buyer";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, actorId: actor, requests: [demand()] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    await screen.findByText("AT-100");
    actor = "different-account"; fireEvent.focus(window);
    expect((await screen.findByRole("alert")).textContent).toContain("session changed");
    expect(screen.queryByText("AT-100")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit request" })).toBeNull();
  });
  it("blocks opening a trade at request expiry before the next server poll", async () => {
    let time = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => time);
    const latest: DemandView = { ...demand(), expiresAt: new Date(time + 500).toISOString(), paymentMethod: "Bank Transfer", amount: "5000",
      offers: [{ id: "offer-one", listingId: "listing-one", price: "3.30", state: "open", revision: 1, sellerName: "AT-200", isMine: false, available: true }] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [latest] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Review response" }));
    fireEvent.change(screen.getByLabelText(/Your receiving wallet/), { target: { value: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8" } });
    fireEvent.click(screen.getByRole("checkbox"));
    expect((screen.getByRole("button", { name: "Open Trade Room" }) as HTMLButtonElement).disabled).toBe(false);
    time += 1000;
    await waitFor(() => expect((screen.getByRole("button", { name: "Open Trade Room" }) as HTMLButtonElement).disabled).toBe(true), { timeout: 2000 });
  });
  it("explains how to correct a paused legacy amount without changing its price", async () => {
    const row: DemandView = { ...demand(), paymentMethod: "Bank Transfer", amount: "199.999999", state: "paused" };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [row] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId={row.id} />);
    expect(await screen.findByRole("heading", { name: "Review the request amount" })).toBeTruthy();
    expect(screen.getByTestId("next-step-panel").textContent).toContain("at least 200.00 USDT");
    expect(screen.getByRole("heading", { name: "199.999999 USDT" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit request" }));
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Requested price per USDT (ILS)") as HTMLInputElement).value).toBe("3.30");
    fireEvent.change(screen.getByLabelText("Amount (USDT)"), { target: { value: "200" } });
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the ATM cash value selected when editing a request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...base, requests: [demand()] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit request" }));
    expect((screen.getByLabelText("ATM cash total incl. 1% fee (ILS)") as HTMLSelectElement).value).toBe("1000");
  });
  it("requires a fresh quote before publishing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...base, reference: null })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    expect((screen.getByRole("button", { name: "Publish request" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Waiting for a fresh quote")).toBeTruthy();
  });
  it("hides private request data when the signed-in account changes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ ...base, requests: [demand()] })));
    const view = render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit request" }));
    mocks.session = { user: { id: "different-account" } };
    view.rerender(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    expect(screen.getByRole("alert").textContent).toContain("session changed");
    expect(screen.queryByText("AT-100")).toBeNull();
    mocks.session = { user: { id: "buyer" } };
    view.rerender(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    await screen.findByRole("button", { name: "Edit request" });
    expect(screen.queryByRole("button", { name: "Publish request" })).toBeNull();
  });
  it("displays load failures without enabling publication", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Your account needs verification.", code: "VERIFICATION_REQUIRED" }, { status: 403 })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Complete your account verification"));
    expect(screen.queryByRole("button", { name: "Create a request" })).toBeNull();
  });
  it("blocks a stale editor until the buyer explicitly reloads the latest details", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    let latest: DemandView = { ...demand(), paymentMethod: "Bank Transfer", amount: "1000" };
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "PATCH"
      ? Response.json({ error: "This request changed. Refresh before trying again." }, { status: 409 })
      : Response.json({ ...base, requests: [latest] }));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit request" }));
    latest = { ...latest, revision: 2, state: "cancelled", amount: "2000" };
    fireEvent.focus(window);
    await screen.findByRole("heading", { name: /2,000\.00 USDT/ });
    expect((screen.getByLabelText("Amount (USDT)") as HTMLInputElement).value).toBe("1,000");
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Request details" }));
    expect(fetcher.mock.calls.some(([, options]) => options?.method === "PATCH")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Reload latest details" }));
    expect((screen.getByLabelText("Amount (USDT)") as HTMLInputElement).value).toBe("2,000");
  });
  it("clears the editor on navigation and submits explicit edits with the current revision", async () => {
    let second = { ...demand(), id: "demand-two", requesterName: "AT-200", revision: 7 };
    const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === "PATCH") { second = { ...second, revision: second.revision + 1 }; return Response.json({ ok: true }); }
      return Response.json({ ...base, requests: [url.endsWith("demand-two") ? second : demand()] });
    });
    vi.stubGlobal("fetch", fetcher);
    const view = render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit request" }));
    view.rerender(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-two" />);
    await screen.findByText("AT-200");
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Edit request" }));
      fireEvent.submit(screen.getByRole("button", { name: "Save changes" }).closest("form")!);
      await waitFor(() => expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull());
      await waitFor(() => expect((screen.getByRole("button", { name: "Edit request" }) as HTMLButtonElement).disabled).toBe(false));
    }
    const mutations = fetcher.mock.calls.filter(([, options]) => options?.method === "PATCH");
    expect(mutations.map(([url]) => url)).toEqual(Array(2).fill("/api/alpha-exchange/usdt-requests/demand-two"));
    expect(mutations.map(([, options]) => JSON.parse(String(options?.body)).revision)).toEqual([7, 8]);
    expect(mutations.map(([, options]) => JSON.parse(String(options?.body)).action)).toEqual(["edit", "edit"]);
  });
  it("requires an explicit new publication for a cancelled request", async () => {
    let latest: DemandView = { ...demand(), state: "cancelled" };
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "PATCH") { latest = { ...latest, revision: 2, state: "open" }; return Response.json({ ok: true }); }
      return Response.json({ ...base, requests: [latest], publishing: { remaining: 1, nextAllowedAt: null } });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish again" }));
    expect(screen.getByRole("heading", { name: "Publish your request again" })).toBeTruthy();
    fireEvent.submit(screen.getByRole("form", { name: "Request details" }));
    await screen.findByText("Your request is published again for 12 hours. One request slot was used.");
    expect(JSON.parse(String(fetcher.mock.calls.find(([, options]) => options?.method === "PATCH")![1]?.body))).toMatchObject({ action: "renew", revision: 1 });
  });
  it("shows the published Wise USD quantity, unit price, and payment rail in the buyer's request card", async () => {
    const row: DemandView = { ...demand(), amount: "1000", price: "1.00", paymentMethod: "Bank Transfer", currency: "USD", bankTransferProvider: "wise" };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, wiseDraftEnabled: true, requests: [row] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId={row.id} />);
    const card = await screen.findByTestId("request-card");
    expect(within(card).getByRole("heading", { level: 2, name: "1,000.00 USDT" })).toBeTruthy();
    expect(card.textContent).toContain("USD 1.00");
    expect(card.textContent).toMatch(/Bank Transfer.*Wise.*USD/);
  });
  it("shows a fulfilled trade's final quantity and total alongside its original request", async () => {
    const row: DemandView = { ...demand(), amount: "10000", state: "fulfilled", purchaseRequestId: "trade-one",
      settlement: { usdtAmount: "5390", pricePerUsdt: "3.49", fiatAmount: "18999.21", currency: "ILS" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [row] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    const card = await screen.findByTestId("request-card");
    expect(card.textContent).toMatch(/Settled.*5,390/);
    expect(card.textContent).toMatch(/Originally requested.*10,000/);
    expect(card.textContent).toMatch(/Final trade total.*18,999.21/);
  });
  it.each(["matched", "fulfilled"] as const)("locks %s requests and explains where to find the accepted terms", async state => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [{ ...demand(), state, purchaseRequestId: "trade-one" }] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    await screen.findByText(/Accepted requests are locked/);
    expect(screen.queryByRole("button", { name: "Edit request" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish again" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Trade Room" }).getAttribute("href")).toBe("/trade-room/trade-one");
  });
  it("blocks an open editor when the request is accepted elsewhere and closes it on reload", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    let latest = demand();
    const fetcher = vi.fn(async () => Response.json({ ...base, requests: [latest] }));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit request" }));
    latest = { ...latest, state: "matched", purchaseRequestId: "trade-one", revision: 2 };
    fireEvent.focus(window);
    await screen.findByText(/Accepted requests are locked/);
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Reload latest details" }));
    expect(screen.queryByRole("form", { name: "Request details" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit request" })).toBeNull();
  });
  it("shows the new quota and expiry policy in the Arabic buyer workspace", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, publishing: { remaining: 1, nextAllowedAt: null } })));
    render(<UsdtRequestsWorkspace locale="ar" actorId="buyer" />);
    const allowance = await screen.findByRole("region", { name: "فرص نشر طلباتك" });
    expect(allowance.textContent).toContain("من أصل 2");
    expect(allowance.textContent).toContain("12 ساعة");
    expect(allowance.textContent).toContain("عدّل حتى القبول");
  });
  it("requires a new seller selection when the buyer changes the request revision", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    mocks.session = { user: { id: "seller" } };
    let latest: DemandView = { ...demand(), isMine: false, paymentMethod: "Bank Transfer", amount: "1000", price: "3.15" };
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "POST" ? Response.json({ id: "offer-new" })
      : Response.json({ ...base, actorId: "seller", canRespond: true, requests: [latest], listings: [{ id: "listing-one", price: "3.30", amount: "10000" }] }));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="seller" demandId="demand-one" />);
    const listing = await screen.findByLabelText("Your listing") as HTMLSelectElement;
    fireEvent.change(listing, { target: { value: "listing-one" } });
    fireEvent.change(screen.getByLabelText("Your response price (ILS)"), { target: { value: "3.25" } });
    latest = { ...latest, revision: 2, amount: "2000" }; fireEvent.focus(window);
    await screen.findByRole("heading", { name: /2,000\.00 USDT/ });
    await waitFor(() => expect(listing.value).toBe(""));
    expect((screen.getByLabelText("Your response price (ILS)") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Send response" }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetcher.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
    fireEvent.change(listing, { target: { value: "listing-one" } });
    fireEvent.change(screen.getByLabelText("Your response price (ILS)"), { target: { value: "3.20" } });
    fireEvent.submit(screen.getByRole("button", { name: "Send response" }).closest("form")!);
    await screen.findByText("Your response was sent.");
    const mutation = fetcher.mock.calls.find(([, options]) => options?.method === "POST")!;
    expect(JSON.parse(String(mutation[1]?.body))).toMatchObject({ listingId: "listing-one", price: "3.20", revision: 2 });
    expect(listing.value).toBe("");
  });
  it("keeps loaded history on refresh and removes duplicate cursor rows", async () => {
    const rows = Array.from({ length: 31 }, (_, index) => ({ ...demand(), id: "row-" + index, state: "cancelled" as const }));
    const fetcher = vi.fn(async (url: string) => Response.json({
      ...base, requests: url.includes("cursor=") ? rows.slice(29) : rows.slice(0, 30), nextCursor: url.includes("cursor=") ? null : "next-page",
    }));
    vi.stubGlobal("fetch", fetcher);
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getAllByTestId("request-card")).toHaveLength(31));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
    expect(screen.getAllByTestId("request-card")).toHaveLength(31);
  });
  it("hides the entire workspace when pagination reports an account change", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("cursor=")
      ? { ...base, actorId: "another-account" }
      : { ...base, requests: Array.from({ length: 30 }, (_, index) => ({ ...demand(), id: "row-" + index })), nextCursor: "next-page" })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect((await screen.findByRole("alert")).textContent).toContain("session changed");
    expect(screen.queryByText("AT-100")).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });
  it("keeps an accepted request locked after trade cancellation while retaining its trade link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [{ ...demand(), state: "trade_cancelled", purchaseRequestId: "old-trade" }] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    expect(await screen.findByRole("heading", { name: "This request is closed" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View previous Trade Room" }).getAttribute("href")).toBe("/trade-room/old-trade");
    expect(screen.queryByRole("button", { name: "Edit request" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish again" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Continue in your Trade Room" })).toBeNull();
  });
  it("does not tell a seller to edit a paused buyer request", async () => {
    mocks.session = { user: { id: "seller" } };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, actorId: "seller", canRespond: true, requests: [{ ...demand(), isMine: false, state: "paused" }] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="seller" demandId="demand-one" />);
    expect(await screen.findByText(/Refresh later or browse other open requests/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit request" })).toBeNull();
  });
  it("ignores a completed submission after the account context changes", async () => {
    let finish: (response: Response) => void = () => {};
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "POST" ? pending : Response.json(base));
    vi.stubGlobal("fetch", fetcher);
    const view = render(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create a request" }));
    fireEvent.change(screen.getByLabelText("Amount (USDT)"), { target: { value: "5,000" } });
    fireEvent.submit(screen.getByRole("form", { name: "Request details" }));
    await waitFor(() => expect(fetcher.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true));
    mocks.session = { user: { id: "another-account" } };
    view.rerender(<UsdtRequestsWorkspace locale="en" actorId="buyer" />);
    await act(async () => { finish(Response.json({ destination: "/usdt-exchange/requests/new" })); await pending; });
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("session changed");
  });
  it("closes the trade review and clears wallet details when its response becomes unavailable", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    let latest: DemandView = {
      ...demand(), paymentMethod: "Bank Transfer", amount: "5000",
      offers: [{ id: "offer-one", listingId: "listing-one", price: "3.30", state: "open", revision: 1, sellerName: "AT-200", isMine: false, available: true }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...base, requests: [latest] })));
    render(<UsdtRequestsWorkspace locale="en" actorId="buyer" demandId="demand-one" />);
    fireEvent.click(await screen.findByRole("button", { name: "Review response" }));
    fireEvent.change(screen.getByLabelText(/Your receiving wallet/), { target: { value: "private-draft-wallet" } });
    latest = { ...latest, offers: latest.offers.map(offer => ({ ...offer, available: false })) };
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole("form", { name: "Trade review" })).toBeNull());
    expect(screen.getByRole("status").textContent).toContain("no longer available");
    latest = { ...latest, offers: latest.offers.map(offer => ({ ...offer, available: true })) };
    fireEvent.focus(window);
    fireEvent.click(await screen.findByRole("button", { name: "Review response" }));
    expect((screen.getByLabelText(/Your receiving wallet/) as HTMLInputElement).value).toBe("");
  });
});
