import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, webcrypto } from "node:crypto";
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import * as cardComponents from "@/components/ui/card";
const navigation = vi.hoisted(() => ({ push: vi.fn(), search: new URLSearchParams() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ useSearchParams: () => navigation.search }));
vi.mock("@/i18n/navigation", () => ({ Link: () => null, useRouter: () => ({ push: navigation.push }) }));
vi.mock("@/components/account/user-safety-actions", () => ({ UserSafetyActions: () => null }));
vi.mock("@/lib/trade-room-analytics", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/trade-room-analytics")>(),
  sendTradeRoomUxEvent: vi.fn(),
}));
import { revealTradeRoomDeepLinkTarget, TradeRoomPage } from "./trade-room-page";
import { readTradeRoomCache, writeTradeRoomCache } from "@/lib/trade-room-client";
import { cancelPageSectionNavigation, revealPageSection } from "@/lib/page-section-navigation";
import type { PurchaseRequest, TradeChatMessage, TradeEvidenceFile } from "@/types/alpha-exchange";

function room(paymentMethod: string, status: PurchaseRequest["status"]) {
  return {
    request: { id: "feedback-request", tradeId: "feedback-trade", buyerId: "feedback-buyer", sellerId: "feedback-seller", status,
      paymentMethod, usdtAmount: "100", fiatAmount: "320", network: "TRC20", currency: "ILS", buyerWalletAddress: "",
      createdAt: "2026-09-22T00:00:00.000Z", updatedAt: "2026-09-22T00:00:00.000Z", timeline: [], messages: [],
    },
    listing: null, counterpart: { buyerName: "Buyer", sellerName: "Seller" }, messages: [] as TradeChatMessage[],
    poke: { available: false, canPoke: false, cooldownUntil: null, cooldownRemainingSeconds: 0, counterpartRole: "buyer" },
    deadlineAt: null, releaseDeadlineActive: false, sellerCommissionDueCount: 0, sellerCommissionDueAmount: 0, hasOpenDispute: false, canOpenDispute: false,
  };
}
const seller = { id: "feedback-seller", role: "approved_seller" as const, fullName: "Seller" };
const buyer = { id: "feedback-buyer", role: "buyer" as const, fullName: "Buyer" };
function savedEvidence(content = "receipt", side: "buyer" | "seller" = "buyer"): TradeEvidenceFile {
  const actor = side === "buyer" ? buyer : seller;
  return {
    id: `evidence-${createHash("sha256").update(`feedback-request\0${actor.id}\0${side}\0image/png\0`).update(content).digest("hex").slice(0, 32)}`,
    purchaseRequestId: "feedback-request", side, uploadedByUserId: actor.id, uploadedAt: "2026-09-22T00:00:01.000Z",
    fileName: "receipt.png", mimeType: "image/png", sizeBytes: Buffer.byteLength(content), storagePath: "db://synthetic-evidence", status: "uploaded",
  };
}
function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

async function answerActionDialog(confirm = true) {
  const dialog = screen.getByRole("dialog");
  const message = within(dialog).getByRole("heading").textContent;
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: confirm ? /^(Confirm|تأكيد)$/ : /^(Cancel|إلغاء)$/ }));
  });
  return message;
}

function expectHeaderTradeDetails() {
  const details = screen.getByTestId("trade-details") as HTMLDetailsElement;
  const header = screen.getByTestId("trade-room-summary");
  expect(header.contains(details)).toBe(true);
  expect(screen.getAllByTestId("trade-details")).toHaveLength(1);
  expect(header.compareDocumentPosition(document.getElementById("action-required")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  return details;
}

class RoomStream extends EventTarget {
  static instances: RoomStream[] = [];
  close = vi.fn();
  constructor() { super(); RoomStream.instances.push(this); }
  snapshot(value: ReturnType<typeof room>) {
    this.dispatchEvent(new MessageEvent("trade-room", { data: JSON.stringify(value) }));
  }
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  navigation.search = new URLSearchParams();
  window.history.replaceState(null, "", "/");
  navigation.push.mockReset();
  RoomStream.instances = [];
  vi.stubGlobal("EventSource", RoomStream);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  // Embedded browsers may suppress native confirmations. Every financial
  // action below must use the visible in-page confirmation instead.
  vi.spyOn(window, "confirm").mockImplementation(() => { throw new Error("Native dialogs are unavailable"); });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.open = false; } });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => { cleanup(); cancelPageSectionNavigation(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("guided action viewport geometry", () => {
  function geometry(element: Element, top: number, height: number) {
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
      x: 0, y: top, top, bottom: top + height, left: 0, right: 390, width: 390, height, toJSON: () => ({}),
    });
  }

  function viewport() {
    vi.stubGlobal("visualViewport", { offsetTop: 0, height: 844 });
    vi.stubGlobal("scrollY", 120);
    render(<>
      <header data-testid="viewport-header" />
      <section id="action-required" tabIndex={-1}>
        <div data-testid="trade-current-wallet">Buyer wallet</div>
        <div data-testid="trade-primary-action"><button type="button">Confirm delivery</button></div>
        <div data-testid="trade-action-feedback" tabIndex={-1}>Payment received</div>
      </section>
      <nav data-testid="trade-room-mobile-navigation" />
    </>);
    geometry(screen.getByTestId("viewport-header"), 0, 56);
    geometry(screen.getByTestId("trade-room-mobile-navigation"), 760, 84);
    return document.getElementById("action-required")!;
  }

  it("reveals the wallet and primary action above the mobile footer while preserving the requested focus target", () => {
    const card = viewport();
    const wallet = screen.getByTestId("trade-current-wallet");
    const primary = screen.getByTestId("trade-primary-action");
    const feedback = screen.getByTestId("trade-action-feedback");
    geometry(card, 180, 800);
    geometry(wallet, 480, 340);
    geometry(primary, 840, 44);
    geometry(feedback, 900, 44);
    for (const target of [card, feedback]) {
      vi.mocked(window.scrollTo).mockClear();
      act(() => revealTradeRoomDeepLinkTarget(target));
      expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 528, behavior: "auto" });
      const scrollDelta = 528 - window.scrollY;
      expect(wallet.getBoundingClientRect().top - scrollDelta).toBe(72);
      expect(primary.getBoundingClientRect().bottom - scrollDelta).toBeLessThan(760 - 24);
      expect(document.activeElement).toBe(target);
    }
  });

  it.each([310, 700])("reveals the chat input above the fixed footer with %spx of content above it", height => {
    viewport();
    render(<section id="chat" tabIndex={-1}><textarea data-testid="trade-chat-composer" /><div data-testid="trade-chat-tools" /></section>);
    const card = document.getElementById("chat")!;
    const input = screen.getByTestId("trade-chat-composer");
    geometry(card, 400, height + 200);
    geometry(input, 400 + height, 48);
    geometry(screen.getByTestId("trade-chat-tools"), 456 + height, 44);
    act(() => revealTradeRoomDeepLinkTarget(card));
    const scroll = vi.mocked(window.scrollTo).mock.calls.at(-1)?.[0] as unknown as ScrollToOptions;
    expect(input.getBoundingClientRect().bottom - (scroll.top! - window.scrollY)).toBeLessThanOrEqual(736);
    expect(screen.getByTestId("trade-chat-tools").getBoundingClientRect().bottom - (scroll.top! - window.scrollY)).toBeLessThanOrEqual(736);
    expect(document.activeElement).toBe(card);
  });

  it("adjusts only the focused composer when the phone keyboard covers it", async () => {
    const visual = Object.assign(new EventTarget(), { height: 390, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", visual);
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "accepted"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const field = await screen.findByTestId("trade-chat-composer");
    geometry(field, 500, 48);
    visual.dispatchEvent(new Event("resize"));
    expect(scroll).not.toHaveBeenCalled();
    field.focus();
    visual.dispatchEvent(new Event("resize"));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 222, behavior: "instant" });
    visual.height = 844;
    visual.dispatchEvent(new Event("resize"));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("does not move a wallet and primary action already visible between the header and mobile footer", () => {
    const card = viewport();
    geometry(card, 180, 400);
    geometry(screen.getByTestId("trade-current-wallet"), 240, 180);
    geometry(screen.getByTestId("trade-primary-action"), 470, 44);
    act(() => revealTradeRoomDeepLinkTarget(card));
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(card);
  });
});

