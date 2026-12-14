import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { createHash } from "node:crypto";
import type { BuyerWorkspaceSectionProps } from "@/components/sections/usdt-exchange/buyer-workspace-section";
import type { SellerWorkspaceSectionProps } from "@/components/sections/usdt-exchange/seller-workspace-section";
import type { PurchaseRequest, SellerReviewRecord } from "@/types/alpha-exchange";
import { USD_ILS_REFERENCE_SYMBOL } from "@alpha-traders/contracts";

// Render the actual deployed parent component. Only the child workspace renderer
// is replaced to capture its real mutation callbacks and observable draft state.
// Actual child source and existing card tests separately establish reachability.
const harness = vi.hoisted(() => ({ buyer: null as BuyerWorkspaceSectionProps | null, seller: null as SellerWorkspaceSectionProps | null, push: vi.fn() }));
vi.mock("@/components/sections/usdt-exchange/buyer-workspace-section", () => ({
  BuyerWorkspaceSection: (props: BuyerWorkspaceSectionProps) => { harness.buyer = props; return <div data-testid="captured-buyer-workspace" />; },
}));
vi.mock("@/components/sections/usdt-exchange/seller-workspace-section", () => ({
  SellerWorkspaceSection: (props: SellerWorkspaceSectionProps) => { harness.seller = props; return <div data-testid="captured-seller-workspace">{props.sellerWorkspaceMessage}</div>; },
}));
vi.mock("next/image", () => ({ default: () => <span /> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
  useRouter: () => ({ push: harness.push, replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}));

const buyer = {
  id: "synthetic-workflow-buyer", fullName: "Synthetic Buyer", email: "workflow@example.test",
  role: "buyer" as const, roles: ["buyer" as const], sellerStatus: "buyer" as const,
  whatsappNumber: "", preferredNetworks: [], preferredPaymentMethods: ["Bank Transfer"],
  profilePhotoUrl: "", languages: ["English"], bio: "", country: "Israel", city: "",
  onlineStatus: "online" as const, availabilityStatus: "available" as const,
  createdAt: "2026-09-04T00:00:00.000Z",
};
const request: PurchaseRequest = {
  id: "synthetic-workflow-request", buyerId: buyer.id, sellerId: "synthetic-workflow-seller",
  listingId: "synthetic-workflow-listing", displayNumber: 900001, buyerName: "AT-900001",
  usdtAmount: "100", pricePerUsdt: "3.10", fiatAmount: "310", currency: "ILS", network: "TRC20",
  paymentMethod: "Bank Transfer", status: "accepted", timeline: [],
  createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const seller = { ...buyer, id: request.sellerId, role: "approved_seller" as const,
  roles: ["approved_seller" as const, "buyer" as const], sellerStatus: "approved_seller" as const, sellerApprovalVerified: true };
let canonicalRequests: PurchaseRequest[];
let reads: number;
let writes: Array<{ url: string; method: string; body: Record<string, unknown>; actorId: string | null; signal?: AbortSignal | null }>;
let appRender: ReturnType<typeof render>;
const buyerProps = () => { if (!harness.buyer) throw new Error("Buyer workspace not ready"); return harness.buyer; };
const sellerProps = () => { if (!harness.seller) throw new Error("Seller workspace not ready"); return harness.seller; };
let writeResponse: () => Promise<Response>;

beforeEach(() => {
  harness.buyer = null; harness.seller = null; harness.push.mockReset(); canonicalRequests = [request]; reads = 0; writes = []; writeResponse = async () => json({});
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn((query: string) => ({ matches: false, media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })) });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("crypto", { subtle: { digest: async (_algorithm: string, value: Uint8Array) => {
    const bytes = createHash("sha256").update(value).digest();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  } } });
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  vi.stubGlobal("FileReader", class {
    result: string | null = null; onload: (() => void) | null = null; onerror: (() => void) | null = null;
    abort() {}
    readAsDataURL() { this.result = "data:image/png;base64,c3ludGhldGlj"; this.onload?.(); }
  });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/purchase-requests/") && ["POST", "PATCH"].includes(init?.method ?? "")) {
      writes.push({ url, method: init!.method!, body: JSON.parse(String(init!.body)), actorId: new Headers(init?.headers).get("x-alpha-expected-user-id"), signal: init?.signal });
      return writeResponse();
    }
    if (url.includes("/api/market/center")) return json({ snapshot: { status: "live", updatedAt: new Date().toISOString(), stale: false, unavailablePairs: [], pairs: {
      btcUsdt: { key: "btcUsdt", label: "BTC / USDT", price: 81000, source: "synthetic", changePercent: null },
      ethUsdt: { key: "ethUsdt", label: "ETH / USDT", price: 2700, source: "synthetic", changePercent: null },
      usdtIls: { key: "usdtIls", label: "USD / ILS", price: 3.054, source: USD_ILS_REFERENCE_SYMBOL, changePercent: null,
        quoteStatus: "live", quotedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString() },
    } } });
    if (url.includes("/my-listings")) return json({ listings: [], summary: { canCreateListing: false, pendingCommissionCount: 0 }, commissionStatus: null });
    if (url.includes("/purchase-requests")) { reads++; return json({ requests: canonicalRequests }); }
    if (url.includes("/notifications")) return json({ notifications: [], activity: [], unreadCount: 0 });
    if (url.includes("/api/alpha-exchange/listings")) return json({ listings: [] });
    if (url.includes("/seller-settings")) return json({ bankAccounts: [] });
    if (url.includes("/wise-accounts")) return json({ enabled: false, accounts: [] });
    if (url.includes("/seller-application")) return json({ application: null });
    if (url.includes("/discord-sharing")) return json({ linked: false, available: false, listings: [] });
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function openWorkspace(side: "buyer" | "seller" = "buyer", locale: "en" | "ar" = "en") {
  appRender = render(<UsdtExchangePage locale={locale} initialSessionUser={side === "buyer" ? buyer : seller} workspaceMode={side} />);
  await waitFor(() => expect(side === "buyer" ? harness.buyer?.buyerRequests.some(item => item.id === request.id)
    : harness.seller?.sellerRequests.some(item => item.id === request.id)).toBe(true), { timeout: 5000 });
  return side === "buyer" ? buyerProps() : sellerProps();
}
const file = () => new File(["synthetic"], "synthetic-evidence.png", { type: "image/png" });

describe("workspace trade mutation outcomes on the actual parent page", () => {
  it("does not return upload success for an unconfirmed 200 JSON receipt", async () => {
    await openWorkspace(); const props = buyerProps();
    let result: boolean | undefined;
    await act(async () => { result = await props.uploadTradeEvidenceFile(request.id, "buyer", file()); });
    expect(writes).toHaveLength(1);
    expect(result).toBe(false);
  });

  it("sends only one evidence write for same-tick duplicate submission", async () => {
    await openWorkspace(); const props = buyerProps(); writeResponse = () => new Promise(() => {});
    await act(async () => {
      void props.uploadTradeEvidenceFile(request.id, "buyer", file());
      void props.uploadTradeEvidenceFile(request.id, "buyer", file());
      await Promise.resolve();
    });
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("settles a stalled evidence response body within the Trade Room 30 second budget", async () => {
    await openWorkspace(); const props = buyerProps();
    writeResponse = async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }) as Response;
    vi.useFakeTimers(); let settled = false;
    await act(async () => { void props.uploadTradeEvidenceFile(request.id, "buyer", file()).finally(() => { settled = true; }); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    expect(writes).toHaveLength(1);
    expect(settled).toBe(true);
  });

  it("preserves the review draft when 200 JSON does not confirm the stored review", async () => {
    canonicalRequests = [{ ...request, status: "review_open" }];
    await openWorkspace();
    await act(async () => { buyerProps().setTradeReviewDrafts({ [request.id]: "Synthetic review to retain" }); });
    await act(async () => { await buyerProps().handleSubmitBuyerReview({ ...request, status: "review_open" }); });
    expect(writes).toHaveLength(1);
    expect(buyerProps().tradeReviewDrafts[request.id]).toBe("Synthetic review to retain");
  });

  it("handles a rejected review transport without leaking a rejected click-handler promise", async () => {
    canonicalRequests = [{ ...request, status: "review_open" }];
    await openWorkspace();
    await act(async () => { buyerProps().setTradeReviewDrafts({ [request.id]: "Synthetic review to retain" }); });
    writeResponse = async () => { throw new Error("Synthetic network unavailable"); };
    await act(async () => { await expect(buyerProps().handleSubmitBuyerReview({ ...request, status: "review_open" })).resolves.toBeUndefined(); });
  });
});

const savedAt = "2026-12-01T01:00:00.000Z";
const reviewComment = "Synthetic review to retain";
function reviewRecord(current: PurchaseRequest): SellerReviewRecord {
  return { id: `review-${current.id}`, tradeId: current.tradeId ?? current.id,
    buyerId: current.buyerId, sellerId: current.sellerId, rating: 5, comment: reviewComment,
    createdAt: savedAt, updatedAt: savedAt, hidden: false, verifiedTrade: true,
    tradeAmount: current.usdtAmount, network: current.network };
}
function evidenceReceipt(current: PurchaseRequest, side: "buyer" | "seller" = "buyer"): PurchaseRequest {
  const actorId = side === "buyer" ? current.buyerId : current.sellerId;
  const id = `evidence-${createHash("sha256").update(`${current.id}\0${actorId}\0${side}\0image/png\0synthetic`).digest("hex").slice(0, 32)}`;
  return { ...current, status: side === "buyer" ? "payment_sent" : "usdt_sent", updatedAt: savedAt,
    [side === "buyer" ? "buyerEvidence" : "sellerEvidence"]: {
      id, purchaseRequestId: current.id, side, uploadedByUserId: actorId,
      fileName: "synthetic-evidence.png", mimeType: "image/png", sizeBytes: 9, uploadedAt: savedAt, status: "uploaded",
    } };
}
async function prepareBuyerReview() {
  canonicalRequests = [{ ...request, status: "review_open" }];
  await openWorkspace();
  await act(async () => { buyerProps().setTradeReviewDrafts({ [request.id]: reviewComment }); });
  return canonicalRequests[0];
}
async function prepareSellerResponse() {
  canonicalRequests = [{ ...request, status: "review_open", buyerReview: {
    reviewerUserId: buyer.id, rating: 5, comment: reviewComment, createdAt: savedAt,
  } }];
  await openWorkspace("seller");
  await act(async () => { sellerProps().setSellerResponseDrafts({ [request.id]: "Synthetic response" }); });
  return canonicalRequests[0];
}

describe("workspace evidence identity and recovery", () => {
  it("accepts the exact stored proof, sends the captured actor and clears only that file", async () => {
    await openWorkspace(); const selected = file();
    await act(async () => { buyerProps().setBuyerEvidenceFiles({ [request.id]: selected }); });
    writeResponse = async () => { canonicalRequests = [evidenceReceipt(request)]; return json({ request: canonicalRequests[0] }); };
    await act(async () => { expect(await buyerProps().uploadTradeEvidenceFile(request.id, "buyer", selected)).toBe(true); });
    expect(writes).toHaveLength(1);
    expect(writes[0].actorId).toBe(buyer.id);
    expect(buyerProps().buyerEvidenceFiles[request.id]).toBeNull();
    expect(buyerProps().buyerRequests[0].buyerEvidence?.id).toBe(evidenceReceipt(request).buyerEvidence?.id);
  });

  it.each(["request", "buyer", "terms", "evidence-id", "side", "uploader", "size", "timestamp"] as const)("retains the file for a mismatched %s receipt", async field => {
    await openWorkspace(); const selected = file();
    await act(async () => { buyerProps().setBuyerEvidenceFiles({ [request.id]: selected }); });
    const received = evidenceReceipt(request);
    if (field === "request") received.id = "another-request";
    if (field === "buyer") received.buyerId = "another-buyer";
    if (field === "terms") received.fiatAmount = "999";
    if (field === "evidence-id") received.buyerEvidence!.id = "evidence-unrelated";
    if (field === "side") received.buyerEvidence!.side = "seller";
    if (field === "uploader") received.buyerEvidence!.uploadedByUserId = "another-uploader";
    if (field === "size") received.buyerEvidence!.sizeBytes = 10;
    if (field === "timestamp") received.buyerEvidence!.uploadedAt = "not-a-date";
    writeResponse = async () => json({ request: received });
    await act(async () => { expect(await buyerProps().uploadTradeEvidenceFile(request.id, "buyer", selected)).toBe(false); });
    expect(writes).toHaveLength(1);
    expect(buyerProps().buyerEvidenceFiles[request.id]).toBe(selected);
    expect(screen.queryByText("Buyer evidence uploaded.")).toBeNull();
  });

  it("reconciles an ambiguous upload with a fresh exact proof read without another POST", async () => {
    await openWorkspace(); const selected = file();
    await act(async () => { buyerProps().setBuyerEvidenceFiles({ [request.id]: selected }); });
    const beforeReads = reads;
    writeResponse = async () => { canonicalRequests = [evidenceReceipt(request)]; throw new Error("Synthetic lost response after save"); };
    await act(async () => { expect(await buyerProps().uploadTradeEvidenceFile(request.id, "buyer", selected)).toBe(true); });
    expect(reads).toBeGreaterThan(beforeReads);
    expect(writes).toHaveLength(1);
    expect(buyerProps().buyerEvidenceFiles[request.id]).toBeNull();
  });

  it("does not clear a newly selected file when an earlier upload confirms", async () => {
    await openWorkspace(); const selected = file(); const replacement = new File(["replacement"], "new.png", { type: "image/png" });
    await act(async () => { buyerProps().setBuyerEvidenceFiles({ [request.id]: selected }); });
    let resolve!: (value: Response) => void;
    writeResponse = () => new Promise<Response>(accept => { resolve = accept; });
    let pending!: Promise<boolean>;
    await act(async () => { pending = buyerProps().uploadTradeEvidenceFile(request.id, "buyer", selected); });
    await waitFor(() => expect(writes).toHaveLength(1));
    await act(async () => { buyerProps().setBuyerEvidenceFiles({ [request.id]: replacement }); });
    await act(async () => { resolve(json({ request: evidenceReceipt(request) })); await pending; });
    expect(buyerProps().buyerEvidenceFiles[request.id]).toBe(replacement);
  });

  it("shares the synchronous lock with a different buyer status control", async () => {
    await openWorkspace(); writeResponse = () => new Promise<Response>(() => {});
    await act(async () => {
      void buyerProps().uploadTradeEvidenceFile(request.id, "buyer", file());
      await buyerProps().handleBuyerTradeStatus(request, "payment_sent");
    });
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].url).toMatch(/\/evidence$/);
  });

  it("aborts an old account operation and ignores its late success after account switching", async () => {
    await openWorkspace(); const props = buyerProps();
    let resolve!: (value: Response) => void;
    writeResponse = () => new Promise<Response>(accept => { resolve = accept; });
    let pending!: Promise<boolean>;
    await act(async () => { pending = props.uploadTradeEvidenceFile(request.id, "buyer", file()); });
    await waitFor(() => expect(writes).toHaveLength(1));
    const nextBuyer = { ...buyer, id: "synthetic-next-buyer" };
    canonicalRequests = [{ ...request, buyerId: nextBuyer.id }];
    await act(async () => { appRender.rerender(<UsdtExchangePage locale="en" initialSessionUser={nextBuyer} workspaceMode="buyer" />); });
    await act(async () => { expect(await pending).toBe(false); });
    expect(writes[0].signal?.aborted).toBe(true);
    await act(async () => { buyerProps().setTradeReviewDrafts({ [request.id]: "New account draft" }); });
    await act(async () => { resolve(json({ request: evidenceReceipt(request) })); await Promise.resolve(); });
    expect(buyerProps().tradeReviewDrafts[request.id]).toBe("New account draft");
    expect(screen.queryByText("Buyer evidence uploaded.")).toBeNull();
    expect(writes).toHaveLength(1);
  });
});

describe("workspace reviews and seller replies", () => {
  it("accepts an exact buyer-review receipt and clears the submitted draft", async () => {
    const current = await prepareBuyerReview();
    writeResponse = async () => json({ review: reviewRecord(current) });
    await act(async () => { await buyerProps().handleSubmitBuyerReview(current); });
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe("");
    expect(writes[0].actorId).toBe(buyer.id);
    expect(screen.queryByText("Review submitted.")).not.toBeNull();
  });

  it.each(["trade", "buyer", "seller", "rating", "comment", "timestamp"] as const)("does not clear a draft for a foreign or malformed review %s", async field => {
    const current = await prepareBuyerReview(); const received = reviewRecord(current);
    if (field === "trade") received.tradeId = "other-trade";
    if (field === "buyer") received.buyerId = "other-buyer";
    if (field === "seller") received.sellerId = "other-seller";
    if (field === "rating") received.rating = 1;
    if (field === "comment") received.comment = "Another review";
    if (field === "timestamp") received.updatedAt = "not-a-date";
    writeResponse = async () => json({ review: received });
    await act(async () => { await buyerProps().handleSubmitBuyerReview(current); });
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe(reviewComment);
    expect(writes).toHaveLength(1);
    expect(screen.queryByText("Review submitted.")).toBeNull();
  });

  it("reconciles a lost review response using the exact stored review with no second POST", async () => {
    const current = await prepareBuyerReview();
    writeResponse = async () => {
      canonicalRequests = [{ ...current, buyerReview: { reviewerUserId: buyer.id, rating: 5, comment: reviewComment, createdAt: savedAt } }];
      throw new Error("Synthetic response lost");
    };
    await act(async () => { await buyerProps().handleSubmitBuyerReview(current); });
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe("");
    expect(writes).toHaveLength(1);
  });

  it("keeps a newer draft when the previous review receipt confirms", async () => {
    const current = await prepareBuyerReview();
    let resolve!: (value: Response) => void;
    writeResponse = () => new Promise<Response>(accept => { resolve = accept; });
    let pending!: Promise<void>;
    await act(async () => { pending = buyerProps().handleSubmitBuyerReview(current); });
    await waitFor(() => expect(writes).toHaveLength(1));
    await act(async () => { buyerProps().setTradeReviewDrafts({ [current.id]: "Newer draft" }); });
    await act(async () => { resolve(json({ review: reviewRecord(current) })); await pending; });
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe("Newer draft");
  });

  it("bounds a stalled review JSON body, retains the draft and releases the lock", async () => {
    const current = await prepareBuyerReview();
    writeResponse = async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }) as Response;
    vi.useFakeTimers(); let settled = false;
    await act(async () => { void buyerProps().handleSubmitBuyerReview(current).finally(() => { settled = true; }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(settled).toBe(true);
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe(reviewComment);
    expect(writes).toHaveLength(1);
  });

  it("accepts the seller-response record contract and preserves the exact reply", async () => {
    const current = await prepareSellerResponse();
    writeResponse = async () => json({ request: { ...reviewRecord(current), sellerReply: "Synthetic response" } });
    await act(async () => { await sellerProps().handleSubmitSellerResponse(current); });
    expect(sellerProps().sellerResponseDrafts[current.id]).toBe("");
    expect(writes[0].actorId).toBe(seller.id);
    expect(sellerProps().sellerWorkspaceMessage).toBe("Review response submitted.");
  });

  it("keeps the seller reply when a successful status has the wrong operation receipt", async () => {
    const current = await prepareSellerResponse();
    writeResponse = async () => json({ request: current });
    await act(async () => { await sellerProps().handleSubmitSellerResponse(current); });
    expect(sellerProps().sellerResponseDrafts[current.id]).toBe("Synthetic response");
    expect(sellerProps().sellerWorkspaceMessage).not.toBe("Review response submitted.");
  });

  it("catches a seller-reply network failure and reconciles the saved exact reply", async () => {
    const current = await prepareSellerResponse();
    writeResponse = async () => { canonicalRequests = [{ ...current, sellerResponse: { responderUserId: seller.id, message: "Synthetic response", createdAt: savedAt } }]; throw new Error("Synthetic lost reply response"); };
    await act(async () => { await expect(sellerProps().handleSubmitSellerResponse(current)).resolves.toBeUndefined(); });
    expect(sellerProps().sellerResponseDrafts[current.id]).toBe("");
    expect(writes).toHaveLength(1);
  });
});

describe("workspace status confirmation and navigation", () => {
  it.each(["empty", "wrong-request", "wrong-terms", "wrong-status"] as const)("does not display status success for %s receipts", async shape => {
    await openWorkspace();
    const received = { ...request, status: "payment_sent" as const };
    const payload = shape === "empty" ? {} : { request: { ...received,
      ...(shape === "wrong-request" ? { id: "foreign-request" } : {}),
      ...(shape === "wrong-terms" ? { fiatAmount: "999" } : {}),
      ...(shape === "wrong-status" ? { status: "accepted" } : {}),
    } };
    writeResponse = async () => json(payload);
    await act(async () => { await buyerProps().handleBuyerTradeStatus(request, "payment_sent"); });
    expect(screen.queryByText("Payment sent confirmed.")).toBeNull();
    expect(writes).toHaveLength(1);
    expect(harness.push).not.toHaveBeenCalled();
  });

  it("reconciles a committed cancellation after a network failure without retrying PATCH", async () => {
    await openWorkspace();
    writeResponse = async () => { canonicalRequests = [{ ...request, status: "cancelled" }]; throw new Error("Synthetic response lost"); };
    await act(async () => { await expect(buyerProps().handleBuyerTradeStatus(request, "cancelled")).resolves.toBeUndefined(); });
    expect(screen.queryByText("Request cancelled.")).not.toBeNull();
    expect(writes).toHaveLength(1);
  });

  it("keeps an unconfirmed seller acceptance in place without trusting a supplied destination", async () => {
    canonicalRequests = [{ ...request, status: "pending" }];
    await openWorkspace("seller");
    writeResponse = async () => json({ destination: "/trade-room/unrelated" });
    await act(async () => { await sellerProps().handleSellerRequestAction(request.id, "accepted"); });
    expect(harness.push).not.toHaveBeenCalled();
    expect(sellerProps().sellerWorkspaceMessage).not.toBe("Request accepted and trade created.");
  });

  it("navigates only to the trade identified by a confirmed seller acceptance", async () => {
    canonicalRequests = [{ ...request, status: "pending" }];
    await openWorkspace("seller");
    writeResponse = async () => { canonicalRequests = [{ ...request, status: "accepted" }]; return json({ request: canonicalRequests[0], destination: "/trade-room/unrelated" }); };
    await act(async () => { await sellerProps().handleSellerRequestAction(request.id, "accepted"); });
    expect(harness.push).toHaveBeenCalledTimes(1);
    expect(harness.push.mock.calls[0][0]).toContain(`/trade-room/${request.id}?`);
    expect(harness.push.mock.calls[0][0]).not.toContain("unrelated");
  });

  it("does not accept a mismatched-account rejection as success or reconcile it under a new cookie", async () => {
    await openWorkspace(); const beforeReads = reads;
    writeResponse = async () => json({ error: "Account changed. Please retry." }, 409);
    await act(async () => { await buyerProps().handleBuyerTradeStatus(request, "payment_sent"); });
    expect(reads).toBe(beforeReads);
    expect(writes[0].actorId).toBe(buyer.id);
    expect(screen.queryByText("Payment sent confirmed.")).toBeNull();
  });
});

describe("workspace mutation boundary regressions", () => {
  it("keeps a malformed account-mismatch body rejected without a cross-cookie recovery read", async () => {
    await openWorkspace(); const beforeReads = reads;
    writeResponse = async () => new Response("synthetic invalid JSON", { status: 409 });
    await act(async () => { await buyerProps().handleBuyerTradeStatus(request, "payment_sent"); });
    expect(reads).toBe(beforeReads);
    expect(writes).toHaveLength(1);
    expect(screen.queryByText("Payment sent confirmed.")).toBeNull();
  });

  it("accepts a matching seller proof in the seller workspace", async () => {
    const current: PurchaseRequest = { ...request, status: "funds_received" };
    canonicalRequests = [current]; await openWorkspace("seller"); const selected = file();
    await act(async () => { sellerProps().setSellerEvidenceFiles({ [current.id]: selected }); });
    writeResponse = async () => { canonicalRequests = [evidenceReceipt(current, "seller")]; return json({ request: canonicalRequests[0] }); };
    await act(async () => { expect(await sellerProps().uploadTradeEvidenceFile(current.id, "seller", selected)).toBe(true); });
    expect(writes[0].actorId).toBe(seller.id);
    expect(sellerProps().sellerEvidenceFiles[current.id]).toBeNull();
    expect(sellerProps().sellerWorkspaceMessage).toBe("Seller evidence uploaded.");
  });

  it("does not repeat a review on same-frame clicks", async () => {
    const current = await prepareBuyerReview();
    writeResponse = () => new Promise<Response>(() => {});
    await act(async () => {
      void buyerProps().handleSubmitBuyerReview(current);
      void buyerProps().handleSubmitBuyerReview(current);
      await Promise.resolve();
    });
    expect(writes).toHaveLength(1);
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe(reviewComment);
  });

  it("retains the selected proof when encoding fails before any write", async () => {
    await openWorkspace(); const selected = file();
    await act(async () => { buyerProps().setBuyerEvidenceFiles({ [request.id]: selected }); });
    vi.stubGlobal("FileReader", class { readAsDataURL() { throw new Error("Synthetic unreadable file"); } });
    await act(async () => { expect(await buyerProps().uploadTradeEvidenceFile(request.id, "buyer", selected)).toBe(false); });
    expect(writes).toHaveLength(0);
    expect(buyerProps().buyerEvidenceFiles[request.id]).toBe(selected);
  });
});

describe("workspace review length contract", () => {
  it.each([501, 2001])("retains a %i-character buyer review before any silent route truncation", async length => {
    const current = await prepareBuyerReview(); const draft = "x".repeat(length);
    await act(async () => { buyerProps().setTradeReviewDrafts({ [current.id]: draft }); });
    await act(async () => { await buyerProps().handleSubmitBuyerReview(current); });
    expect(writes).toHaveLength(0);
    expect(buyerProps().tradeReviewDrafts[current.id]).toBe(draft);
    expect(screen.queryByText("Reviews must be 500 characters or fewer. Your draft has been kept.")).not.toBeNull();
  });
  it.each([501, 2001])("retains a %i-character seller reply before any silent route truncation", async length => {
    const current = await prepareSellerResponse(); const draft = "x".repeat(length);
    await act(async () => { sellerProps().setSellerResponseDrafts({ [current.id]: draft }); });
    await act(async () => { await sellerProps().handleSubmitSellerResponse(current); });
    expect(writes).toHaveLength(0);
    expect(sellerProps().sellerResponseDrafts[current.id]).toBe(draft);
    expect(sellerProps().sellerWorkspaceMessage).toBe("Replies must be 500 characters or fewer. Your draft has been kept.");
  });
});
