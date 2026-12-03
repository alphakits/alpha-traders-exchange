import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  checkRateLimit: vi.fn(),
  logEvent: vi.fn(),
  prepareTradeEventEmails: vi.fn(),
  deliverCommittedTradeProposalEmail: vi.fn(),
  requireApiUser: vi.fn(),
  requireMarketplaceVerificationForTrading: vi.fn(),
  updatePurchaseRequestStatus: vi.fn(),
  updateTradeTerms: vi.fn(),
  TradeBlockedError: class extends Error {
    constructor(public code: string, message: string) { super(message); }
  },
}));

vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: mocks.after,
}));
vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
  requireMarketplaceVerificationForTrading: mocks.requireMarketplaceVerificationForTrading,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.logEvent }));
vi.mock("@/lib/runtime-safety", () => ({ allowsRuntimeDiagnostics: () => false }));
vi.mock("@/lib/action-destinations", () => ({ tradeDestination: () => "/trade-room/purchase-1" }));
vi.mock("@/lib/marketplace-email-events", () => ({
  prepareTradeEventEmails: mocks.prepareTradeEventEmails,
  deliverCommittedTradeProposalEmail: mocks.deliverCommittedTradeProposalEmail,
  tradeEmailEventForStatus: (status: string) => status === "funds_received" ? "seller_funds_received" : null,
}));
vi.mock("@/lib/alpha-exchange-store", () => ({
  sanitizePurchaseRequestForActor: (request: unknown) => request,
  TradeBlockedError: mocks.TradeBlockedError,
  updatePurchaseRequestStatus: mocks.updatePurchaseRequestStatus,
  updateTradeTerms: mocks.updateTradeTerms,
}));

import { PATCH } from "@/app/api/alpha-exchange/purchase-requests/[requestId]/route";