describe("compact Trade Room navigation", () => {
  it.each(["en", "ar"] as const)("keeps the exact send quantity visible beside the rounded summary in %s", async locale => {
    const current = room("Bank Transfer", "usdt_release_pending");
    current.request.usdtAmount = "100.123456";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={seller} />);
    const summary = await screen.findByTestId("trade-room-summary");
    expect(summary.textContent).toContain("100.12 USDT");
    const exact = within(summary).getByTestId("trade-room-exact-usdt");
    expect(exact.textContent).toBe("100.123456 USDT");
    expect(exact.getAttribute("dir")).toBe("ltr");
    expect(exact.closest("details, [hidden]")).toBeNull();
    expect(current.request.usdtAmount).toBe("100.123456");
  });
  it.each(["payment_sent", "usdt_sent", "disputed"] as const)("does not ask the buyer to pay again in any visible fee guidance for %s", async state => {
    const current = room("Bank Transfer", state === "disputed" ? "accepted" : state);
    current.hasOpenDispute = state === "disputed";
    Object.assign(current.request, { feePolicyVersion: "buyer_seller_1pct_v1" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    await screen.findByTestId("trade-room-summary");
    expect(screen.getByRole("main").textContent).not.toContain("Pay the displayed total to the seller.");
    expect(screen.getByRole("main").textContent).toContain("saved trade total, not a new payment request");
  });

  it.each(["usdt_release_pending", "usdt_sent"] as const)("uses neutral missing-proof copy for the buyer at %s", async status => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", status))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const evidence = await screen.findByTestId("trade-evidence-details");
    expect(evidence.textContent).toContain("Not uploaded yet.");
    expect(evidence.textContent).not.toContain("Upload will be available at the USDT release stage.");
    expect(evidence.textContent).not.toContain("Waiting for seller upload.");
  });

  it.each(["en", "ar"] as const)("keeps one chat composer directly after the action and before supporting records in %s", async locale => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "accepted"))));
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
    const records = await screen.findByTestId("trade-supporting-records");
    const action = document.getElementById("action-required")!;
    const chat = document.getElementById("chat")!;
    expect(action.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chat.compareDocumentPosition(records) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByTestId("trade-chat-composer")).toHaveLength(1);
    expect(screen.getAllByTestId("trade-chat-send")).toHaveLength(1);
    expect(document.querySelectorAll("#action-required")).toHaveLength(1);
    expect(within(screen.getByTestId("trade-primary-action")).getAllByRole("button")).toHaveLength(1);
  });

  it("folds empty evidence while keeping legacy evidence navigation operable", async () => {
    const fetchMock = vi.fn(async () => Response.json(room("Bank Transfer", "accepted")));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const details = await screen.findByTestId("trade-evidence-details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    const evidence = document.getElementById("evidence")!;
    act(() => revealTradeRoomDeepLinkTarget(evidence));
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(evidence);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps a seller's available receipt visible for verification", async () => {
    const current = room("Bank Transfer", "payment_sent");
    Object.assign(current.request, { buyerEvidence: savedEvidence() });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const details = await screen.findByTestId("trade-evidence-details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    const receipt = screen.getByTestId("trade-current-receipt");
    const action = screen.getByTestId("trade-primary-action");
    expect(document.getElementById("action-required")!.contains(receipt)).toBe(true);
    expect(receipt.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(receipt).getByRole("button", { name: "receipt.png" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "receipt.png" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Confirm Money Received" })).toBeTruthy();
    expect(document.querySelectorAll("#evidence")).toHaveLength(1);
    act(() => revealTradeRoomDeepLinkTarget(document.getElementById("evidence")!));
    expect(document.activeElement).toBe(receipt);
  });

  it("keeps release-stage evidence open and mounts the required upload control once", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "usdt_release_pending"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const details = await screen.findByTestId("trade-evidence-details") as HTMLDetailsElement;
    expect(details.open).toBe(true);
    expect(screen.getAllByLabelText("Choose USDT release proof")).toHaveLength(1);
  });

  it("folds the buyer's bank record after payment without fetching or authorizing another disclosure", async () => {
    const current = room("Bank Transfer", "payment_sent");
    Object.assign(current.request, { sellerBankAccountId: "bank-1" });
    const fetchMock = vi.fn(async () => Response.json(current));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const details = await screen.findByTestId("trade-bank-details-disclosure") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    const record = document.getElementById("trade-bank-payment-details")!;
    act(() => revealTradeRoomDeepLinkTarget(record));
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(record);
    expect(screen.getByRole("button", { name: "Reveal Bank Details" })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("Smart Trade Room safety and language integration", () => {
  it.each(["evidence", "payment-timestamp", "withdrawal-code"] as const)("preserves recovery controls but does not request another payment for accepted records with %s", async recorded => {
    const current = room(recorded === "withdrawal-code" ? "Cardless ATM Withdrawal" : "Bank Transfer", "accepted");
    Object.assign(current.request, { feePolicyVersion: "buyer_seller_1pct_v1" }, recorded === "evidence" ? { buyerEvidence: savedEvidence() }
      : recorded === "payment-timestamp" ? { paymentSentAt: "2026-09-22T00:00:01.000Z" }
      : { sensitivePaymentKind: "cardless_code", sensitivePaymentSharedAt: "2026-09-22T00:00:01.000Z" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const total = await screen.findByTestId("inclusive-payment-total");
    expect(total.textContent).toContain("Saved trade total");
    expect(total.textContent).toContain("Do not pay again or create another code");
    expect(total.textContent).not.toContain("Pay this total once");
    expect(screen.getByRole("heading", { name: "Check the recorded payment" })).toBeTruthy();
    expect(screen.getByTestId("smart-payment-instructions").textContent).toContain("Do not pay again or create another code");
    expect(screen.getByTestId("trade-step-details").textContent).toContain("Check the existing record and follow the current step");
    const action = within(screen.getByTestId("trade-primary-action")).getAllByRole("button")[0] as HTMLButtonElement;
    expect(action.disabled).toBe(false);
  });

  it("does not mistake bank-detail disclosure for a reported payment", async () => {
    const current = room("Bank Transfer", "accepted");
    Object.assign(current.request, { sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: "2026-09-22T00:00:01.000Z" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const total = await screen.findByTestId("inclusive-payment-total");
    expect(total.textContent).toContain("Full amount to pay the seller");
    expect(screen.queryByRole("heading", { name: "Check the recorded payment" })).toBeNull();
    expect(screen.getByTestId("smart-payment-instructions").textContent).toContain("pay the displayed total once");
  });

  it.each(["visibility", "bfcache"])("blocks financial actions during a deferred %s resume read without replaying them", async surface => {
    const current = room("Bank Transfer", "payment_sent");
    const resumed = deferredResponse();
    let reads = 0;
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => ++reads === 1
      ? Promise.resolve(Response.json(current)) : resumed.promise);
    vi.stubGlobal("fetch", fetchMock);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const button = await screen.findByRole("button", { name: "Confirm Money Received" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    const oldStream = RoomStream.instances[0];
    if (surface === "visibility") {
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
    } else {
      fireEvent(window, new PageTransitionEvent("pagehide", { persisted: true }));
    }
    expect(button.disabled).toBe(true);
    if (surface === "visibility") {
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
    } else {
      fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(button.disabled).toBe(true);
    expect(screen.getByTestId("trade-step-details").textContent).toContain("Checking the latest trade");
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => oldStream.snapshot(current));
    expect(button.disabled).toBe(true);
    await act(async () => resumed.resolve(Response.json(current)));
    expect(button.disabled).toBe(false);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("does not trust a pre-suspend HTTP result and starts a fresh read despite the old pending request", async () => {
    vi.useFakeTimers();
    const current = room("Bank Transfer", "payment_sent");
    const oldRead = deferredResponse();
    const freshRead = deferredResponse();
    let reads = 0;
    const fetchMock = vi.fn(() => ++reads === 1 ? Promise.resolve(Response.json(current))
      : reads === 2 ? oldRead.promise : freshRead.promise);
    vi.stubGlobal("fetch", fetchMock);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />); });
    await act(async () => RoomStream.instances[0].snapshot(current));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const button = screen.getByRole("button", { name: "Confirm Money Received" }) as HTMLButtonElement;
    await act(async () => oldRead.resolve(Response.json(current)));
    expect(button.disabled).toBe(true);
    await act(async () => freshRead.resolve(Response.json({ ...current, hasOpenDispute: true })));
    expect(button.disabled).toBe(true);
    expect(screen.getByTestId("trade-step-details").textContent).toContain("Trade paused for dispute review");
  });

  it("requires a current room after returning to an already-open financial confirmation", async () => {
    const current = room("Bank Transfer", "payment_sent");
    const resumed = deferredResponse();
    let reads = 0;
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => ++reads === 1 ? Promise.resolve(Response.json(current)) : resumed.promise);
    vi.stubGlobal("fetch", fetchMock);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm Money Received" }));
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await answerActionDialog();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    expect(screen.getByRole("alert").textContent).toContain("Checking the latest trade");
    await act(async () => resumed.resolve(Response.json(current)));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });

  it.each(["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "review_open", "completed", "locked", "cancelled", "declined"] as const)("shows a saved total rather than a new payment instruction at %s", async status => {
    const current = room("Bank Transfer", status);
    Object.assign(current.request, { feePolicyVersion: "buyer_seller_1pct_v1" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const total = await screen.findByTestId("inclusive-payment-total");
    expect(total.textContent).toContain("Saved trade total");
    expect(total.textContent).not.toContain("Full amount to pay the seller");
    expect(total.textContent).not.toContain("Pay this total once");
    expect(total.textContent).toContain("Do not pay again");
  });

  it.each([
    { actor: buyer, locale: "en" as const },
    { actor: seller, locale: "ar" as const },
  ])("shows the saved request after admin listing closure for the $actor.role in $locale", async ({ actor, locale }) => {
    const current = room("Bank Transfer", "declined");
    Object.assign(current.request, {
      priceMode: "buyer_offer", pricePerUsdt: "3.20", listingPriceAtRequest: "3.40",
      termsProposal: { id: "seller-counter", kind: "counter_offer", status: "pending", pricePerUsdt: "3.30",
        usdtAmount: "100", fiatAmount: "330.00", createdAt: current.request.createdAt },
      timeline: [{ id: "listing-closure", type: "price_offer_declined", actorRole: "admin", actorUserId: "admin",
        message: "Request declined because an admin closed the listing", createdAt: current.request.updatedAt }],
    });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale={locale} requestId={current.request.id} actor={actor} />);
    const total = await screen.findByTestId("inclusive-payment-total");
    const banner = document.getElementById("status-banner")!;
    expect(total.textContent).toContain("320.00");
    expect(total.textContent).not.toContain("330.00");
    expect(banner.textContent).toContain(locale === "ar" ? "تم رفض الطلب" : "Request declined");
    expect(banner.textContent).not.toMatch(/review the proposed|waiting for the buyer to review|راجع شروط الصفقة المقترحة|بانتظار موافقة المشتري على الشروط/i);
    expect(screen.queryByTestId("trade-amount-action")).toBeNull();
    expect(document.body.textContent).toContain(locale === "ar" ? "تم رفض عرض السعر" : "Request declined because an admin closed the listing");
    expect(document.body.textContent).not.toMatch(/Seller Rejected the Trade Request|رفض البائع (طلب الصفقة|عرض السعر)/);
  });

  it.each(["usdt_sent", "cancelled", "review_open", "completed", "locked"] as const)("shows pending partial-delivery terms only while the request is live at %s", async status => {
    const current = room("Face-to-Face (Meet in Person)", status);
    Object.assign(current.request, {
      pricePerUsdt: "3.20", termsProposal: { id: "reported-delivery", kind: "amount_correction", status: "pending",
        pricePerUsdt: "3.20", usdtAmount: "60", fiatAmount: "192.00", createdAt: current.request.createdAt,
        partialDelivery: { originalUsdtAmount: "100", originalFiatAmount: "320.00", currency: "ILS" } },
    });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId={current.request.id} actor={buyer} />);
    const total = await screen.findByTestId("inclusive-payment-total");
    expect(total.textContent).toContain(status === "usdt_sent" ? "192.00" : "320.00");
    expect(Boolean(screen.queryByTestId("actual-delivery"))).toBe(status === "usdt_sent");
  });

  it("pauses payment instructions everywhere, including the amount summary and expanded step details", async () => {
    const current = { ...room("Bank Transfer", "accepted"), hasOpenDispute: true };
    Object.assign(current.request, { feePolicyVersion: "buyer_seller_1pct_v1" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const total = await screen.findByTestId("inclusive-payment-total");
    expect(total.textContent).toContain("Saved trade total");
    expect(total.textContent).toContain("Do not send further payment or USDT");
    expect(total.textContent).not.toContain("Pay this total once");
    const details = screen.getByTestId("trade-step-details");
    fireEvent.click(within(details).getByText("Step details and updates"));
    expect(details.textContent).toContain("Do not send further payment or USDT");
    expect(details.textContent).not.toContain("Your action:");
  });

  it("rejects a room read for a different trade rather than enabling its financial actions", async () => {
    const wrong = room("Bank Transfer", "pending");
    wrong.request.id = "different-request";
    wrong.request.tradeId = "different-trade";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(wrong)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    expect(await screen.findByRole("heading", { name: "Unable to open Trade Room" })).toBeTruthy();
    expect(screen.getByText("The Trade Room response could not be verified. Refresh the room before acting.")).toBeTruthy();
    expect(screen.queryByTestId("trade-primary-action")).toBeNull();
    expect(readTradeRoomCache("feedback-request", seller.id)).toBeNull();
  });
  it("does not act on cached first paint until the current room is confirmed", async () => {
    const current = room("Cardless ATM Withdrawal", "pending");
    writeTradeRoomCache("feedback-request", seller.id, current);
    const response = deferredResponse();
    const fetchMock = vi.fn(() => response.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const button = await screen.findByRole("button", { name: "Accept Trade" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(/Checking the latest trade/).length).toBeGreaterThan(0);
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => response.resolve(Response.json(current)));
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("pauses disputed progression while leaving the chat and support accessible", async () => {
    const current = { ...room("Bank Transfer", "payment_sent"), hasOpenDispute: true };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const button = await screen.findByRole("button", { name: "Confirm Money Received" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe("trade-primary-disabled");
    expect(screen.getByTestId("smart-trade-help")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Trade message" }) as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.getAllByText(/Trade paused for dispute review/).length).toBeGreaterThan(0);
  });

  it("does not give a nonparticipant owner buyer instructions or a payment button", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "accepted"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={{ id: "owner", role: "owner", fullName: "Owner" }} />);
    expect(await screen.findByRole("heading", { name: "Staff view" })).toBeTruthy();
    expect(screen.queryByTestId("trade-primary-action")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry Payment Receipt" })).toBeNull();
  });

  it("requires full-payment consent for legacy bank receipt confirmation and can cancel it", async () => {
    const current = room("Bank Transfer", "payment_sent");
    const fetchMock = vi.fn(async () => Response.json(current));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm Money Received" }));
    expect(screen.getByRole("dialog").textContent).toContain("Do not confirm a short payment");
    expect(await answerActionDialog(false)).toContain("320.00");
    expect(fetchMock.mock.calls).toHaveLength(1);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
  });

  it("does not upload a receipt when terms change during the payment confirmation", async () => {
    const current = room("Bank Transfer", "accepted");
    const fetchMock = vi.fn(async () => Response.json(current));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    fireEvent.change(await screen.findByLabelText("Choose payment receipt"), { target: { files: [new File(["proof"], "retained.png", { type: "image/png" })] } });
    expect(screen.getByRole("dialog").textContent).toContain("I have actually paid the full ILS 320");
    const changed = { ...current, request: { ...current.request, fiatAmount: "400", updatedAt: "2026-09-22T00:01:00Z" } };
    await act(async () => RoomStream.instances.at(-1)!.snapshot(changed));
    await answerActionDialog();
    expect(fetchMock.mock.calls).toHaveLength(1);
    expect(screen.getByText("retained.png")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("trade changed");
  });

  it.each(["missing", "different"])("does not claim a status update from a %s canonical acknowledgement", async kind => {
    const current = room("Bank Transfer", "payment_sent");
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "PATCH"
      ? Response.json(kind === "missing" ? {} : { request: { ...current.request, id: "another-trade", status: "funds_received" } })
      : Response.json(current));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm Money Received" }));
    await answerActionDialog();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("valid server acknowledgement"));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    expect(screen.queryByText("Money Received", { exact: true })).toBeNull();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it.each([
    ["financial terms", { fiatAmount: "400" }],
    ["network", { network: "ERC20" }],
    ["buyer", { buyerId: "another-buyer" }],
    ["seller", { sellerId: "another-seller" }],
  ] satisfies Array<[string, Partial<PurchaseRequest>]>)('rejects a recovery acknowledgement with matching status but changed %s', async (_, changed) => {
    const current = room("Bank Transfer", "payment_sent");
    const recovered = { ...current, request: { ...current.request, ...changed, status: "funds_received", updatedAt: "2026-09-22T00:00:01.000Z" } };
    let attempted = false;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") { attempted = true; return Response.json({}); }
      return Response.json(attempted ? recovered : current);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm Money Received" }));
    await answerActionDialog();
    expect((await screen.findByRole("alert")).textContent).toContain("valid server acknowledgement");
    expect(screen.queryByText("Trade status updated after server confirmation.")).toBeNull();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it.each(["offline", "hidden", "resumed-with-fresh-read"] as const)("requires new evidence consent after %s interrupts delayed file hashing", async interruption => {
    const current = room("Bank Transfer", "accepted");
    const saved = { ...current, request: { ...current.request, status: "payment_sent", buyerEvidence: savedEvidence(), updatedAt: "2026-09-22T00:00:01.000Z" } };
    let allowSubmission = false;
    let committed = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/evidence")) {
        if (allowSubmission) { committed = true; return Response.json({ request: saved.request }); }
        return Response.json({});
      }
      return Response.json(committed ? saved : current);
    });
    vi.stubGlobal("fetch", fetchMock);
    const connected = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    let finishHash!: (value: ArrayBuffer) => void;
    const pendingHash = new Promise<ArrayBuffer>(resolve => { finishHash = resolve; });
    const digest = vi.spyOn(webcrypto.subtle, "digest").mockImplementationOnce(() => pendingHash);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    fireEvent.change(await screen.findByLabelText("Choose payment receipt"), { target: { files: [new File(["receipt"], "keep-suspended.png", { type: "image/png" })] } });
    await answerActionDialog();
    await waitFor(() => expect(digest).toHaveBeenCalledTimes(1));
    if (interruption === "offline") {
      connected.mockReturnValue(false);
      fireEvent(window, new Event("offline"));
    } else {
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
    }
    if (interruption === "resumed-with-fresh-read") {
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      // A locale refresh can fetch canonical state even while evidence hashing
      // owns the mutation lock. That new read must not revive earlier consent.
      const beforeReads = fetchMock.mock.calls.length;
      fireEvent.change(screen.getByLabelText("Room language"), { target: { value: "he" } });
      await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(beforeReads));
      await waitFor(() => expect(screen.getByRole("main").getAttribute("lang")).toBe("he"));
      fireEvent.change(screen.getByLabelText("שפת החדר"), { target: { value: "en" } });
      await waitFor(() => expect(screen.getByRole("main").getAttribute("lang")).toBe("en"));
      await waitFor(() => expect(screen.getByTestId("trade-step-details").textContent).not.toContain("Checking the latest trade"));
    }
    await act(async () => finishHash(new ArrayBuffer(32)));
    await screen.findByRole("alert");
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/evidence"))).toHaveLength(0);
    expect(screen.getByText("keep-suspended.png")).toBeTruthy();
    expect(screen.queryByText("Payment receipt uploaded and seller notified.")).toBeNull();

    connected.mockReturnValue(true);
    visibility.mockReturnValue("visible");
    fireEvent(window, new Event("online"));
    fireEvent(document, new Event("visibilitychange"));
    allowSubmission = true;
    await waitFor(() => expect((screen.getByRole("button", { name: "Retry Payment Receipt" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Retry Payment Receipt" }));
    expect(screen.getByRole("dialog").textContent).toContain("I have actually paid the full ILS 320");
    await answerActionDialog();
    expect(await screen.findByText("Payment receipt uploaded and seller notified.")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/evidence"))).toHaveLength(1);
  }, 15_000);

  it("makes Hebrew controls reachable without changing routes, submitted data or an unsent chat draft", async () => {
    const current = room("Cardless ATM Withdrawal", "accepted");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const draft = await screen.findByRole("textbox", { name: "Trade message" });
    fireEvent.change(draft, { target: { value: "Keep this exact draft" } });
    fireEvent.change(screen.getByLabelText("Room language"), { target: { value: "he" } });
    expect(screen.getByRole("main").getAttribute("lang")).toBe("he");
    expect(screen.getByRole("main").getAttribute("dir")).toBe("rtl");
    expect(screen.getByRole("button", { name: "שליחה ואישור של פרטי המשיכה" })).toBeTruthy();
    expect(screen.getByLabelText("1. קוד משיכה")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "הודעה בעסקה" }) as HTMLTextAreaElement).value).toBe("Keep this exact draft");
    expect(window.location.search).toContain("roomLanguage=he");
    expect(navigation.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "שליחה ואישור של פרטי המשיכה" }));
    expect(screen.getByRole("alert").textContent).toContain("מלאו תחילה");
  });

  it("offers a first-use guide, preserves the draft and allows replay after dismissal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "accepted"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const draft = await screen.findByRole("textbox", { name: "Trade message" });
    fireEvent.change(draft, { target: { value: "Draft remains" } });
    fireEvent.click(await screen.findByRole("button", { name: "First trade here? Start the quick guide" }));
    expect(screen.getByRole("heading", { name: "1. Check the agreed total" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "2. Follow the protected payment step" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(window.localStorage.getItem("alpha.trade-room.tutorial.v1")).toBe("done");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Replay the quick guide" }));
    fireEvent.click(screen.getByRole("button", { name: "Replay the quick guide" }));
    expect(screen.getByRole("heading", { name: "1. Check the agreed total" })).toBeTruthy();
    expect((draft as HTMLTextAreaElement).value).toBe("Draft remains");
  });
  it("conceals a stale plaintext ATM message as soon as the server confirms cash receipt", async () => {
    const current = room("Cardless ATM Withdrawal", "payment_sent");
    current.messages = [{
      id: "credential", purchaseRequestId: "feedback-request", senderUserId: buyer.id, senderRole: buyer.role,
      kind: "user", credentialKind: "cardless_code", message: "Cardless withdrawal code: 482913",
      createdAt: current.request.createdAt, readByUserIds: [buyer.id],
    }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show protected withdrawal details" }));
    expect(screen.getByTestId("trade-current-withdrawal").textContent).toContain("482913");
    expect(screen.getByTestId("trade-chat-messages").textContent).not.toContain("482913");
    expect(screen.getAllByTestId("protected-withdrawal-details")).toHaveLength(1);
    await act(async () => RoomStream.instances.at(-1)!.snapshot({
      ...current, request: { ...current.request, status: "funds_received", updatedAt: "2026-09-22T00:01:00Z" },
    }));
    expect(screen.queryByTestId("trade-current-withdrawal")).toBeNull();
    expect(screen.getByRole("main").textContent).not.toContain("482913");
    expect(screen.getByTestId("trade-chat-messages").textContent).not.toContain("482913");
    expect(screen.queryByRole("button", { name: "Show protected withdrawal details" })).toBeNull();
  });
  it("opens payment confirmation from the file picker and preserves the file when consent is cancelled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "accepted"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    expect(await screen.findAllByRole("button", { name: "Upload Payment Receipt & Mark Payment Sent" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Retry Payment Receipt" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Choose payment receipt"), { target: { files: [new File(["receipt"], "receipt.png", { type: "image/png" })] } });
    expect(screen.getByRole("dialog").textContent).toContain("I have actually paid the full ILS 320");
    await answerActionDialog(false);
    expect(screen.getAllByRole("button", { name: "Retry Payment Receipt" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Change File" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload Payment Receipt & Mark Payment Sent" })).toBeNull();
  });
  it.each(["partial", "unchanged", "wrong-side", "wrong-content"])("retains the selected receipt after a %s upload acknowledgement", async kind => {
    const current = room("Bank Transfer", "accepted");
    const receipt = savedEvidence();
    const responseRequest = kind === "partial" ? { id: current.request.id } : kind === "unchanged" ? current.request
      : { ...current.request, status: "payment_sent", buyerEvidence: kind === "wrong-side" ? { ...receipt, side: "seller" } : savedEvidence("different") };
    const fetchMock = vi.fn(async (url: string) => Response.json(url.endsWith("/evidence") ? { request: responseRequest } : current));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    fireEvent.change(await screen.findByLabelText("Choose payment receipt"), { target: { files: [new File(["receipt"], "keep.png", { type: "image/png" })] } });
    await answerActionDialog();
    expect((await screen.findByRole("alert")).textContent).toContain("Could not confirm the upload");
    expect(screen.getByText("keep.png")).toBeTruthy();
    expect(screen.queryByText("Payment receipt uploaded and seller notified.")).toBeNull();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/evidence"))).toHaveLength(1);
  });
  it("recovers an uncertain upload only when a fresh room confirms the exact submitted file", async () => {
    const current = room("Bank Transfer", "accepted");
    const saved = { ...current, request: { ...current.request, status: "payment_sent", buyerEvidence: savedEvidence(), updatedAt: "2026-09-22T00:00:01.000Z" } };
    let committed = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/evidence")) {
        committed = true;
        return Response.json({ request: { id: current.request.id } });
      }
      return Response.json(committed ? saved : current);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    fireEvent.change(await screen.findByLabelText("Choose payment receipt"), { target: { files: [new File(["receipt"], "recover.png", { type: "image/png" })] } });
    await answerActionDialog();
    expect(await screen.findByText("Payment receipt uploaded and seller notified.")).toBeTruthy();
    expect(screen.queryByText("recover.png")).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/evidence"))).toHaveLength(1);
  });
  it("does not invent legacy completion timestamps or leave English fallback text in Hebrew", async () => {
    navigation.search = new URLSearchParams("roomLanguage=he");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Bank Transfer", "review_open"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    await screen.findByRole("heading", { name: "העסקה הושלמה בהצלחה" });
    expect(screen.getByRole("main").textContent).toContain("הושלם: לא נרשם");
    expect(screen.getByRole("main").textContent).toContain("אישור המוכר: לא נרשם");
    expect(screen.getByRole("main").textContent).not.toContain("Confirmed");
  });
});

it.each([buyer, seller])("opens a photo file picker and preserves $role's attachment on cancel", async actor => {
  const current = room("Bank Transfer", "accepted");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
  render(<TradeRoomPage locale="en" requestId={current.request.id} actor={actor} />);
  const input = await screen.findByLabelText<HTMLInputElement>("Choose chat image");
  expect(input.type).toBe("file");
  expect(input.hasAttribute("capture")).toBe(false);
  expect(input.accept.split(",")).toEqual(["image/png", "image/jpeg", "image/webp"]);
  const picker = vi.spyOn(input, "click").mockImplementation(() => {});
  fireEvent.click(screen.getByRole("button", { name: "Attach Image" }));
  expect(picker).toHaveBeenCalledOnce();
  const draft = screen.getByPlaceholderText<HTMLTextAreaElement>("Type a message...");
  fireEvent.change(draft, { target: { value: "Meeting details" } });
  const image = new File(["photo"], "gallery-photo.jpg", { type: "image/jpeg" });
  fireEvent.change(input, { target: { files: [image] } });
  fireEvent.click(screen.getByRole("button", { name: "Change Image" }));
  fireEvent.change(input, { target: { files: [] } });
  expect(screen.getByText(image.name)).toBeTruthy();
  expect(draft.value).toBe("Meeting details");
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.queryByText(image.name)).toBeNull();
  expect(draft.value).toBe("Meeting details");
});

describe("participant chat position during stream updates", () => {
  function message(id: string, sender: typeof buyer | typeof seller = buyer): TradeChatMessage {
    return { id, purchaseRequestId: "feedback-request", kind: "user", senderUserId: sender.id, senderRole: sender.role,
      message: `Chat ${id}`, createdAt: "2026-09-22T00:00:01.000Z", readByUserIds: [sender.id] };
  }

  function mockChatGeometry() {
    let height = 1000;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(420);
    Element.prototype.scrollTo = vi.fn(function (this: Element, options?: ScrollToOptions | number) {
      const top = typeof options === "object" ? options.top ?? 0 : options ?? 0;
      this.scrollTop = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, top));
    });
    return (nextHeight: number) => { height = nextHeight; };
  }

  async function openChat() {
    const current = room("Bank Transfer", "accepted");
    current.messages = [message("existing")];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const panel = await screen.findByTestId("trade-chat-messages");
    await waitFor(() => expect(RoomStream.instances).toHaveLength(1));
    expect(panel.scrollTop).toBe(580);
    return { current, panel, stream: RoomStream.instances[0] };
  }

  it.each([false, true])("preserves earlier reading before a scroll event arrives (counterparty message: %s)", async incoming => {
    const setHeight = mockChatGeometry();
    const { current, panel, stream } = await openChat();
    fireEvent.scroll(panel);
    // Actual scrolling is already observable even if WebKit has not dispatched
    // the event that used to update the cached follow-to-bottom flag.
    panel.scrollTop = 0;
    const updated = { ...current, messages: incoming
      ? [...current.messages, message("incoming", seller)]
      : current.messages.map(item => ({ ...item, deliveredAt: "2026-09-22T00:00:02.000Z" })) };
    if (incoming) setHeight(1400);
    act(() => stream.snapshot(updated));
    expect(panel.scrollTop).toBe(0);
    expect(screen.queryByRole("button", { name: "New messages — show" }) !== null).toBe(incoming);
    if (incoming) {
      fireEvent.click(screen.getByRole("button", { name: "New messages — show" }));
      expect(panel.scrollTop).toBe(980);
      expect(screen.queryByRole("button", { name: "New messages — show" })).toBeNull();
    }
  });

  it.each([580, 520])("follows a large incoming message from a prior near-bottom position of %s", async top => {
    const setHeight = mockChatGeometry();
    const { current, panel, stream } = await openChat();
    panel.scrollTop = top;
    fireEvent.scroll(panel);
    setHeight(1600);
    act(() => stream.snapshot({ ...current, messages: [...current.messages, message("incoming", seller)] }));
    expect(panel.scrollTop).toBe(1180);
    expect(screen.queryByRole("button", { name: "New messages — show" })).toBeNull();
  });

  it("reveals the latest messages before another update, then lets manual reading take priority", async () => {
    const setHeight = mockChatGeometry();
    const { current, panel, stream } = await openChat();
    // A requested smooth animation has not moved yet when the next update lands.
    vi.mocked(Element.prototype.scrollTo).mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
      if (typeof options === "object" && options.behavior === "smooth") return;
      const top = typeof options === "object" ? options.top ?? 0 : options ?? 0;
      this.scrollTop = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, top));
    });
    panel.scrollTop = 0;
    fireEvent.scroll(panel);
    setHeight(1400);
    const firstUpdate = { ...current, messages: [...current.messages, message("first-incoming", seller)] };
    act(() => stream.snapshot(firstUpdate));
    fireEvent.click(screen.getByRole("button", { name: "New messages — show" }));
    setHeight(1800);
    const secondUpdate = { ...firstUpdate, messages: [...firstUpdate.messages, message("second-incoming", seller)] };
    act(() => stream.snapshot(secondUpdate));
    expect(panel.scrollTop).toBe(1380);
    expect(screen.queryByRole("button", { name: "New messages — show" })).toBeNull();

    // No queued scroll event or sticky reveal flag may override manual reading.
    panel.scrollTop = 0;
    setHeight(2000);
    act(() => stream.snapshot({ ...secondUpdate, messages: [...secondUpdate.messages, message("third-incoming", seller)] }));
    expect(panel.scrollTop).toBe(0);
    expect(screen.getByRole("button", { name: "New messages — show" })).toBeTruthy();
  });

  it("keeps a single delivered message when the stream confirms a send and its POST fails", async () => {
    mockChatGeometry();
    const { current, panel, stream } = await openChat();
    const ack = deferredResponse();
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith("/messages") || init?.method !== "POST") return Response.json(current);
      posts.push(JSON.parse(String(init.body)).clientMessageId);
      return ack.promise;
    }));
    const input = screen.getByTestId<HTMLTextAreaElement>("trade-chat-composer");
    fireEvent.change(input, { target: { value: "On the way" } });
    fireEvent.click(screen.getByTestId("trade-chat-send"));
    await waitFor(() => expect(posts).toHaveLength(1));
    const confirmed = { ...message("stream-confirmed"), message: "On the way", clientMessageId: posts[0] };
    act(() => stream.snapshot({ ...current, messages: [...current.messages, confirmed] }));
    expect(panel.querySelector('[data-trade-message-id="stream-confirmed"]')).not.toBeNull();
    fireEvent.change(input, { target: { value: "Next draft" } });
    await act(async () => ack.resolve(Response.json({}, { status: 503 })));
    expect(posts).toHaveLength(1);
    expect(input.value).toBe("Next draft");
    expect(screen.queryByTestId("trade-chat-error")).toBeNull();
    expect(within(panel).getAllByText("On the way")).toHaveLength(1);
  });

  it("follows the participant's own reply while reading earlier messages", async () => {
    const setHeight = mockChatGeometry();
    const { current, panel } = await openChat();
    panel.scrollTop = 0;
    fireEvent.scroll(panel);
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        return Response.json({ message: { ...message("confirmed"), message: body.message, clientMessageId: body.clientMessageId } });
      }
      return Response.json(current);
    }));
    setHeight(1300);
    fireEvent.change(screen.getByPlaceholderText("Type a message..."), { target: { value: "My reply" } });
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));
    await waitFor(() => expect(panel.querySelector('[data-trade-message-id="confirmed"]')).not.toBeNull());
    expect(panel.scrollTop).toBe(880);
    expect(screen.queryByRole("button", { name: "New messages — show" })).toBeNull();
  });
});

it.each([
  ["upload-payment-receipt", "accepted", buyer],
  ["upload-seller-evidence", "usdt_release_pending", seller],
] as const)("keeps the current action focused when shared navigation restores a legacy %s link", async (action, status, actor) => {
  vi.useFakeTimers();
  navigation.search = new URLSearchParams(`action=${action}`);
  window.history.replaceState(null, "", `/en/trade-room/feedback-request?action=${action}#evidence`);
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(room("Bank Transfer", status)))));
  await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={actor} />); });
  // The shared hash restorer can run before the room's queued focus frame.
  act(() => { revealPageSection("evidence"); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
  expect(document.activeElement?.id).toBe("action-required");
});

