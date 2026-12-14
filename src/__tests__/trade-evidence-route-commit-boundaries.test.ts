// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  checkSharedRateLimit: vi.fn(),
  getTradeEvidenceForRequest: vi.fn(),
  getTradeRoomData: vi.fn(),
  logEvent: vi.fn(),
  prepareTradeEventEmails: vi.fn(),
  requireApiUser: vi.fn(),
  requireMarketplaceVerificationForTrading: vi.fn(),
  requireMobileApiUser: vi.fn(),
  uploadTradeEvidence: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(), after: mocks.after,
}));
vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
  requireMarketplaceVerificationForTrading: mocks.requireMarketplaceVerificationForTrading,
}));
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.requireMobileApiUser }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getTradeEvidenceForRequest: mocks.getTradeEvidenceForRequest,
  getTradeRoomData: mocks.getTradeRoomData,
  uploadTradeEvidence: mocks.uploadTradeEvidence,
}));
vi.mock("@/lib/marketplace-email-events", () => ({ prepareTradeEventEmails: mocks.prepareTradeEventEmails }));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.checkSharedRateLimit }));
vi.mock("@/lib/runtime-safety", () => ({ allowsRuntimeDiagnostics: () => false }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.logEvent }));

import { POST as webPost } from "@/app/api/alpha-exchange/purchase-requests/[requestId]/evidence/route";
import { POST as mobilePost } from "@/app/api/mobile/v1/trades/[requestId]/evidence/route";

const contexts = (["web", "mobile"] as const).flatMap(surface =>
  (["buyer", "seller"] as const).map(side => ({ surface, side })));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=", "base64");
const delivery = vi.fn(async () => undefined);

function prepare({ surface, side }: typeof contexts[number], replayed = false) {
  const user = { id: `${side}-1`, role: side === "buyer" ? "buyer" : "approved_seller" };
  mocks.requireApiUser.mockResolvedValue({ user, unauthorized: null });
  mocks.requireMobileApiUser.mockResolvedValue({ user, unauthorized: null });
  const request = {
    id: "request-1", buyerId: "buyer-1", sellerId: "seller-1", listingId: "listing-1",
    buyerName: "Synthetic buyer", usdtAmount: "100", fiatAmount: "320", pricePerUsdt: "3.20",
    currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", timeline: [],
    status: side === "buyer" ? "payment_sent" : "usdt_sent",
    createdAt: "2026-11-01T10:00:00.000Z", updatedAt: "2026-11-01T10:01:00.000Z",
  };
  mocks.getTradeRoomData.mockResolvedValue({ request: { ...request,
    status: replayed ? request.status : side === "buyer" ? "accepted" : "usdt_release_pending" } });
  mocks.uploadTradeEvidence.mockResolvedValue({ request, metrics: {
    dbReadMs: 1, validationMs: 1, storageMs: 1, dbWriteMs: 1, routeMs: 4, replayed,
    autoAdvancedToPaymentSent: !replayed && side === "buyer",
    autoAdvancedToUsdtSent: !replayed && side === "seller",
  } });
  const invoke = () => (surface === "web" ? webPost : mobilePost)(new NextRequest(
    `http://localhost/api/${surface === "web" ? "alpha-exchange/purchase-requests" : "mobile/v1/trades"}/request-1/evidence`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-version": "1.0.0", "x-platform": "ios",
        "x-device-id": "550e8400-e29b-41d4-a716-446655440000", "x-request-id": "evidence-route-regression" },
      body: JSON.stringify({ side, fileName: "synthetic-receipt.png", mimeType: "image/png",
        sizeBytes: png.length, contentBase64: png.toString("base64") }),
    }), { params: Promise.resolve({ requestId: request.id }) });
  return { invoke, request, event: side === "buyer" ? "buyer_payment_sent" : "seller_usdt_released" };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireMarketplaceVerificationForTrading.mockReturnValue(null);
  mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.prepareTradeEventEmails.mockResolvedValue(delivery);
});

describe.each(contexts)("$surface $side evidence response after commit", context => {
  it.each(["preparation", "after"] as const)("preserves success when %s and diagnostics both fail", async phase => {
    const { invoke, request, event } = prepare(context);
    if (phase === "preparation") mocks.prepareTradeEventEmails.mockRejectedValue(new Error("Synthetic email failure"));
    else mocks.after.mockImplementation(() => { throw new Error("Synthetic after failure"); });
    mocks.logEvent.mockImplementation(() => { throw new Error("Synthetic diagnostic failure"); });

    const response = await invoke();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    await expect(response.json()).resolves.toMatchObject({
      [context.surface === "web" ? "request" : "trade"]: { id: request.id, status: request.status },
    });
    expect(mocks.uploadTradeEvidence).toHaveBeenCalledTimes(1);
    expect(mocks.prepareTradeEventEmails).toHaveBeenCalledExactlyOnceWith({ event, request });
    expect(mocks.after).toHaveBeenCalledTimes(phase === "after" ? 1 : 0);
    expect(mocks.logEvent).toHaveBeenCalledExactlyOnceWith("error", expect.objectContaining({
      reason: "evidence_post_commit_schedule_failed", metadata: expect.objectContaining({ errorType: "Error" }),
    }));
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("Synthetic");
    expect(delivery).not.toHaveBeenCalled();
  });

  it("retains normal lifecycle email scheduling", async () => {
    const { invoke, event, request } = prepare(context);
    const response = await invoke();
    expect(response.status).toBe(200);
    expect(mocks.prepareTradeEventEmails).toHaveBeenCalledExactlyOnceWith({ event, request });
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(delivery);
    expect(mocks.logEvent).not.toHaveBeenCalled();
    expect(delivery).not.toHaveBeenCalled();
  });

  it("acknowledges exact replay without scheduling another email", async () => {
    const { invoke, request } = prepare(context, true);
    const response = await invoke();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      [context.surface === "web" ? "request" : "trade"]: { id: request.id, status: request.status },
    });
    if (context.surface === "web") expect(response.headers.get("X-Trade-Evidence-Replayed")).toBe("1");
    expect(mocks.uploadTradeEvidence).toHaveBeenCalledTimes(1);
    expect(mocks.prepareTradeEventEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.logEvent).not.toHaveBeenCalled();
    expect(delivery).not.toHaveBeenCalled();
  });

  it("preserves upload rejection without scheduling an email", async () => {
    const { invoke } = prepare(context);
    mocks.uploadTradeEvidence.mockRejectedValue(new Error("Invalid evidence file payload."));
    const response = await invoke();
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject(context.surface === "web"
      ? { error: "Invalid evidence file payload." } : { error: { code: "EVIDENCE_INVALID" } });
    expect(mocks.uploadTradeEvidence).toHaveBeenCalledTimes(1);
    expect(mocks.prepareTradeEventEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.logEvent).not.toHaveBeenCalled();
    expect(delivery).not.toHaveBeenCalled();
  });
});
