// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), verification: vi.fn(), rate: vi.fn(), status: vi.fn(), terms: vi.fn(), recalculate: vi.fn(),
  evidence: vi.fn(), buyerReview: vi.fn(), sellerReview: vi.fn(), sellerResponse: vi.fn(), after: vi.fn(),
}));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: mocks.after }));
vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.auth, requireMarketplaceVerificationForTrading: mocks.verification }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.rate, checkSharedRateLimit: mocks.rate }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));
vi.mock("@/lib/runtime-safety", () => ({ allowsRuntimeDiagnostics: () => false }));
vi.mock("@/lib/marketplace-email-events", () => ({ prepareTradeEventEmails: vi.fn(), tradeEmailEventForStatus: () => null }));
vi.mock("@/lib/action-destinations", () => ({ tradeDestination: () => "/trade-room/synthetic-request" }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  updatePurchaseRequestStatus: mocks.status, updateTradeTerms: mocks.terms, recalculateCardlessTradeAmount: mocks.recalculate,
  sanitizePurchaseRequestForActor: (value: unknown) => value, TradeBlockedError: class extends Error {},
  uploadTradeEvidence: mocks.evidence, getTradeEvidenceForRequest: vi.fn(),
  submitBuyerTradeReview: mocks.buyerReview, submitSellerBuyerReview: mocks.sellerReview, submitSellerReviewResponse: mocks.sellerResponse,
}));
import { PATCH } from "@/app/api/alpha-exchange/purchase-requests/[requestId]/route";
import { POST as evidencePost } from "@/app/api/alpha-exchange/purchase-requests/[requestId]/evidence/route";
import { POST as reviewPost } from "@/app/api/alpha-exchange/purchase-requests/[requestId]/review/route";

const cases = [
  { name: "status", path: "", method: "PATCH", invoke: PATCH, body: { status: "accepted" }, write: mocks.status },
  { name: "terms", path: "", method: "PATCH", invoke: PATCH, body: { action: "propose_amount", value: "100" }, write: mocks.terms },
  { name: "evidence", path: "/evidence", method: "POST", invoke: evidencePost,
    body: { side: "buyer", fileName: "synthetic.png", mimeType: "image/png", sizeBytes: 9, fileData: "data:image/png;base64,c3ludGhldGlj" }, write: mocks.evidence },
  { name: "buyer review", path: "/review", method: "POST", invoke: reviewPost, body: { mode: "buyer_review", rating: 5, comment: "Synthetic review" }, write: mocks.buyerReview },
  { name: "seller response", path: "/review", method: "POST", invoke: reviewPost, body: { mode: "seller_response", message: "Synthetic response" }, write: mocks.sellerResponse },
];
const mutations = [mocks.status, mocks.terms, mocks.recalculate, mocks.evidence, mocks.buyerReview, mocks.sellerReview, mocks.sellerResponse];
const context = { params: Promise.resolve({ requestId: "synthetic-request" }) };
function request(test: typeof cases[number], expectedUserId?: string) {
  return new NextRequest(`http://localhost/api/alpha-exchange/purchase-requests/synthetic-request${test.path}`, {
    method: test.method, headers: { "content-type": "application/json", ...(expectedUserId === undefined ? {} : { "X-Alpha-Expected-User-Id": expectedUserId }) },
    body: JSON.stringify(test.body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "canonical-user", role: "approved_seller" }, unauthorized: null });
  mocks.verification.mockReturnValue(null);
  mocks.rate.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
  const saved = { id: "synthetic-request", sellerId: "canonical-user", buyerId: "synthetic-buyer", status: "accepted" };
  mocks.status.mockResolvedValue({ request: saved, statusChanged: false, metrics: {} });
  mocks.terms.mockResolvedValue(saved);
  mocks.evidence.mockResolvedValue({ request: saved, metrics: {} });
  mocks.buyerReview.mockResolvedValue({ review: { id: "review-synthetic-request" } });
  mocks.sellerResponse.mockResolvedValue({ id: "review-synthetic-request", sellerReply: "Synthetic response" });
});

describe.each(cases)("workspace account intent: $name", test => {
  it("rejects a stale captured account before verification, limiter or any mutation", async () => {
    const response = await test.invoke(request(test, "previous-user"), context);
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(await response.json()).toEqual({ error: "Account changed. Please retry." });
    expect(mocks.verification).not.toHaveBeenCalled();
    expect(mocks.rate).not.toHaveBeenCalled();
    for (const mutation of mutations) expect(mutation).not.toHaveBeenCalled();
  });
  it.each([undefined, "", "canonical-user"])("keeps authorized optional-header compatibility for %j", async expected => {
    const response = await test.invoke(request(test, expected), context);
    expect(response.status).toBe(200);
    expect(test.write).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(test.write.mock.calls[0])).toContain("canonical-user");
  });
  it("does not let an expected-user header substitute for authentication", async () => {
    mocks.auth.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    const response = await test.invoke(request(test, "canonical-user"), context);
    expect(response.status).toBe(401);
    for (const mutation of mutations) expect(mutation).not.toHaveBeenCalled();
  });
});