it("waits for the canonical room when a hash restorer starts before the room mounts", async () => {
  vi.useFakeTimers();
  navigation.search = new URLSearchParams("action=upload-payment-receipt");
  window.history.replaceState(null, "", "/en/trade-room/feedback-request?action=upload-payment-receipt#evidence");
  revealPageSection("evidence");
  writeTradeRoomCache("feedback-request", buyer.id, room("Bank Transfer", "pending"));
  const response = deferredResponse();
  vi.stubGlobal("fetch", vi.fn(() => response.promise));
  await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(document.activeElement).toBe(document.body);
  await act(async () => response.resolve(Response.json(room("Bank Transfer", "accepted"))));
  await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
  expect(document.activeElement?.id).toBe("action-required");
});

describe("canonical chat entry focus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    navigation.search = new URLSearchParams("action=open-trade");
    window.history.replaceState(null, "", "/en/trade-room/feedback-request?action=open-trade#chat");
  });

  async function openRoom() {
    const current = room("Bank Transfer", "accepted");
    writeTradeRoomCache(current.request.id, buyer.id, current);
    const canonical = deferredResponse();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)).mockImplementationOnce(() => canonical.promise));
    const page = render(<TradeRoomPage locale="en" requestId={current.request.id} actor={buyer} />);
    expect(screen.getByTestId("trade-room-summary")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement).toBe(document.body);
    await act(async () => { canonical.resolve(Response.json(current)); });
    return page;
  }

  it.each(["document", "html"] as const)("honors the pending chat link after %s focus restoration", async root => {
    await openRoom();
    const target = root === "document" ? document : document.documentElement;
    target.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement).toBe(document.getElementById("chat"));
  });

  function replaceableChat(initialRevision: number | null) {
    const Card = cardComponents.Card;
    let revision = initialRevision;
    const ReplaceableCard = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof Card>>((props, ref) => (
      props.id === "chat" && revision === null ? null : <Card key={props.id === "chat" ? revision : 0} {...props} ref={ref} />
    ));
    ReplaceableCard.displayName = "ReplaceableCard";
    const cardExport: { readonly Card: object } = cardComponents;
    vi.spyOn(cardExport, "Card", "get").mockReturnValue(ReplaceableCard);
    return (nextRevision: number | null) => { revision = nextRevision; };
  }

  it.each(["before the frame", "after the frame", "initially absent"] as const)("focuses the current React chat card (%s)", async timing => {
    const setRevision = replaceableChat(timing === "initially absent" ? null : 0);
    const page = await openRoom();
    const oldChat = document.getElementById("chat");
    const rerender = () => page.rerender(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    if (timing === "after the frame") {
      setRevision(null);
      rerender();
    }
    if (timing !== "before the frame") {
      expect(document.getElementById("chat")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    }
    setRevision(1);
    rerender();
    expect(oldChat?.isConnected ?? false).toBe(false);
    const newChat = document.getElementById("chat")!;
    expect(newChat.isConnected).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement).toBe(newChat);
  });

  it("preserves synchronous focus redirection to a button when React later replaces chat", async () => {
    const setRevision = replaceableChat(0);
    const page = await openRoom();
    const oldChat = document.getElementById("chat")!;
    const button = within(screen.getByTestId("trade-room-summary")).getByRole("button", { name: "Chat" });
    oldChat.addEventListener("focus", () => button.focus(), { once: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement).toBe(button);
    setRevision(1);
    page.rerender(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const newChat = document.getElementById("chat")!;
    expect(oldChat.isConnected).toBe(false);
    expect(newChat.isConnected).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement).toBe(button);
  });

  it.each(["refused focus", "inactive document"] as const)("keeps a chat entry pending after %s", async reason => {
    await openRoom();
    const chat = document.getElementById("chat")!;
    const hasFocus = vi.spyOn(document, "hasFocus");
    if (reason === "refused focus") vi.spyOn(chat, "focus").mockImplementationOnce(() => {});
    else hasFocus.mockReturnValue(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement === chat && document.hasFocus()).toBe(false);
    // WebKit can retain element focus while the document itself is inactive.
    chat.blur();
    hasFocus.mockRestore();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(document.activeElement).toBe(chat);
  });

  it.each(["Tab", "pointer", "editor", "assistive focus"] as const)("yields a pending chat link to newer %s interaction", async interaction => {
    await openRoom();
    const button = within(screen.getByTestId("trade-room-summary")).getByRole("button", { name: "Chat" });
    if (interaction === "Tab") fireEvent.keyDown(document.body, { key: "Tab" });
    else if (interaction === "pointer") fireEvent.pointerDown(button);
    else if (interaction === "editor") screen.getByPlaceholderText("Type a message...").focus();
    else button.focus();
    const chosen = document.activeElement;
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement).toBe(chosen);
  });
});

