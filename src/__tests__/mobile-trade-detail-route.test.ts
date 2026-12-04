// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  checkRateLimit: vi.fn(),
  getTradeRoomData: vi.fn(),
  getTradeRoomRevision: vi.fn(),
  prepareTradeEventEmails: vi.fn(),
  deliverCommittedTradeProposalEmail: vi.fn(),
  requireMobileApiUser: vi.fn(),
  tradeEmailEventForStatus: vi.fn(),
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
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.requireMobileApiUser }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getTradeRoomData: mocks.getTradeRoomData,
  getTradeRoomRevision: mocks.getTradeRoomRevision,
  updatePurchaseRequestStatus: mocks.updatePurchaseRequestStatus,
  updateTradeTerms: mocks.updateTradeTerms,
  TradeBlockedError: mocks.TradeBlockedError,
}));
vi.mock("@/lib/marketplace-email-events", () => ({
  prepareTradeEventEmails: mocks.prepareTradeEventEmails,
  deliverCommittedTradeProposalEmail: mocks.deliverCommittedTradeProposalEmail,
  tradeEmailEventForStatus: mocks.tradeEmailEventForStatus,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));

import { GET, PATCH } from "@/app/api/mobile/v1/trades/[requestId]/route";
import { publicAccountId } from "@/lib/public-account-identity";

function request(method: "GET" | "PATCH", body?: Record<string, unknown>) {
  return new NextRequest("https://www.alphatraders.co.il/api/mobile/v1/trades/purchase-1", {
    method,
    headers: {
      "authorization": "Bearer token",
      "content-type": "application/json",
      "x-app-version": "1.0.0",
      "x-device-id": "550e8400-e29b-41d4-a716-446655440000",
      "x-platform": "ios",
      "x-request-id": "trade-detail-request",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function room(overrides: Record<string, unknown> = {}) {
  return {
    request: {
      id: "purchase-1",
      displayNumber: 12,
      buyerId: "buyer-1",
      sellerId: "private-seller-id",
      listingId: "private-listing-id",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000000",
      buyerNotes: "private note",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      sellerBankAccountId: "private-bank-id",
      usdtAmount: "500",
      fiatAmount: "1650.00",
      pricePerUsdt: "3.30",
      listingPriceAtRequest: "3.30",
      priceMode: "listing_price",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      timeline: [{
        id: "private-timeline-id",
        type: "request_accepted",
        actorUserId: "private-seller-id",
        actorRole: "approved_seller",
        message: "private raw message",
        createdAt: "2026-09-06T12:00:00.000Z",
      }],
      buyerEvidence: { id: "private-evidence-id" },
      status: "accepted",
      createdAt: "2026-09-06T11:00:00.000Z",
      updatedAt: "2026-09-06T12:00:00.000Z",
      ...overrides,
    },
    listing: { id: "private-listing-id", notes: "seller secret" },
    counterpart: { buyerName: "Buyer One", sellerName: "Verified Seller" },
    messages: [{
      id: "private-message-id",
      purchaseRequestId: "purchase-1",
      kind: "user",
      senderUserId: "private-seller-id",
      senderRole: "approved_seller",
      message: "Ready when you are",
      createdAt: "2026-09-06T12:01:00.000Z",
      readByUserIds: ["private-seller-id"],
    }],
    poke: {},
    deadlineAt: null,
    timeRemainingSeconds: null,
    releaseDeadlineActive: false,
    releaseDeadlineOverdue: false,
    hasOpenDispute: false,
    canOpenDispute: false,
    isOverdue: false,
    sellerCommissionDueAmount: 0,
    sellerCommissionDueCount: 0,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireMobileApiUser.mockResolvedValue({
    user: { id: "buyer-1", role: "buyer" },
    accessToken: "access",
    unauthorized: null,
  });
  mocks.getTradeRoomData.mockResolvedValue(room());
  mocks.getTradeRoomRevision.mockResolvedValue({
    id: "purchase-1",
    buyerId: "buyer-1",
    sellerId: "private-seller-id",
    status: "accepted",
    updatedAt: "2026-09-06T12:00:00.000Z",
  });
  mocks.checkRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.tradeEmailEventForStatus.mockReturnValue(null);
  mocks.updatePurchaseRequestStatus.mockResolvedValue({
    request: room({ status: "cancelled" }).request,
    statusChanged: true,
    additionallyDeclinedRequests: [],
  });
});

describe("mobile trade detail route", () => {
  it("serializes unpaid accepted amount adjustment separately from bank-disclosure cancellation", async () => {
    mocks.getTradeRoomData.mockResolvedValueOnce(room({
      buyerEvidence: undefined,
      sensitivePaymentKind: "bank_details",
      sensitivePaymentSharedAt: "2026-10-28T12:00:00Z",
    }));
    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: { actions: { canCancel: false, canAdjustAmounts: true } },
    });
  });

  it.each([
    { paymentSentAt: "2026-10-28T12:00:00Z" },
    { sensitivePaymentKind: "cardless_code", sensitivePaymentSharedAt: "2026-10-28T12:00:00Z" },
    { fundsReceivedAt: "2026-10-28T12:00:00Z" },
  ])("serializes amount denial for stale accepted progress: %j", async progress => {
    mocks.getTradeRoomData.mockResolvedValueOnce(room({ buyerEvidence: undefined, ...progress }));
    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: { actions: { canAdjustAmounts: false } },
    });
  });

  it.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("exposes no buyer completion action for %s", async (paymentMethod) => {
    mocks.getTradeRoomData.mockResolvedValue(room({ paymentMethod, status: "usdt_sent" }));
    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.trade.actions).toMatchObject({ canConfirmReceived: false, canCompleteTrade: false, canCompleteFaceToFace: false });
  });

  it.each([
    { client: "updated", amountBody: { actualSoldAmount: "5390" }, expectedAmount: "5390" },
    { client: "already installed", amountBody: {}, expectedAmount: undefined },
  ])("accepts the $client native seller completion command", async ({ amountBody, expectedAmount }) => {
    mocks.requireMobileApiUser.mockResolvedValue({ user: { id: "private-seller-id", role: "approved_seller" }, accessToken: "access", unauthorized: null });
    mocks.updatePurchaseRequestStatus.mockResolvedValue({ request: room({ status: "review_open" }).request, statusChanged: true });
    const response = await PATCH(request("PATCH", { action: "complete_trade", usdtSentConfirmed: true, ...amountBody }), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(200);
    expect(mocks.updatePurchaseRequestStatus).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: "private-seller-id", nextStatus: "completed", completionMode: "seller", usdtSentConfirmed: true, actualSoldAmount: expectedAmount,
    }));
  });
  it("returns a whitelist projection without internal party, listing, timeline, evidence, or message identifiers", async () => {
    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });
    const payload = await response.json();
    const serialized = JSON.stringify(payload);

    expect(response.status).toBe(200);
    expect(payload.trade).toMatchObject({
      id: "purchase-1",
      side: "buyer",
      counterpartyDisplayName: publicAccountId({ id: "private-seller-id", role: "approved_seller" }),
      actions: { canViewBankDetails: true, canCompleteFaceToFace: false },
      timeline: [{ type: "request_accepted" }],
      messages: [{ sender: "counterparty", participantRole: "seller", senderPublicId: publicAccountId({ id: "private-seller-id", role: "approved_seller" }), status: "sent", message: "Ready when you are" }],
    });
    for (const value of [
      "private-seller-id",
      "private-listing-id",
      "private-bank-id",
      "private-timeline-id",
      "private raw message",
      "private-evidence-id",
      "private-message-id",
      "+972500000000",
      "private note",
      "Verified Seller",
      "Buyer One",
    ]) {
      expect(serialized).not.toContain(value);
    }
    expect(mocks.getTradeRoomData).toHaveBeenCalledWith(expect.objectContaining({ markMessagesRead: true }));
  });

  it("never advertises Bank Transfer details for a cardless-withdrawal trade", async () => {
    mocks.getTradeRoomData.mockResolvedValueOnce(room({
      paymentMethod: "Cardless ATM Withdrawal",
      status: "accepted",
      // A mixed-method listing can legitimately snapshot its linked account on
      // every request. The selected trade method remains the disclosure guard.
      sellerBankAccountId: "private-bank-id",
      buyerEvidence: undefined,
    }));

    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: {
        paymentMethod: "Cardless ATM Withdrawal",
        actions: {
          canViewBankDetails: false,
          canMarkPaymentSent: true,
          canUploadPaymentEvidence: false,
          canCompleteFaceToFace: false,
        },
      },
    });
  });

  it("offers Cardless ATM USDT-sent confirmation before final seller completion", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: { id: "private-seller-id", role: "approved_seller" },
      accessToken: "access",
      unauthorized: null,
    });
    mocks.getTradeRoomData.mockResolvedValueOnce(room({
      paymentMethod: "Cardless ATM Withdrawal",
      status: "funds_received",
      buyerEvidence: undefined,
    }));

    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: {
        actions: {
          canMarkUsdtSent: true,
          canCompleteFaceToFace: false,
          canConfirmReceived: false,
          canUploadReleaseEvidence: false,
          canCancel: false,
        },
      },
    });
  });

  it("conceals non-participant trades from ordinary native sessions", async () => {
    mocks.getTradeRoomData.mockRejectedValueOnce(new Error("You are not allowed to access trade evidence."));

    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "TRADE_NOT_FOUND" } });
  });

  it("conceals non-participant trades from privileged native sessions", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: { id: "owner-1", role: "owner" },
      accessToken: "access",
      unauthorized: null,
    });

    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "TRADE_NOT_FOUND" } });
  });

  it("passes an allowed participant transition to the canonical store", async () => {
    const response = await PATCH(request("PATCH", { status: "cancelled", safetyAcknowledged: false }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: { id: "purchase-1", status: "cancelled" },
      actions: { canCancel: false, canMarkPaymentSent: false },
    });
    expect(mocks.updatePurchaseRequestStatus).toHaveBeenCalledWith(expect.objectContaining({
      requestId: "purchase-1",
      actorUserId: "buyer-1",
      actorRole: "buyer",
      nextStatus: "cancelled",
    }));
  });

  it("submits a Cardless ATM code and payment confirmation atomically", async () => {
    const response = await PATCH(request("PATCH", {
      action: "submit_cardless_code",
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

  it.each([undefined, "400"])("passes an explicit ATM cash selection and keeps an omitted one absent (%s)", async cardlessCashAmount => {
    mocks.requireMobileApiUser.mockResolvedValue({ user: { id: "private-seller-id", role: "approved_seller" }, accessToken: "access", unauthorized: null });
    mocks.updateTradeTerms.mockResolvedValue(room({ status: "pending" }).request);
    const response = await PATCH(request("PATCH", {
      action: "counter_offer", value: "3.40", expectedUpdatedAt: "2026-11-05T12:00:00.000Z", cardlessCashAmount,
    }), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(200);
    expect(mocks.updateTradeTerms).toHaveBeenCalledWith(expect.objectContaining({
      requestId: "purchase-1", actorUserId: "private-seller-id", action: "counter_offer",
      value: "3.40", cardlessCashAmount, clientPlatform: "mobile",
    }));
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.deliverCommittedTradeProposalEmail).toHaveBeenCalledWith(expect.objectContaining({ id: "purchase-1" }));
  });

  it("schedules a buyer's counteroffer acceptance as a proposal email after commit", async () => {
    mocks.prepareTradeEventEmails.mockResolvedValueOnce(vi.fn());
    const response = await PATCH(request("PATCH", { action: "accept_counter_offer", proposalId: "proposal-2" }), {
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

  it("returns a cash-specific conflict for a mismatched replacement withdrawal code", async () => {
    mocks.updatePurchaseRequestStatus.mockRejectedValueOnce(new mocks.TradeBlockedError(
      "CARDLESS_PAYMENT_AMOUNT_MISMATCH", "The code amount must match the approved total.",
    ));
    const response = await PATCH(request("PATCH", {
      action: "submit_cardless_code", withdrawalCode: "482913", verificationKind: "id_number",
      verificationValue: "012345678", ilsAmount: "1600", clientOperationId: "0123456789abcdef0123456789abcdef",
    }), { params: Promise.resolve({ requestId: "purchase-1" }) });
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST", message: "The code amount must match the approved total." } });
  });

  it("exposes and executes seller-only Face-to-Face completion only after USDT was confirmed sent", async () => {
    mocks.requireMobileApiUser.mockResolvedValue({
      user: { id: "private-seller-id", role: "approved_seller" },
      accessToken: "access",
      unauthorized: null,
    });
    mocks.getTradeRoomData.mockResolvedValue(room({
      paymentMethod: "Face-to-Face (Meet in Person)",
      status: "usdt_sent",
      buyerEvidence: undefined,
    }));
    mocks.updatePurchaseRequestStatus.mockResolvedValueOnce({
      request: room({
        paymentMethod: "Face-to-Face (Meet in Person)",
        status: "review_open",
        buyerEvidence: undefined,
      }).request,
      statusChanged: true,
      additionallyDeclinedRequests: [],
    });

    const detailResponse = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });
    await expect(detailResponse.json()).resolves.toMatchObject({
      trade: { actions: { canMarkUsdtSent: false, canCompleteFaceToFace: true } },
    });

    const response = await PATCH(request("PATCH", { action: "complete_face_to_face" }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: { status: "review_open" },
      actions: { canCompleteFaceToFace: false, canCancel: false },
    });
    expect(mocks.updatePurchaseRequestStatus).toHaveBeenCalledWith(expect.objectContaining({
      requestId: "purchase-1",
      actorUserId: "private-seller-id",
      nextStatus: "completed",
      completionMode: "cash_trade",
    }));
  });

  it("exposes Face-to-Face cash receipt but keeps delivery and completion locked until receipt", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: { id: "private-seller-id", role: "approved_seller" },
      accessToken: "access",
      unauthorized: null,
    });
    mocks.getTradeRoomData.mockResolvedValueOnce(room({
      paymentMethod: "Face-to-Face (Meet in Person)",
      status: "accepted",
      buyerEvidence: undefined,
    }));

    const response = await GET(request("GET"), { params: Promise.resolve({ requestId: "purchase-1" }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      trade: {
        side: "seller",
        actions: { canMarkUsdtSent: false, canCompleteFaceToFace: false, canConfirmFunds: true },
      },
    });
  });

  it("rejects unknown native trade commands before mutation", async () => {
    const response = await PATCH(request("PATCH", { action: "complete_any_trade" }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(mocks.updatePurchaseRequestStatus).not.toHaveBeenCalled();
  });

  it("blocks a non-participant before calling the mutation store", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: { id: "owner-1", role: "owner" },
      accessToken: "access",
      unauthorized: null,
    });

    const response = await PATCH(request("PATCH", { status: "accepted" }), {
      params: Promise.resolve({ requestId: "purchase-1" }),
    });

    expect(response.status).toBe(404);
    expect(mocks.updatePurchaseRequestStatus).not.toHaveBeenCalled();
  });
});