function statusRequest(status: string) {
  return new NextRequest("http://localhost/api/alpha-exchange/purchase-requests/purchase-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

function actionRequest(action: string, payload: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/alpha-exchange/purchase-requests/purchase-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
}

describe("Trade Room status route post-commit reliability", () => {
  it("passes explicit seller completion and delivery confirmation to settlement", async () => {
    const response = await PATCH(actionRequest("complete_trade", { usdtSentConfirmed: true }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updatePurchaseRequestStatus).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: "seller-1", nextStatus: "completed", completionMode: "seller", usdtSentConfirmed: true,
    }));
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({
      user: { id: "seller-1", role: "approved_seller", emailVerified: true },
      unauthorized: null,
    });
    mocks.requireMarketplaceVerificationForTrading.mockReturnValue(null);
    mocks.checkRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 0, reason: null });
    mocks.updatePurchaseRequestStatus.mockResolvedValue({
      request: {
        id: "purchase-1",
        buyerId: "buyer-1",
        sellerId: "seller-1",
        listingId: "listing-1",
        status: "funds_received",
      },
      statusChanged: true,
      additionallyDeclinedRequests: [],
      metrics: {
        totalMs: 1,
        readDbMs: 0,
        timelineMs: 0,
        chatMs: 0,
        notificationMs: 0,
        writeDbMs: 1,
        sseMs: 0,
        trustMs: 0,
      },
    });
  });

  it("keeps the successful status response when lifecycle email preparation fails", async () => {
    mocks.prepareTradeEventEmails.mockRejectedValueOnce(new Error("recipient lookup unavailable"));

    const response = await PATCH(statusRequest("funds_received"), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ request: { id: "purchase-1", status: "funds_received" }, statusChanged: true });
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.prepareTradeEventEmails).not.toHaveBeenCalled();
    const postResponseTask = mocks.after.mock.calls[0]?.[0] as (() => Promise<void>) | undefined;
    await postResponseTask?.();
    expect(mocks.logEvent).toHaveBeenCalledWith("error", expect.objectContaining({
      event: "trade_lifecycle_email_schedule",
      resourceId: "purchase-1",
      reason: "status_post_commit_schedule_failed",
    }));
  });

  it("rate-limits Trade Room actions by authenticated user without a database call", async () => {
    const response = await PATCH(statusRequest("funds_received"), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(200);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      key: "exchange:purchase-request-status:v2",
      identifier: "seller-1",
    }));
  });

  it("maps the explicit Face-to-Face command to canonical completion mode", async () => {
    mocks.updatePurchaseRequestStatus.mockResolvedValueOnce({
      request: {
        id: "purchase-1",
        buyerId: "buyer-1",
        sellerId: "seller-1",
        listingId: "listing-1",
        status: "review_open",
      },
      statusChanged: true,
      additionallyDeclinedRequests: [],
      metrics: {
        totalMs: 1,
        readDbMs: 0,
        timelineMs: 0,
        chatMs: 0,
        notificationMs: 0,
        writeDbMs: 1,
        sseMs: 0,
        trustMs: 0,
      },
    });

    const response = await PATCH(actionRequest("complete_face_to_face"), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(200);
    expect(mocks.updatePurchaseRequestStatus).toHaveBeenCalledWith(expect.objectContaining({
      requestId: "purchase-1",
      actorUserId: "seller-1",
      nextStatus: "completed",
      completionMode: "cash_trade",
    }));
  });

  it("maps Cardless ATM code submission to one atomic payment confirmation", async () => {
    mocks.requireApiUser.mockResolvedValueOnce({
      user: { id: "buyer-1", role: "buyer", emailVerified: true },
      unauthorized: null,
    });
    const response = await PATCH(actionRequest("submit_cardless_code", {
      withdrawalCode: "482913",
      verificationKind: "id_number",
      verificationValue: "012345678",
      ilsAmount: "1700",
      clientOperationId: "0123456789abcdef0123456789abcdef",
    }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(200);
    expect(mocks.updatePurchaseRequestStatus).toHaveBeenCalledWith(expect.objectContaining({
      requestId: "purchase-1",
      actorUserId: "buyer-1",
      actorRole: "buyer",
      nextStatus: "payment_sent",
      cardlessWithdrawalCode: "482913",
      cardlessVerificationKind: "id_number",
      cardlessVerificationValue: "012345678",
      cardlessIlsAmount: "1700",
      clientOperationId: "0123456789abcdef0123456789abcdef",
    }));
  });

  it.each([undefined, "400"])("passes the seller's optional cash selection without inferring it (%s)", async cardlessCashAmount => {
    mocks.updateTradeTerms.mockResolvedValue({ id: "purchase-1", status: "pending" });
    const response = await PATCH(actionRequest("counter_offer", {
      value: "3.40", expectedUpdatedAt: "2026-11-05T12:00:00.000Z", cardlessCashAmount,
    }), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(200);
    expect(mocks.updateTradeTerms).toHaveBeenCalledWith(expect.objectContaining({
      requestId: "purchase-1", actorUserId: "seller-1", action: "counter_offer",
      value: "3.40", cardlessCashAmount,
    }));
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.deliverCommittedTradeProposalEmail).toHaveBeenCalledWith(expect.objectContaining({ id: "purchase-1" }));
  });

  it("schedules a buyer's counteroffer acceptance as a proposal email after commit", async () => {
    mocks.prepareTradeEventEmails.mockResolvedValueOnce(vi.fn());
    const response = await PATCH(actionRequest("accept_counter_offer", { proposalId: "proposal-2" }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });
    expect(response.status).toBe(200);
    expect(mocks.prepareTradeEventEmails).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.prepareTradeEventEmails).toHaveBeenCalledOnce();
    expect(mocks.prepareTradeEventEmails).toHaveBeenCalledWith({
      event: "trade_terms_updated", request: expect.objectContaining({ id: "purchase-1" }),
    });
  });

  it("returns a conflict when a fresh ATM code amount differs from the approved cash", async () => {
    mocks.updatePurchaseRequestStatus.mockRejectedValueOnce(new mocks.TradeBlockedError(
      "CARDLESS_PAYMENT_AMOUNT_MISMATCH", "The code amount must match the approved total.",
    ));
    const response = await PATCH(actionRequest("submit_cardless_code", {
      withdrawalCode: "482913", verificationKind: "id_number", verificationValue: "012345678",
      ilsAmount: "1600", clientOperationId: "0123456789abcdef0123456789abcdef",
    }), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: "CARDLESS_PAYMENT_AMOUNT_MISMATCH" });
  });

  it("rejects unknown trade commands before calling the store", async () => {
    const response = await PATCH(actionRequest("complete_any_trade"), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: "invalid-action" });
    expect(mocks.updatePurchaseRequestStatus).not.toHaveBeenCalled();
  });
});