it("honors repeated explicit chat navigation and yields to newer typing", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(room("Bank Transfer", "accepted")))));
  await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />); });
  await act(async () => { await vi.advanceTimersByTimeAsync(32); });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    act(() => { document.getElementById("action-required")!.focus(); revealPageSection("chat"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(32); });
    expect(document.activeElement?.id).toBe("chat");
  }
  act(() => { revealPageSection("action-required"); });
  const draft = screen.getByPlaceholderText("Type a message...");
  act(() => { draft.focus(); fireEvent.change(draft, { target: { value: "Keep my draft" } }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
  expect(document.activeElement).toBe(draft);
  expect((draft as HTMLTextAreaElement).value).toBe("Keep my draft");
});

it.each([
  ["en", "listing_price", "Bank Leumi"],
  ["en", "buyer_offer", "Bank Leumi"],
  ["ar", "listing_price", "بنك لئومي"],
  ["ar", "buyer_offer", "بنك لئومي"],
] as const)("shows the withdrawal bank in the room summary before accepting a %s %s request", async (locale, priceMode, bank) => {
  const current = room("Cardless ATM Withdrawal", "pending");
  Object.assign(current.request, { bankName: "Bank Leumi", priceMode, pricePerUsdt: "3.20", listingPriceAtRequest: "3.40" });
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={seller} />);
  const summary = await screen.findByTestId("trade-room-summary");
  const bankValue = within(summary).getByText(bank, { exact: true });
  expect(bankValue.parentElement?.textContent).toContain(locale === "ar" ? "بنك السحب" : "Withdrawal bank");
  expect(bankValue.closest("details")).toBeNull();
  const primary = await screen.findByTestId("trade-primary-action");
  expect(bankValue.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect((within(primary).getAllByRole("button")[0] as HTMLButtonElement).disabled).toBe(false);
  expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
});

it.each([
  ["en", "pending"],
  ["ar", "pending"],
  ["en", "payment_sent"],
  ["ar", "payment_sent"],
] as const)("keeps the ATM total and primary action visible with prices in one header disclosure in %s at %s", async (locale, status) => {
  const current = room("Cardless ATM Withdrawal", status);
  Object.assign(current.request, {
    bankName: "Bank Hapoalim", usdtAmount: "297.029703", fiatAmount: "900.00", pricePerUsdt: "3.00",
    feePolicyVersion: "buyer_seller_1pct_v1", commissionCalculationVersion: "usdt_6dp_v2",
  });
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={seller} />);
  const header = await screen.findByTestId("inclusive-payment-total");
  const details = expectHeaderTradeDetails();
  const summary = details.querySelector("summary")!;
  expect(summary.tagName).toBe("SUMMARY");
  expect(details.open).toBe(false);
  expect(within(details).getByTestId("trade-financial-breakdown").closest("details")).toBe(details);
  expect(screen.queryByTestId("trade-header-financial-details")).toBeNull();
  const total = header.querySelector("p")!;
  expect(total.textContent).toContain("900.00");
  expect(total.closest("details")).toBeNull();
  const notice = header.querySelector(".commission-notice")!;
  const feeNotice = locale === "ar"
    ? status === "pending" ? "عمولة للمشتري مشمولة" : "يشمل عمولة المشتري 1%"
    : status === "pending" ? "buyer fee is included" : "Buyer’s 1% fee included";
  expect(notice.textContent).toContain(feeNotice);
  expect(notice.closest("details")).toBeNull();
  const primary = await screen.findByTestId("trade-primary-action");
  expect(primary.closest("details")).toBeNull();
  expect((within(primary).getAllByRole("button")[0] as HTMLButtonElement).disabled).toBe(false);
  expect(within(details).getByTestId("trade-subtotal").textContent).toContain("891.09");
  expect(within(details).getByTestId("trade-buyer-fee").textContent).toContain("8.91");
  expect(within(details).getByTestId("trade-total-commission").textContent).toContain("5.940594");
  fireEvent.click(summary);
  expect(details.open).toBe(true);
  fireEvent.click(summary);
  expect(details.open).toBe(false);
  expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("does not show an empty price disclosure when a legacy saved total cannot be itemized", async () => {
  const current = room("Bank Transfer", "pending");
  Object.assign(current.request, { usdtAmount: "100", fiatAmount: "300.00", pricePerUsdt: "3.20" });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  const total = await screen.findByTestId("inclusive-payment-total");
  const header = screen.getByTestId("trade-room-summary");
  expect(total.textContent).toContain("ILS 300.00");
  expect(within(header).queryByTestId("trade-financial-breakdown")).toBeNull();
  expect(within(header).queryByText("Price and commission details")).toBeNull();
});

it.each(["en", "ar"] as const)("gates seller acceptance and links payment, then unlocks the saved request after a verified refresh in %s", async (locale) => {
  const current = { ...room("Bank Transfer", "pending"), sellerCommissionDueCount: 1, sellerCommissionDueAmount: 7, sellerPayableCommissionId: "commission-gate", sellerPayableCommissionAmount: 7 };
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={seller} />);
  const primary = await screen.findByTestId("trade-primary-action");
  const accept = within(primary).getAllByRole("button")[0] as HTMLButtonElement;
  expect(accept.disabled).toBe(true);
  expect(within(primary).getByText(locale === "ar" ? /سدّد جميع العمولات/ : /Pay all outstanding commission/).className).toContain("commission-notice");
  fireEvent.click(within(primary).getByRole("button", { name: locale === "ar" ? "دفع العمولة" : "Pay Commission" }));
  expect(navigation.push).toHaveBeenCalledWith("/usdt-exchange?commission=pay&commissionId=commission-gate#commission-payment");
  const cleared = { ...current, sellerCommissionDueCount: 0, sellerCommissionDueAmount: 0 };
  await act(async () => { RoomStream.instances[0]!.snapshot(cleared); });
  await waitFor(() => expect((within(primary).getAllByRole("button")[0] as HTMLButtonElement).disabled).toBe(false));
  expect(within(primary).queryByRole("button", { name: locale === "ar" ? "دفع العمولة" : "Pay Commission" })).toBeNull();
});

it("keeps a pending buyer room free of the seller's private commission controls", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(room("Bank Transfer", "pending")))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  await screen.findByText(/Current Status/);
  expect(screen.queryByRole("button", { name: "Pay Commission" })).toBeNull();
  expect(screen.queryByText(/Pay all outstanding commission/)).toBeNull();
});

it.each(["en", "ar"] as const)("accepts an ATM trade in %s with native dialogs unavailable, explicit consent, and no duplicate request", async (locale) => {
  const initial = room("Cardless ATM Withdrawal", "pending");
  const current = { ...initial, request: { ...initial.request, feePolicyVersion: "buyer_seller_1pct_v1", usdtAmount: "327.059733", fiatAmount: "1100.00", pricePerUsdt: "3.33" } };
  const response = deferredResponse();
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={seller} />);
  const accept = await screen.findByRole("button", { name: locale === "ar" ? "قبول الطلب" : "Accept Trade" });
  const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");

  fireEvent.click(accept);
  fireEvent.click(accept);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(patches()).toHaveLength(0);
  await answerActionDialog(false);
  expect(patches()).toHaveLength(0);
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(accept);
  fireEvent.click(accept);
  await answerActionDialog();
  fireEvent.click(accept);
  expect(patches()).toHaveLength(1);
  expect(JSON.parse(String(patches()[0][1]?.body))).toMatchObject({ status: "accepted" });
  expect(window.confirm).not.toHaveBeenCalled();
  await act(async () => response.resolve(Response.json({ request: { ...current.request, status: "accepted", updatedAt: "2026-09-22T00:00:02.000Z" } })));
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
  expect(screen.queryByRole("button", { name: locale === "ar" ? "قبول الطلب" : "Accept Trade" })).toBeNull();
});

it("requires both terms and safe-meeting consent before accepting face-to-face with native dialogs unavailable", async () => {
  const current = room("Face-to-Face (Meet in Person)", "pending");
  const response = deferredResponse();
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  const accept = await screen.findByRole("button", { name: "Accept Trade" });
  fireEvent.click(accept);
  await answerActionDialog();
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  expect(await answerActionDialog(false)).toContain("safe public place");
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  fireEvent.click(accept);
  await answerActionDialog();
  expect(await answerActionDialog()).toContain("safe public place");
  const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(patches).toHaveLength(1);
  expect(JSON.parse(String(patches[0][1]?.body))).toMatchObject({ status: "accepted", safetyAcknowledged: true });
  expect(window.confirm).not.toHaveBeenCalled();
  await act(async () => response.resolve(Response.json({ request: { ...current.request, status: "accepted", updatedAt: "2026-09-22T00:00:02.000Z" } })));
});

it("requires fresh consent if live terms change while the acceptance dialog is open", async () => {
  let current = room("Cardless ATM Withdrawal", "pending");
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  fireEvent.click(await screen.findByRole("button", { name: "Accept Trade" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  current = { ...current, request: { ...current.request, fiatAmount: "400.00", usdtAmount: "125", updatedAt: "2026-09-22T00:00:02.000Z" } };
  await act(async () => RoomStream.instances.at(-1)!.snapshot(current));
  await answerActionDialog();
  expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  expect(await screen.findByText("The trade changed while you were confirming. Review its current details and try again.")).toBeTruthy();
});

it.each(["completed", "review_open", "locked"] as const)("keeps a %s notification focused on its review target after a completed-state refresh", async (status) => {
  navigation.search = new URLSearchParams("action=review-trade");
  window.history.replaceState(null, "", "/?action=review-trade#status-banner");
  writeTradeRoomCache("feedback-request", buyer.id, room("Face-to-Face (Meet in Person)", "payment_sent"));
  const response = deferredResponse();
  vi.stubGlobal("fetch", vi.fn(() => response.promise));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  await act(async () => response.resolve(Response.json(room("Face-to-Face (Meet in Person)", "completed"))));
  await waitFor(() => expect(document.activeElement?.id).toBe("status-banner"));
  const refreshed = room("Face-to-Face (Meet in Person)", status);
  refreshed.request.updatedAt = "2026-09-22T00:00:01.000Z";
  await act(async () => { RoomStream.instances[0]!.snapshot(refreshed); });
  await waitFor(() => expect(readTradeRoomCache<ReturnType<typeof room>>("feedback-request", buyer.id)?.request.status).toBe(status));
  expect(await screen.findByRole("heading", { name: "Trade Completed Successfully" })).toBeTruthy();
  await waitFor(() => expect(document.activeElement?.id).toBe("status-banner"));
});

it.each(["fetch", "body"])("confirms a committed trade action after a stalled %s without sending it twice", async (phase) => {
  vi.useFakeTimers();
  let current = room("Bank Transfer", "pending");
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      current = { ...current, request: { ...current.request, status: "accepted", updatedAt: "2026-09-22T00:00:01.000Z" } };
      return phase === "fetch" ? new Promise<Response>(() => {})
        : Promise.resolve({ ok: true, status: 200, json: () => new Promise(() => {}) } as Response);
    }
    return Promise.resolve(Response.json(current));
  });
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />); });
  fireEvent.click(screen.getByRole("button", { name: "Accept Trade" }));
  await answerActionDialog();
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
  expect(screen.queryByRole("button", { name: "Processing..." })).toBeNull();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
});

it.each([
  ["cancel", "fetch"], ["cancel", "body"], ["adjust", "fetch"], ["adjust", "body"], ["poke", "fetch"], ["poke", "body"],
] as const)("releases %s after a stalled %s without repeating the action or accepting a late response", async (action, phase) => {
  vi.useFakeTimers();
  const current = room("Cardless ATM Withdrawal", action === "adjust" ? "pending" : "accepted");
  current.poke.available = true; current.poke.canPoke = true; current.poke.counterpartRole = "seller";
  Object.assign(current.request, { fiatAmount: "400.00", pricePerUsdt: "3.20" });
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => { finish = resolve; });
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "POST" || init?.method === "PATCH"
    ? phase === "fetch" ? pending : Promise.resolve({ ok: true, json: () => pending })
    : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={action === "poke" ? buyer : seller} />); });
  if (action === "adjust") {
    fireEvent.click(screen.getByRole("button", { name: "Adjust Amount" }));
    fireEvent.change(screen.getByLabelText("New withdrawal amount (ILS)"), { target: { value: "200" } });
  }
  const label = action === "cancel" ? "Cancel Trade" : action === "adjust" ? "Propose corrected amount" : "Poke Seller";
  const button = screen.getByRole("button", { name: label });
  fireEvent.click(button); fireEvent.click(button);
  if (action === "cancel") await answerActionDialog();
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect((screen.getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(false);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST" || init?.method === "PATCH")).toHaveLength(1);
  const payload = { request: { ...current.request, status: "cancelled" }, poke: current.poke };
  await act(async () => { finish(phase === "fetch" ? Response.json(payload) : payload); });
  expect(navigation.push).not.toHaveBeenCalled();
  expect(screen.queryByText("Seller notified.")).toBeNull();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(action === "adjust" ? "0" : "20");
});

it.each([["dispute", "fetch"], ["dispute", "body"], ["close", "fetch"], ["close", "body"]] as const)("keeps the %s draft and unlocks the room after a stalled %s", async (action, phase) => {
  vi.useFakeTimers();
  const current = room("Bank Transfer", action === "close" ? "pending" : "accepted");
  current.canOpenDispute = true;
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "POST" || init?.method === "PATCH"
    ? phase === "fetch" ? new Promise(() => {}) : Promise.resolve({ ok: true, json: () => new Promise(() => {}) })
    : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />); });
  fireEvent.click(screen.getByRole("button", { name: action === "close" ? "Close Trade" : "Open Dispute" }));
  const draft = screen.getByLabelText(action === "close" ? "Trade close reason" : "Dispute reason") as HTMLInputElement;
  fireEvent.change(draft, { target: { value: "Please check the recorded trade status." } });
  const label = action === "close" ? "Confirm Manual Close" : "Submit Dispute";
  fireEvent.click(screen.getByRole("button", { name: label }));
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect((screen.getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(false);
  expect(draft.value).toBe("Please check the recorded trade status.");
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST" || init?.method === "PATCH")).toHaveLength(1);
  expect(screen.queryByText(action === "close" ? "Trade closed manually." : "Dispute opened and admins were notified.")).toBeNull();
});

it("does not leave a trade when cancellation returns an unconfirmed success body", async () => {
  const current = room("Bank Transfer", "accepted");
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => Promise.resolve(Response.json(init?.method === "PATCH" ? {} : current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel Trade" }));
  await answerActionDialog();
  await screen.findByText("Cancellation could not be confirmed. Check the trade status before trying again.");
  expect(navigation.push).not.toHaveBeenCalled();
});

it.each(["fetch", "body"])("retains the payment receipt after a stalled upload %s and ignores late confirmation", async (phase) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const current = room("Bank Transfer", "accepted");
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => { finish = resolve; });
  const fetchMock = vi.fn((url: string) => url.endsWith("/evidence")
    ? phase === "fetch" ? pending : Promise.resolve({ ok: true, json: () => pending })
    : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  fireEvent.change(await screen.findByLabelText("Choose payment receipt"), { target: { files: [new File(["proof"], "recover-receipt.png", { type: "image/png" })] } });
  await answerActionDialog();
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/evidence"))).toBe(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect((screen.getByRole("button", { name: "Retry Payment Receipt" }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByText("recover-receipt.png")).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/evidence"))).toHaveLength(1);
  const payload = { request: { ...current.request, status: "payment_sent" } };
  await act(async () => { finish(phase === "fetch" ? Response.json(payload) : payload); });
  expect(screen.queryByText("Payment receipt uploaded and seller notified.")).toBeNull();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
});

it.each(["missing", "wrong-message"])("keeps the draft and same message ID when a successful response has a %s acknowledgement", async (kind) => {
  const current = room("Bank Transfer", "accepted");
  const bodies: Array<{ message: string; clientMessageId: string }> = [];
  let confirm = false;
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/messages") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)); bodies.push(body);
      if (!confirm) return Promise.resolve(Response.json(kind === "missing" ? {} : { message: { id: "unrelated-message" } }));
      return Promise.resolve(Response.json({ message: {
        id: "confirmed-message", clientMessageId: body.clientMessageId, purchaseRequestId: current.request.id,
        kind: "user", senderUserId: buyer.id, senderRole: buyer.role, message: body.message,
        createdAt: "2026-09-22T00:00:02.000Z", readByUserIds: [buyer.id],
      } }));
    }
    return Promise.resolve(Response.json(current));
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  const draft = await screen.findByPlaceholderText("Type a message...") as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "Please confirm when you are ready." } });
  fireEvent.click(screen.getByRole("button", { name: "Send Message" }));
  await waitFor(() => expect(draft.value).toBe("Please confirm when you are ready."));
  expect(bodies).toHaveLength(2);
  expect(new Set(bodies.map(body => body.clientMessageId)).size).toBe(1);
  confirm = true;
  fireEvent.click(screen.getByRole("button", { name: "Send Message" }));
  await waitFor(() => expect(bodies).toHaveLength(3));
  expect(new Set(bodies.map(body => body.clientMessageId)).size).toBe(1);
  await waitFor(() => expect(draft.value).toBe(""));
  expect(document.querySelector('[data-trade-message-id="confirmed-message"]')).toBeTruthy();
});

it.each([
  ["Face-to-Face (Meet in Person)", "funds_received"],
  ["Bank Transfer", "usdt_sent"],
] as const)("completes %s through the visible seller action and opens feedback", async (method, status) => {
  let current = room(method, status);
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      current = { ...current, request: { ...current.request, status: "review_open", updatedAt: "2026-09-22T00:00:02.000Z" } };
      return Promise.resolve(Response.json({ request: current.request }));
    }
    return Promise.resolve(Response.json(current));
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  fireEvent.click(await screen.findByRole("button", { name: "Mark Trade as Completed" }));
  await answerActionDialog();
  expect(window.confirm).not.toHaveBeenCalled();
  expect(await screen.findByRole("heading", { name: "Trade Completed Successfully" })).toBeTruthy();
  const calls = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0]?.[1]?.body))).toEqual({ action: "complete_trade", usdtSentConfirmed: true, actualSoldAmount: expect.any(String) });
  expect(screen.queryByRole("button", { name: "Mark Trade as Completed" })).toBeNull();
  if (method === "Bank Transfer") {
    expect(screen.getByRole("main").textContent).toContain("Seller confirmed payment and USDT delivery. Trade completed.");
    expect(screen.getByRole("main").textContent).not.toMatch(/buyer confirmed receipt|Buyer confirmation:/i);
  }
});

describe.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("%s action feedback", (method) => {
  it("keeps the confirmed stage while saving, rejects double taps, then shows the next action beside success", async () => {
    let current = room(method, "payment_sent");
    const response = deferredResponse();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const label = method === "Bank Transfer" ? "Confirm Money Received" : method === "Cardless ATM Withdrawal" ? "I Collected the ATM Cash" : "I Received the Cash";
    const button = await screen.findByRole("button", { name: label });
    expect(screen.getAllByRole("button", { name: label })).toHaveLength(1);
    fireEvent.click(button);
    fireEvent.click(button);
    await answerActionDialog();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    expect((screen.getByRole("button", { name: "Processing..." }) as HTMLButtonElement).disabled).toBe(true);
    current = { ...current, request: { ...current.request, status: "funds_received", updatedAt: "2026-09-22T00:00:01.000Z" } };
    await act(async () => response.resolve(Response.json({ request: current.request })));
    const action = await screen.findByRole("button", { name: method === "Bank Transfer" ? "Start the sending step" : method === "Face-to-Face (Meet in Person)" ? "Mark Trade as Completed" : "Confirm USDT Sent" });
    const card = document.getElementById("action-required")!;
    expect(card.contains(action)).toBe(true);
    expectHeaderTradeDetails();
    expect(card.compareDocumentPosition(screen.getByTestId("trade-progress-details")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Adjustment stays disabled after payment has been confirmed.
    expect((screen.getByRole("button", { name: "Adjust Amount" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("trade-amount-locked")).toBeTruthy();
    expect(card.querySelector("button:not(:disabled)")).toBe(action);
    const feedback = within(card).getByTestId("trade-action-feedback");
    expect(action.compareDocumentPosition(feedback) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("60");
    expect(navigation.push).not.toHaveBeenCalled();
    // A later counterparty confirmation must replace the earlier success label.
    current = { ...current, request: { ...current.request, status: "review_open", updatedAt: "2026-09-22T00:00:05.000Z" } };
    await act(async () => RoomStream.instances.at(-1)!.snapshot(current));
    expect(await screen.findByRole("heading", { name: "Trade Completed Successfully" })).toBeTruthy();
    expect(screen.queryByTestId("trade-action-feedback")).toBeNull();
  });

  it("keeps the original stage and offers retry after a failed action", async () => {
    const current = room(method, "pending");
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => Promise.resolve(init?.method === "PATCH"
      ? Response.json({ error: "Temporarily unavailable" }, { status: 503 }) : Response.json(current))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Accept Trade" }));
    await answerActionDialog();
    if (method === "Face-to-Face (Meet in Person)") {
      expect(await answerActionDialog()).toContain("safe public place");
    }
    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("Temporarily unavailable");
    expect(document.getElementById("action-required")!.contains(error)).toBe(true);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    expect((screen.getByRole("button", { name: "Accept Trade" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("%s live recovery", (method) => {
  it("pauses background requests offline and reconnects once with the saved trade and draft intact", async () => {
    vi.useFakeTimers();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const current = room(method, "accepted");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />); });
    fireEvent.change(screen.getByPlaceholderText("Type a message..."), { target: { value: "My unsent draft" } });
    const oldStream = RoomStream.instances[0];
    await act(async () => oldStream.snapshot(current));
    // A failure may already have scheduled a reconnect when connectivity drops.
    await act(async () => oldStream.dispatchEvent(new Event("error")));
    online.mockReturnValue(false);
    await act(async () => window.dispatchEvent(new Event("offline")));
    const reads = fetchMock.mock.calls.length;
    const streams = RoomStream.instances.length;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(reads);
    expect(RoomStream.instances).toHaveLength(streams);
    expect((screen.getByPlaceholderText("Type a message...") as HTMLTextAreaElement).value).toBe("My unsent draft");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
    online.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("focus"));
    });
    expect(fetchMock).toHaveBeenCalledTimes(reads + 1);
    expect(RoomStream.instances).toHaveLength(streams + 1);
    expect(navigation.push).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText("Type a message...") as HTMLTextAreaElement).value).toBe("My unsent draft");
  });

  it("renews a planned stream connection without repeating a trade action", async () => {
    vi.useFakeTimers();
    const current = room(method, "accepted");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />); });
    const old = RoomStream.instances[0];
    await act(async () => old.snapshot(current));
    await act(async () => {
      old.dispatchEvent(new MessageEvent("reconnect", { data: "{}" }));
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(old.close).toHaveBeenCalled();
    expect(RoomStream.instances).toHaveLength(2);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
    expect(navigation.push).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => RoomStream.instances[1].snapshot(current));
    expect(screen.getByText("Connected")).toBeTruthy();
  });

  it("replaces a suspended stream and refreshes on return without a reload or a repeated mutation", async () => {
    let current = room(method, "accepted");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    await screen.findByRole("progressbar");
    const oldStream = RoomStream.instances[0];
    await act(async () => oldStream.snapshot(current));
    expect(screen.getByText("Connected")).toBeTruthy();
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(oldStream.close).toHaveBeenCalled();
    expect(screen.queryByText("Connected")).toBeNull();
    const previous = current;
    current = { ...current, request: { ...current.request, status: "payment_sent", updatedAt: "2026-09-22T00:00:01.000Z" } };
    const calls = fetchMock.mock.calls.length;
    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    const label = method === "Bank Transfer" ? "Confirm Money Received" : method === "Cardless ATM Withdrawal" ? "I Collected the ATM Cash" : "I Received the Cash";
    expect(await screen.findByRole("button", { name: label })).toBeTruthy();
    expect(fetchMock.mock.calls.length - calls).toBe(1);
    expect(RoomStream.instances).toHaveLength(2);
    await act(async () => oldStream.snapshot(previous));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    // Opening a socket is not itself evidence that its snapshot is current.
    await act(async () => RoomStream.instances[1].dispatchEvent(new Event("open")));
    expect(screen.queryByText("Connected")).toBeNull();
    await act(async () => RoomStream.instances[1].snapshot(current));
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("recovers a silent connected stream, without polling a hidden page", async () => {
    vi.useFakeTimers();
    let current = room(method, "accepted");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    await act(async () => { render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />); });
    await act(async () => RoomStream.instances[0].snapshot(current));
    current = { ...current, request: { ...current.request, status: "payment_sent", updatedAt: "2026-09-22T00:00:02.000Z" } };
    await act(async () => vi.advanceTimersByTimeAsync(10_001));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    const calls = fetchMock.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(fetchMock.mock.calls).toHaveLength(calls);
  });
});

describe("bank evidence feedback", () => {
  it("submits a confirmed file once and advances on acknowledgement without a second action", async () => {
    const current = room("Bank Transfer", "accepted");
    const response = deferredResponse();
    let reads = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith("/evidence")) return response.promise;
      return ++reads === 1 ? Promise.resolve(Response.json(current)) : new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const input = await screen.findByLabelText("Choose payment receipt");
    expect(document.getElementById("action-required")!.contains(input)).toBe(true);
    fireEvent.change(input, { target: { files: [new File(["receipt"], "receipt.png", { type: "image/png" })] } });
    await answerActionDialog();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/evidence"))).toBe(true));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
    expect(screen.queryByRole("link", { name: "receipt.png" })).toBeNull();
    await act(async () => response.resolve(Response.json({ request: { ...current.request, status: "payment_sent", updatedAt: "2026-09-22T00:00:01.000Z", buyerEvidence: savedEvidence() } })));
    expect(await screen.findByText("Payment receipt uploaded and seller notified.")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/evidence"))).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Submit Payment" })).toBeNull();
    expect(screen.queryByText("Uploading...")).toBeNull();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
  });

  it("keeps an unconfirmed receipt for retry and never submits a separate status action", async () => {
    const current = room("Bank Transfer", "accepted");
    const confirmed = { ...current, request: {
      ...current.request, status: "payment_sent", updatedAt: "2026-09-22T00:00:01.000Z",
      buyerEvidence: savedEvidence("proof"),
    } };
    let uploads = 0;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method !== "POST" || !url.endsWith("/evidence")) return Promise.resolve(Response.json(uploads >= 2 ? confirmed : current));
      uploads++;
      return Promise.resolve(Response.json({ request: uploads === 1 ? current.request : confirmed.request }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const initial = render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const action = await screen.findByRole("button", { name: "Upload Payment Receipt & Mark Payment Sent" });
    fireEvent.click(action);
    const input = screen.getByLabelText("Choose payment receipt");
    fireEvent.change(input, { target: { files: [] } });
    expect(uploads).toBe(0);
    const selection = { target: { files: [new File(["proof"], "retry.png", { type: "image/png" })] } };
    fireEvent.change(input, selection);
    expect(uploads).toBe(0);
    await answerActionDialog();
    expect((await screen.findByRole("alert")).textContent).toContain("Could not confirm the upload");
    expect(uploads).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry Payment Receipt" }));
    await answerActionDialog();
    expect(await screen.findByText("Payment receipt uploaded and seller notified.")).toBeTruthy();
    initial.unmount();
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    await waitFor(() => expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40"));
    expect(screen.queryByRole("button", { name: /Upload Payment Receipt|Submit Payment/ })).toBeNull();
    expect(uploads).toBe(2);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });

  it("keeps the selected receipt available after an upload failure", async () => {
    const current = room("Bank Transfer", "accepted");
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(url.endsWith("/evidence") ? Response.json({ error: "Upload failed" }, { status: 503 }) : Response.json(current))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    fireEvent.change(await screen.findByLabelText("Choose payment receipt"), { target: { files: [new File(["receipt"], "retry.png", { type: "image/png" })] } });
    await answerActionDialog();
    expect((await screen.findByRole("alert")).textContent).toContain("Upload failed");
    expect(screen.getByText("retry.png")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Retry Payment Receipt" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
  });
});

it("places required buyer feedback before completion details", async () => {
  const current = room("Face-to-Face (Meet in Person)", "review_open");
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  const submit = await screen.findByRole("button", { name: "Submit Rating" });
  const details = screen.getByText("The Face-to-Face trade has been recorded as complete.");
  expect(submit.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

describe.each(["en", "ar"] as const)("completed-trade history navigation (%s)", (locale) => {
  it.each([
    [buyer, "/trades"],
    [seller, "/trades"],
    [{ ...seller, role: "owner" as const }, "/trades"],
    [{ id: "oversight-owner", fullName: "Owner", role: "owner" as const }, "/admin/alpha-exchange?section=purchase-requests&requestId=feedback-request&details=1"],
  ] as const)("opens the history for %j without mutating the trade", async (actor, destination) => {
    const current = room("Face-to-Face (Meet in Person)", "completed");
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={actor} />);
    fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "عرض سجل الصفقات" : "View Trade History" }));
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith(destination);
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });
});

describe.each(["en", "ar"] as const)("owner-recorded offline completion (%s)", (locale) => {
  it.each([
    ["Bank Transfer", buyer],
    ["Cardless ATM Withdrawal", buyer],
    ["Face-to-Face (Meet in Person)", seller],
  ])("shows truthful completion and quote details for %s", async (paymentMethod, actor) => {
    const current = room(paymentMethod, "completed");
    const recordedAt = "2026-09-23T00:00:00.000Z";
    Object.assign(current.request, {
      pricePerUsdt: "3.20", fiatAmount: "323.20", feePolicyVersion: "buyer_seller_1pct_v1",
      historicalCompletionSummary: {
        source: "owner_attestation", recordedAt, fiatAmountBasis: "saved_quote_reconstruction",
      } satisfies PurchaseRequest["historicalCompletionSummary"],
    });
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={actor} />);
    const completion = await screen.findByTestId("historical-completion");
    expect(completion.textContent).toContain(locale === "ar" ? "وقت تسجيل مالك المنصة" : "Recorded by owner:");
    expect(completion.textContent).toContain(locale === "ar" ? "لم يُسجّل وقت الإتمام الفعلي" : "The actual offline completion time was not recorded.");
    const quote = screen.getByTestId("inclusive-payment-total");
    expect(quote.textContent).toContain(locale === "ar" ? "المبلغ المحسوب وفق السعر المحفوظ" : "Amount calculated from the saved quote");
    expect(quote.textContent).toContain(locale === "ar" ? "لا يلزم دفع جديد" : "No new payment is needed");
    expect(quote.textContent).not.toContain(locale === "ar" ? "ادفع هذا الإجمالي مرة واحدة" : "Pay this total once");
    expect(screen.getByRole("main").textContent).not.toContain(locale === "ar" ? "أكد البائع استلام الدفع وإرسال USDT" : "Seller confirmed payment and USDT delivery");
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });
});

it.each(["en", "ar"] as const)("puts pending terms decisions first in %s", async (locale) => {
  const base = room("Cardless ATM Withdrawal", "accepted");
  const current = { ...base, request: { ...base.request, termsProposal: { id: "terms-1", kind: "amount_correction", status: "pending", usdtAmount: "100", fiatAmount: "310", pricePerUsdt: "3.10", createdAt: base.request.updatedAt } } };
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
  const accept = await screen.findByRole("button", { name: locale === "ar" ? "موافقة على الشروط" : "Accept these terms" });
  expect((accept as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByTestId("trade-amount-action").querySelector("button")).toBe(accept);
  expect(accept.compareDocumentPosition(document.getElementById("status-banner")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByTestId("trade-primary-action")).toBeNull();
  expect(screen.queryByText("No required action at this moment.")).toBeNull();
});

it.each(["newer", "older"] as const)("reconciles a %s queued payment snapshot after an accepted amount approval", async order => {
  const initial = room("Bank Transfer", "accepted");
  const proposal = { id: "amount-pending", kind: "amount_correction" as const, status: "pending" as const, usdtAmount: "125", fiatAmount: "400.00", pricePerUsdt: "3.20", createdAt: initial.request.updatedAt };
  const current = { ...initial, request: { ...initial.request, termsProposal: proposal } };
  const approved = { ...current.request, usdtAmount: "125", fiatAmount: "400.00", pricePerUsdt: "3.20", termsProposal: { ...proposal, status: "accepted" as const }, updatedAt: "2026-09-22T00:00:03.000Z" };
  const queued = { ...current, request: { ...approved, status: "payment_sent" as const, updatedAt: order === "newer" ? "2026-09-22T00:00:04.000Z" : "2026-09-22T00:00:02.000Z" } };
  const response = deferredResponse();
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  fireEvent.click(await screen.findByRole("button", { name: "Accept these terms" }));
  await act(async () => RoomStream.instances.at(-1)!.snapshot(queued));
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
  await act(async () => response.resolve(Response.json({ request: approved })));
  await waitFor(() => expect(readTradeRoomCache<ReturnType<typeof room>>("feedback-request", buyer.id)?.request.status).toBe(order === "newer" ? "payment_sent" : "accepted"));
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(order === "newer" ? "40" : "20");
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
});

it("keeps copy and reminder feedback beside the chat controls", async () => {
  const current = room("Face-to-Face (Meet in Person)", "accepted");
  current.poke.available = true;
  current.poke.canPoke = true;
  current.poke.counterpartRole = "seller";
  vi.stubGlobal("navigator", Object.create(navigator, { onLine: { value: true }, clipboard: { value: { writeText: vi.fn().mockResolvedValue(undefined) } } }));
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(Response.json(url.endsWith("/poke") ? { poke: current.poke } : current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  fireEvent.click(await screen.findByRole("button", { name: "Poke Seller" }));
  const chat = document.getElementById("chat")!;
  expect(chat.contains(await screen.findByText("Seller notified."))).toBe(true);
  fireEvent.change(screen.getByPlaceholderText("Type a message..."), { target: { value: "Meeting at the agreed location" } });
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(chat.contains(await screen.findByText("Message copied."))).toBe(true);
  expect(screen.queryByTestId("trade-action-feedback")).toBeNull();
});

describe("buyer cancellation in the header details", () => {
  it.each(["en", "ar"] as const)("keeps pending cardless cancellation in the header details and submits once in %s", async (locale) => {
    const current = room("Cardless ATM Withdrawal", "pending");
    const response = deferredResponse();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
    const cancel = await screen.findByRole("button", { name: locale === "ar" ? "إلغاء الصفقة" : "Cancel Trade" });
    const card = screen.getByTestId("trade-cancel-action");
    const details = expectHeaderTradeDetails();
    expect(details.contains(card)).toBe(true);
    expect(document.getElementById("action-required")!.contains(card)).toBe(false);
    expect(details.open).toBe(false);
    fireEvent.click(details.querySelector("summary")!);
    expect(details.open).toBe(true);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    fireEvent.click(cancel);
    fireEvent.click(cancel);
    await answerActionDialog();
    const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0][1]?.body))).toEqual({ status: "cancelled" });
    expect(window.confirm).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
    await act(async () => response.resolve(Response.json({ request: { ...current.request, status: "cancelled" } })));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/usdt-exchange"));
  });

  it("allows leaving an accepted cardless request before code submission", async () => {
    const current = room("Cardless ATM Withdrawal", "accepted");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    const cancel = await screen.findByRole("button", { name: "Cancel Trade" });
    const code = screen.getByLabelText("1. Withdrawal code");
    expect(cancel.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(cancel);
    expect(await answerActionDialog(false)).toContain("Cancel only if neither participant");
    expect(window.confirm).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it.each(["payment_sent", "funds_received", "usdt_sent", "review_open", "cancelled"] as const)("explains locked cancellation while keeping terminal trades closed at %s", async (status) => {
    const current = room("Cardless ATM Withdrawal", status);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    await screen.findByTestId("trade-details");
    if (status === "review_open" || status === "cancelled") {
      expect(screen.queryByRole("button", { name: "Cancel Trade" })).toBeNull();
    } else {
      const cancel = screen.getByRole("button", { name: "Cancel Trade" }) as HTMLButtonElement;
      expect(cancel.disabled).toBe(true);
      expect(screen.getByTestId("trade-cancel-action").textContent).toContain("Cancellation is locked");
      fireEvent.click(cancel);
      expect(window.confirm).not.toHaveBeenCalled();
    }
  });
});

describe.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("%s management controls", (method) => {
  it.each(["en", "ar"] as const)("shows buyer cancellation without an unusable adjustment control in %s", async (locale) => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(room(method, "pending")))));
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
    const cancel = await screen.findByRole("button", { name: locale === "ar" ? "إلغاء الصفقة" : "Cancel Trade" });
    expect((cancel as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: locale === "ar" ? "تعديل المبلغ" : "Adjust Amount" })).toBeNull();
  });

  it("cancels a seller's pending request through the existing decline action", async () => {
    const current = room(method, "pending");
    const fetch = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(init?.method === "PATCH" ? Response.json({ request: { ...current.request, status: "declined" } }) : Response.json(current)));
    vi.stubGlobal("fetch", fetch);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const cancel = await screen.findByRole("button", { name: "Cancel Trade" });
    const details = expectHeaderTradeDetails();
    expect(details.contains(cancel)).toBe(true);
    fireEvent.click(details.querySelector("summary")!);
    fireEvent.click(cancel);
    await answerActionDialog();
    await waitFor(() => expect(fetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1));
    const patch = fetch.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(String(patch[1]?.body))).toMatchObject({ status: "declined" });
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("allows accepted amount editing until a confirmed payment update arrives", async () => {
    const current = room(method, "accepted");
    const fetch = vi.fn(() => Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetch);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    await screen.findByTestId("trade-details");
    const adjust = screen.getByRole("button", { name: "Adjust Amount" }) as HTMLButtonElement;
    expect(adjust.disabled).toBe(false);
    fireEvent.click(adjust);
    const label = method === "Cardless ATM Withdrawal" ? "New withdrawal amount (ILS)" : "Correct USDT amount";
    fireEvent.change(screen.getByLabelText(label), { target: { value: "300" } });
    await act(async () => RoomStream.instances.at(-1)!.snapshot({ ...current, request: { ...current.request, status: "payment_sent", updatedAt: "2026-09-22T00:00:02.000Z" } }));
    expect((screen.getByRole("button", {name:"Adjust Amount"}) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(screen.getByTestId("trade-amount-locked")).toBeTruthy();
  });

  it("keeps the pending seller amount editor available below the primary acceptance action", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(room(method, "pending")))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    const adjust = await screen.findByRole("button", { name: "Adjust Amount" });
    expect((adjust as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId("trade-primary-action").compareDocumentPosition(adjust) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(adjust);
    const amount = screen.getByLabelText(method === "Cardless ATM Withdrawal" ? "New withdrawal amount (ILS)" : "Correct USDT amount");
    expectHeaderTradeDetails();
    expect(document.getElementById("action-required")!.contains(amount)).toBe(true);
    expect(screen.getByRole("button", { name: "Accept Trade" })).toBeTruthy();
  });

  it.each(["en", "ar"] as const)("lets the accepted seller cancel once before payment in %s", async (locale) => {
    const current = room(method, "accepted");
    const response = deferredResponse();
    const fetch = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
    vi.stubGlobal("fetch", fetch);
    render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={seller} />);
    const cancel = await screen.findByRole("button", { name: locale === "ar" ? "إلغاء الصفقة" : "Cancel Trade" });
    expect((cancel as HTMLButtonElement).disabled).toBe(false);
    const details = expectHeaderTradeDetails();
    expect(details.contains(cancel)).toBe(true);
    fireEvent.click(details.querySelector("summary")!);
    fireEvent.click(cancel);
    fireEvent.click(cancel);
    await answerActionDialog();
    const patches = fetch.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0][1]?.body))).toEqual({ status: "cancelled" });
    expect(navigation.push).not.toHaveBeenCalled();
    await act(async () => response.resolve(Response.json({ request: { ...current.request, status: "cancelled" } })));
    expect(navigation.push).toHaveBeenCalledWith("/usdt-exchange");
  });

  it("keeps the seller in the room if cancellation loses a race with payment", async () => {
    const current = room(method, "accepted");
    const fetch = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(init?.method === "PATCH"
      ? Response.json({ error: "Payment has already started. Refresh the trade." }, { status: 409 }) : Response.json(current)));
    vi.stubGlobal("fetch", fetch);
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel Trade" }));
    await answerActionDialog();
    expect(await screen.findByText("Payment has already started. Refresh the trade.")).toBeTruthy();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it.each(["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const)("locks seller cancellation and amount adjustment at %s", async (status) => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(room(method, status)))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
    await screen.findByTestId("trade-details");
    const cancel = screen.getByRole("button", { name: "Cancel Trade" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    expect(window.confirm).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Adjust Amount" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("trade-amount-locked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Adjust USDT to withdrawal amount" })).toBeNull();
  });
});

it("requires the seller's confirmation before cancelling", async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(Response.json(room("Bank Transfer", "accepted"))));
  vi.stubGlobal("fetch", fetch);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel Trade" }));
  await answerActionDialog(false);
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  expect(navigation.push).not.toHaveBeenCalled();
});

it.each([
  { request: { sensitivePaymentKind: "cardless_code", sensitivePaymentSharedAt: "2026-09-22T12:00:00Z" } },
  { request: { buyerEvidence: { id: "buyer-proof" } } },
  { hasOpenDispute: true },
])("locks seller cancellation when the accepted status has hidden progress or a dispute: %j", async (overrides) => {
  const base = room("Cardless ATM Withdrawal", "accepted");
  const current = { ...base, ...overrides, request: { ...base.request, ...overrides.request } };
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  await screen.findByTestId("trade-details");
  const cancel = screen.getByRole("button", { name: "Cancel Trade" }) as HTMLButtonElement;
  expect(cancel.disabled).toBe(true);
  fireEvent.click(cancel);
  expect(window.confirm).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "Adjust Amount" }) as HTMLButtonElement).disabled).toBe(true);
});

it("proposes a new cardless cash amount once and shows the pending total while preserving current terms", async () => {
  const base = room("Cardless ATM Withdrawal", "pending");
  const current = { ...base, request: { ...base.request, usdtAmount: "125", fiatAmount: "400.00", pricePerUsdt: "3.20" } };
  const response = deferredResponse();
  const fetch = vi.fn((_url: string, init?: RequestInit) => init?.method === "PATCH" ? response.promise : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetch);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  fireEvent.click(await screen.findByRole("button", { name: "Adjust Amount" }));
  fireEvent.change(screen.getByLabelText("New withdrawal amount (ILS)"), { target: { value: "200" } });
  expect(screen.getByTestId("trade-adjustment-preview").textContent).toContain("62.50 USDT");
  expect(within(screen.getByTestId("trade-adjustment-preview")).getByTestId("trade-financial-breakdown").closest("details")).toBeNull();
  const adjust = screen.getByRole("button", { name: "Propose corrected amount" });
  fireEvent.click(adjust); fireEvent.click(adjust);
  const patches = fetch.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(patches).toHaveLength(1);
  expect(JSON.parse(String(patches[0][1]?.body))).toMatchObject({ action: "propose_ils_amount", value: "200" });
  await act(async () => response.resolve(Response.json({ request: { ...current.request, termsProposal: { id: "new-cash", kind: "amount_correction", status: "pending", usdtAmount: "62.5", fiatAmount: "200.00", pricePerUsdt: "3.20", createdAt: current.request.updatedAt } } })));
  const paymentTotal = screen.getByTestId("inclusive-payment-total").textContent;
  expect(paymentTotal).toContain("Proposed total — awaiting buyer approval");
  expect(paymentTotal).toContain("ILS 200.00");
  expect(paymentTotal).toContain("Wait for buyer approval before payment, sharing a withdrawal code, or sending USDT.");
  const terms = screen.getByRole("region", { name: "Trade terms" }).textContent;
  expect(terms).toContain("Current → Proposed");
  expect(terms).toContain("125.00 → 62.50 USDT");
  expect(terms).toContain("ILS 400.00 → ILS 200.00");
  const headerDetails = expectHeaderTradeDetails();
  expect(headerDetails.open).toBe(false);
  expect(within(headerDetails).getByTestId("trade-financial-breakdown").closest("details")).toBe(headerDetails);
  expect(within(screen.getByRole("region", { name: "Trade terms" })).getByTestId("trade-financial-breakdown").closest("details")).toBeNull();
  expect(await screen.findByRole("button", { name: "Withdraw proposal" })).toBeTruthy();
});

it.each([
  ["Face-to-Face (Meet in Person)", "accepted", "I Received the Cash"],
  ["Cardless ATM Withdrawal", "payment_sent", "I Collected the ATM Cash"],
  ["Bank Transfer", "payment_sent", "Confirm Money Received"],
] as const)("requires full inclusive payment confirmation for %s", async (method, status, button) => {
  const base = room(method, status);
  const current = { ...base, request: { ...base.request, fiatAmount: "3232.00", usdtAmount: "1000", pricePerUsdt: "3.20", feePolicyVersion: "buyer_seller_1pct_v1" } };
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(init?.method === "PATCH" ? Response.json({ request: { ...current.request, status: "funds_received" } }) : Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  const confirm = await screen.findByRole("button", { name: button });
  expect(screen.getByTestId("inclusive-payment-total").textContent).toContain("ILS 3,232.00");
  expect(screen.getByTestId("inclusive-payment-total").textContent).toContain("Buyer’s 1% fee included.");
  fireEvent.click(confirm);
  expect(await answerActionDialog(false)).toContain("I confirm I received the full ILS 3,232.00, including the buyer’s 1% fee");
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  fireEvent.click(confirm);
  await answerActionDialog();
  await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1));
  expect(JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")?.[1]?.body))).toMatchObject({ status: "funds_received" });
});


it.each([
  ["en", "pending"], ["ar", "pending"], ["en", "payment_sent"], ["ar", "payment_sent"],
] as const)("keeps explicitly revealed bank details open after loading for %s %s", async (locale, status) => {
  const current = room("Bank Transfer", status);
  Object.assign(current.request, { sellerBankAccountId: "bank-1" });
  const bankDetails = {
    requestId: current.request.id, tradeId: current.request.tradeId, bankAccountId: "bank-1",
    accountHolderName: "", bankName: "Bank Leumi", branchNumber: "123", accountNumber: "00012345", accountLast4: "2345",
  };
  const response = deferredResponse();
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) => url.endsWith("/bank-details") ? response.promise : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
  const disclosure = await screen.findByTestId("trade-bank-details-disclosure") as HTMLDetailsElement;
  expect(disclosure.open).toBe(false);
  expect(screen.queryByText(bankDetails.accountNumber)).toBeNull();
  fireEvent.click(disclosure.querySelector("summary")!);
  expect(disclosure.open).toBe(true);
  const reveal = within(disclosure).getByRole("button", { name: locale === "ar" ? "إظهار تفاصيل البنك" : "Reveal Bank Details" });
  fireEvent.click(reveal);
  await answerActionDialog(false);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  expect(screen.queryByText(bankDetails.accountNumber)).toBeNull();
  fireEvent.click(reveal);
  await answerActionDialog();
  expect(disclosure.open).toBe(true);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  Object.assign(current.request, { sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: "2026-09-22T00:00:01.000Z" });
  await act(async () => response.resolve(Response.json({ bankDetails })));
  const number = await screen.findByText(bankDetails.accountNumber, { exact: true });
  // Checking the native open state catches successful data rendered inside a
  // collapsed disclosure, even in DOM test environments without layout.
  expect(disclosure.open).toBe(true);
  expect(number.closest("details:not([open])")).toBeNull();
  expect(disclosure.textContent).not.toContain(locale === "ar" ? "اسم صاحب الحساب" : "Account holder");
  expect(screen.queryByTestId("trade-evidence-picker")).toBeNull();
  expect((within(screen.getByTestId("trade-cancel-action")).getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  // A successful explicit disclosure stays user-collapsible without another POST.
  fireEvent.click(disclosure.querySelector("summary")!);
  expect(disclosure.open).toBe(false);
  fireEvent.click(disclosure.querySelector("summary")!);
  expect(disclosure.open).toBe(true);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  // Changing the trade's payment account clears previously disclosed data.
  Object.assign(current.request, { sellerBankAccountId: "bank-2", updatedAt: "2026-09-22T00:00:02.000Z" });
  await act(async () => RoomStream.instances[0].snapshot(current));
  expect(screen.queryByText(bankDetails.accountNumber)).toBeNull();
  expect(disclosure.open).toBe(false);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it.each(["Saved Seller", ""])("guides bank disclosure without inventing a redacted account holder (%s)", async accountHolderName => {
  const current = room("Bank Transfer", "accepted");
  Object.assign(current.request, { sellerBankAccountId: "bank-1" });
  const details = {
    requestId: current.request.id, tradeId: current.request.tradeId, bankAccountId: "bank-1",
    accountHolderName, bankName: "Bank Leumi", branchNumber: "123", accountNumber: "00012345", accountLast4: "2345",
  };
  const disclosure = deferredResponse();
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) => url.endsWith("/bank-details") ? disclosure.promise : Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  const reveal = await screen.findByRole("button", { name: "Show payment details" });
  expect(screen.getAllByRole("button", { name: "Show payment details" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Reveal Bank Details" })).toBeNull();
  expect(screen.queryByTestId("trade-evidence-picker")).toBeNull();
  expect(screen.getByRole("heading", { name: "Check the payment details first" })).toBeTruthy();
  const cancel = screen.getByTestId("trade-cancel-action");
  expect(expectHeaderTradeDetails().contains(cancel)).toBe(true);
  expect(document.getElementById("action-required")!.contains(reveal)).toBe(true);
  expect(screen.queryByRole("button", { name: "Adjust Amount" })).toBeNull();
  fireEvent.click(reveal);
  expect(screen.getByRole("dialog").textContent).toContain("locks your cancellation option");
  await answerActionDialog(false);
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  fireEvent.click(reveal);
  await answerActionDialog();
  expect(screen.queryByTestId("trade-evidence-picker")).toBeNull();
  expect((screen.getByRole("button", { name: "Processing..." }) as HTMLButtonElement).disabled).toBe(true);
  Object.assign(current.request, { sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: "2026-09-22T00:00:01.000Z" });
  await act(async () => disclosure.resolve(Response.json({ bankDetails: details })));
  expect(await screen.findByRole("button", { name: "Upload Payment Receipt & Mark Payment Sent" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Pay once, then upload your receipt" })).toBeTruthy();
  const record = document.getElementById("trade-bank-payment-details")!;
  if (accountHolderName) expect(record.textContent).toContain(accountHolderName);
  else {
    expect(record.textContent).not.toContain("Account holder");
    expect(record.textContent).not.toContain("Not available");
  }
  expect(screen.getByTestId("trade-evidence-picker")).toBeTruthy();
  expect((within(cancel).getByRole("button", { name: "Cancel Trade" }) as HTMLButtonElement).disabled).toBe(true);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it("keeps failed bank disclosure at the same primary step without exposing upload controls", async () => {
  const current = room("Bank Transfer", "accepted");
  Object.assign(current.request, { sellerBankAccountId: "bank-1" });
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(url.endsWith("/bank-details")
    ? Response.json({ error: "Bank details unavailable" }, { status: 503 }) : Response.json(current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  fireEvent.click(await screen.findByRole("button", { name: "Show payment details" }));
  await answerActionDialog();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Bank details unavailable"));
  expect(screen.getAllByRole("button", { name: "Show payment details" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.queryByTestId("trade-evidence-picker")).toBeNull();
});

it("keeps primary bank disclosure disabled while the canonical state is unknown or disputed", async () => {
  const current = room("Bank Transfer", "accepted");
  Object.assign(current.request, { sellerBankAccountId: "bank-1" });
  writeTradeRoomCache("feedback-request", buyer.id, current);
  const pending = deferredResponse();
  const fetchMock = vi.fn(() => pending.promise);
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  const reveal = await screen.findByRole("button", { name: "Show payment details" }) as HTMLButtonElement;
  expect(reveal.disabled).toBe(true);
  fireEvent.click(reveal);
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => pending.resolve(Response.json({ ...current, hasOpenDispute: true })));
  expect(reveal.disabled).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(screen.queryByTestId("trade-evidence-picker")).toBeNull();
});

it("preserves an existing payment recovery action without forcing another bank disclosure", async () => {
  const current = room("Bank Transfer", "accepted");
  Object.assign(current.request, { sellerBankAccountId: "bank-1", buyerEvidence: savedEvidence() });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
  await screen.findByTestId("trade-primary-action");
  expect(screen.queryByRole("button", { name: "Show payment details" })).toBeNull();
  expect(screen.getByRole("button", { name: "Reveal Bank Details" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Check the recorded payment" })).toBeTruthy();
});


it.each(["en", "ar"] as const)("explains the buyer bank-disclosure lock without hiding cancellation in %s", async locale => {
  const current = room("Bank Transfer", "accepted");
  Object.assign(current.request, { sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: current.request.updatedAt });
  const fetchMock = vi.fn(() => Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
  const cancel = await screen.findByRole("button", { name: locale === "ar" ? "إلغاء الصفقة" : "Cancel Trade" }) as HTMLButtonElement;
  expect(cancel.disabled).toBe(true);
  expect(screen.getByTestId("trade-cancel-action").textContent).toContain(locale === "ar" ? "يمكن للبائع فقط" : "Only the seller");
  expect(cancel.getAttribute("aria-describedby")).toBe("trade-cancel-help");
  fireEvent.click(cancel);
  expect(window.confirm).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each(["en", "ar"] as const)("removes pending manual-close controls when the buyer's bank-disclosure lock arrives in %s", async locale => {
  const current = room("Bank Transfer", "pending");
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(current)));
  vi.stubGlobal("fetch", fetchMock);
  render(<TradeRoomPage locale={locale} requestId="feedback-request" actor={buyer} />);
  fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "إغلاق الصفقة" : "Close Trade" }));
  const reason = await screen.findByLabelText(locale === "ar" ? "سبب إغلاق الصفقة" : "Trade close reason");
  fireEvent.change(reason, { target: { value: "Please close this request" } });
  const disclosed = { ...current, request: { ...current.request,
    sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: "2026-09-22T00:00:01.000Z",
    updatedAt: "2026-09-22T00:00:01.000Z",
  } };
  await act(async () => RoomStream.instances.at(-1)!.snapshot(disclosed));
  expect(screen.queryByLabelText(locale === "ar" ? "سبب إغلاق الصفقة" : "Trade close reason")).toBeNull();
  expect(screen.queryByRole("button", { name: locale === "ar" ? "تأكيد الإغلاق اليدوي" : "Confirm Manual Close" })).toBeNull();
  expect(screen.getByTestId("trade-cancel-action").textContent).toContain(locale === "ar" ? "يمكن للبائع فقط" : "Only the seller");
  expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
});

it("preserves the seller's pending close control after buyer bank disclosure", async () => {
  const current = room("Bank Transfer", "pending");
  Object.assign(current.request, { sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: current.request.updatedAt });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={seller} />);
  const close = await screen.findByRole("button", { name: "Close Trade" }) as HTMLButtonElement;
  expect(close.disabled).toBe(false);
  fireEvent.click(close);
  expect(screen.getByLabelText("Trade close reason")).toBeTruthy();
});

it.each([buyer, seller])("hides pending manual close from $role after recorded payment progress", async actor => {
  const current = room("Cardless ATM Withdrawal", "pending");
  Object.assign(current.request, { fundsReceivedAt: current.request.updatedAt });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(current))));
  render(<TradeRoomPage locale="en" requestId="feedback-request" actor={actor} />);
  await screen.findByTestId("trade-room-summary");
  expect(screen.queryByRole("button", { name: "Close Trade" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm Manual Close" })).toBeNull();
});


describe("Face-to-Face location integration", () => {
  it.each(["Bank Transfer", "Cardless ATM Withdrawal"])("never shows location controls for %s", async method => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room(method, "accepted"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    await screen.findByTestId("trade-chat-messages"); expect(screen.queryByTestId("trade-location-composer")).toBeNull();
  });
  it.each([buyer, seller])("shows location to the accepted face-to-face participant $id", async actor => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(room("Face-to-Face", "accepted"))));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={actor} />);
    expect(await screen.findByTestId("trade-location-composer")).toBeTruthy();
  });
  it("posts a location through the real UI while preserving unsent text and applying the server acknowledgement", async () => {
    const current = room("Face-to-Face", "accepted");
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/messages") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)); requests.push(body);
        return Response.json({ message: { id: "confirmed-location", purchaseRequestId: current.request.id, clientMessageId: body.clientMessageId,
          kind: "user", senderUserId: buyer.id, senderRole: buyer.role, message: "Meeting location shared.", location: body.location,
          createdAt: new Date().toISOString(), readByUserIds: [buyer.id] }, created: true });
      }
      return Response.json(current);
    }));
    render(<TradeRoomPage locale="en" requestId="feedback-request" actor={buyer} />);
    await screen.findByTestId("trade-location-composer");
    const draft = screen.getByPlaceholderText("Type a message...") as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: "Meet by the entrance." } });
    fireEvent.click(screen.getByRole("button", { name: "Share meeting location" }));
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "32.123456" } });
    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "35.654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview meeting point" }));
    expect(requests).toHaveLength(0); fireEvent.click(screen.getByRole("button", { name: "Confirm and send location" }));
    await waitFor(() => expect(document.querySelector('[data-trade-message-id="confirmed-location"]')).not.toBeNull());
    expect(requests).toHaveLength(1); expect(requests[0].message).toBe("");
    expect(requests[0].location).toEqual({ version: 1, latitude: 32.123456, longitude: 35.654321, source: "meeting_point" });
    expect(draft.value).toBe("Meet by the entrance.");
    expect(current.request.usdtAmount).toBe("100"); expect(current.request.status).toBe("accepted");
  });
});


describe("meeting location release: supported Trade Room URL aliases", () => {
  it.each(["feedback-request", "purchase-feedback-request", "feedback-trade", "purchase-feedback-trade"])("sends normal text and location through %s using the canonical request", async routeId => {
    const current = room("Face-to-Face", "accepted");
    const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/messages") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)); posts.push({ url, body });
        return Response.json({ message: { id: `alias-message-${posts.length}`, purchaseRequestId: current.request.id,
          clientMessageId: body.clientMessageId, kind: "user", senderUserId: buyer.id, senderRole: buyer.role,
          message: body.location ? "Meeting location shared." : body.message, location: body.location,
          createdAt: new Date().toISOString(), readByUserIds: [buyer.id] }, created: true });
      }
      return Response.json(current);
    }));
    render(<TradeRoomPage locale="en" requestId={routeId} actor={buyer} />);
    await screen.findByTestId("trade-location-composer");
    fireEvent.change(screen.getByPlaceholderText("Type a message..."), { target: { value: "Meet by the entrance." } });
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-trade-message-id="alias-message-1"]')).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Share meeting location" }));
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "32.123456" } });
    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "35.654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview meeting point" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and send location" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    await waitFor(() => expect(document.querySelector('[data-trade-message-id="alias-message-2"]')).not.toBeNull());
    expect(posts.map(item => item.url)).toEqual(Array(2).fill("/api/alpha-exchange/purchase-requests/feedback-request/messages"));
    expect(posts[0].body.message).toBe("Meet by the entrance.");
    expect(posts[1].body.location).toEqual({ version: 1, latitude: 32.123456, longitude: 35.654321, source: "meeting_point" });
    expect(current.request.status).toBe("accepted"); expect(current.request.usdtAmount).toBe("100");
  });
  it("refuses to display or message a response belonging to an unrelated trade", async () => {
    const current = room("Face-to-Face", "accepted");
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && url.endsWith("/messages")) posts.push(url);
      return Response.json(current);
    }));
    render(<TradeRoomPage locale="en" requestId="unrelated-trade" actor={buyer} />);
    await screen.findByRole("heading", { name: "Unable to open Trade Room" });
    expect(screen.queryByTestId("trade-chat-messages")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send Message" })).toBeNull();
    expect(posts).toHaveLength(0);
  });
});

describe("Face-to-Face wallet sharing", () => {
  it.each([buyer, seller])("shows the other participant’s shared address in Arabic to $role", async actor => {
    const current = room("Face-to-Face", "accepted");
    const sender = actor.id === buyer.id ? seller : buyer;
    const address = "0x" + "e1".repeat(20);
    current.messages.push({ id: "received-wallet", kind: "user", message: "ERC20: " + address,
      senderUserId: sender.id, senderRole: sender.role, purchaseRequestId: current.request.id, createdAt: current.request.createdAt, readByUserIds: [sender.id] });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="ar" requestId={current.request.id} actor={actor} />);
    const addressText = await screen.findByText(address);
    expect(addressText.getAttribute("dir")).toBe("ltr");
    expect(screen.getByRole("button", { name: "نسخ العنوان" })).toBeTruthy();
    expect(screen.getByText(/شبكة الصفقة المسجّلة هي TRC20/)).toBeTruthy();
  });

  it.each([buyer, seller])("lets $role correct a wallet draft, share a replacement and copy just the address", async actor => {
    const current = room("Face-to-Face", "accepted");
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/messages") && init?.method === "POST") {
        const { message, clientMessageId } = JSON.parse(String(init.body));
        posted.push(message);
        return Response.json({ created: true, message: { id: "wallet-" + posted.length, kind: "user", message, clientMessageId,
          senderUserId: actor.id, senderRole: actor.role, purchaseRequestId: current.request.id, createdAt: new Date().toISOString(), readByUserIds: [actor.id] } });
      }
      return Response.json(current);
    }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.create(navigator, { onLine: { value: true }, clipboard: { value: { writeText } } }));
    render(<TradeRoomPage locale="en" requestId={current.request.id} actor={actor} />);
    const draft = await screen.findByTestId<HTMLTextAreaElement>("trade-chat-composer");
    expect(screen.queryByLabelText("Wallet network")).toBeNull();
    const addresses = ["0x" + "12".repeat(20), "0x" + "a3".repeat(20)];
    for (const [index, address] of addresses.entries()) {
      fireEvent.click(screen.getByRole("button", { name: "Wallet" }));
      expect(document.activeElement).toBe(draft);
      expect(screen.getByTestId<HTMLButtonElement>("trade-chat-send").disabled).toBe(true);
      fireEvent.change(draft, { target: { value: draft.value + address } });
      if (index === 0) fireEvent.change(screen.getByLabelText("Wallet network"), { target: { value: "BEP20" } });
      expect(screen.queryByLabelText("Wallet network")).toBeNull();
      expect(screen.getByText(/This trade settles on TRC20/)).toBeTruthy();
      expect(draft.value).toBe("BEP20: " + address);
      fireEvent.click(screen.getByRole("button", { name: "Send Message" }));
      await waitFor(() => expect(document.querySelector(`[data-trade-message-id="wallet-${index + 1}"]`)).not.toBeNull());
    }
    expect(posted).toEqual(addresses.map(address => "BEP20: " + address));
    const replacement = document.querySelector<HTMLElement>('[data-trade-message-id="wallet-2"]')!;
    expect(replacement.textContent).toContain("This trade uses TRC20");
    fireEvent.click(within(replacement).getByRole("button", { name: "Copy address" }));
    expect(await within(replacement).findByText("Copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(addresses[1]);
  });
});

describe("compact chat tools", () => {
  it.each([
    ["Bank Transfer", false, false, true],
    ["Bank Transfer", true, false, true],
    ["Cardless ATM Withdrawal", false, false, false],
    ["Face-to-Face", false, true, false],
  ] as const)("shows one wallet action in %s (Wise %s) and keeps method permissions", async (method, wise, meeting, attachments) => {
    const current = room(method, "accepted");
    if (wise) Object.assign(current.request, { bankTransferProvider: "wise", currency: "USD" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId={current.request.id} actor={buyer} />);
    const tools = within(await screen.findByTestId("trade-chat-tools"));
    const draft = screen.getByTestId<HTMLTextAreaElement>("trade-chat-composer");
    const send = screen.getByTestId<HTMLButtonElement>("trade-chat-send");
    expect(tools.getAllByRole("button", { name: "Wallet" })).toHaveLength(1);
    expect(tools.queryByRole("combobox")).toBeNull();
    expect(tools.queryByText("Network only")).toBeNull();
    expect(Boolean(tools.queryByTestId("trade-location-composer"))).toBe(meeting);
    expect(Boolean(tools.queryByLabelText("Choose chat image"))).toBe(attachments);
    fireEvent.click(tools.getByText("Wallet"));
    expect(draft.value).toBe("TRC20: ");
    expect(send.disabled).toBe(true);
    expect(Boolean(tools.queryByLabelText("Wallet network"))).toBe(meeting);
    if (meeting) fireEvent.change(tools.getByLabelText("Wallet network"), { target: { value: "SOL" } });
    fireEvent.click(tools.getByText("Network only"));
    expect(draft.value).toBe(meeting ? "SOL" : "TRC20");
    expect(send.disabled).toBe(false);
    fireEvent.change(draft, { target: { value: "Keep my draft" } });
    expect(tools.queryByText("Wallet")).toBeNull();
    expect(tools.getByText("Copy")).toBeTruthy();
    expect(screen.queryByText(/This trade settles on/)).toBeNull();
  });

  it.each(["en", "ar", "he"] as const)("can cancel an empty wallet without posting in %s", async language => {
    navigation.search.set("roomLanguage", language);
    const current = { ...room("Face-to-Face", "accepted"), canViewPrivateIdentity: true };
    const fetchMock = vi.fn<(url: string) => Promise<Response>>().mockImplementation(async () => Response.json(current));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId={current.request.id} actor={buyer} />);
    fireEvent.click(await screen.findByTestId("trade-chat-wallet"));
    const input = screen.getByTestId<HTMLTextAreaElement>("trade-chat-composer");
    fireEvent.submit(input.form!);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/messages"))).toBe(false);
    fireEvent.click(within(screen.getByTestId("trade-chat-tools")).getByRole("button", { name: /^(Cancel|إلغاء|ביטול)$/ }));
    expect(input.value).toBe("");
    expect(screen.getByTestId("trade-chat-wallet")).toBeTruthy();
    expect(screen.queryByTestId("trade-chat-error")).toBeNull();
  });

  it.each(["Bank Transfer", "Cardless ATM Withdrawal"])("only renders a copyable wallet for the agreed network on %s", async method => {
    const current = room(method, "accepted");
    const address = "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";
    const texts = ["TRC20: " + address, "BEP20: 0x" + "12".repeat(20)];
    texts.forEach((text, i) => current.messages.push({ id: "shared-" + i, kind: "user", message: text, senderUserId: seller.id,
      senderRole: seller.role, purchaseRequestId: current.request.id, createdAt: current.request.createdAt, readByUserIds: [seller.id] }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(current)));
    render(<TradeRoomPage locale="en" requestId={current.request.id} actor={buyer} />);
    const messages = within(await screen.findByTestId("trade-chat-messages"));
    expect(messages.getByText(address).getAttribute("dir")).toBe("ltr");
    expect(messages.getAllByRole("button", { name: "Copy address" })).toHaveLength(1);
  });
});
