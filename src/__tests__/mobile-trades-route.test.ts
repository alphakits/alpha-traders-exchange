// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  checkRateLimit: vi.fn(),
  createPurchaseRequest: vi.fn(),
  getMyPurchaseRequests: vi.fn(),
  hasRole: vi.fn(),
  prepareTradeEventEmails: vi.fn(),
  requireMobileApiUser: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: mocks.after,
}));
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.requireMobileApiUser }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  createPurchaseRequest: mocks.createPurchaseRequest,
  getMyPurchaseRequests: mocks.getMyPurchaseRequests,
}));
vi.mock("@/lib/marketplace-email-events", () => ({
  prepareTradeEventEmails: mocks.prepareTradeEventEmails,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/roles", () => ({ hasRole: mocks.hasRole }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));

import { GET, POST } from "@/app/api/mobile/v1/trades/route";

function mobileRequest(method: "GET" | "POST", body?: Record<string, unknown>, query = "") {
  return new NextRequest(`https://www.alphatraders.co.il/api/mobile/v1/trades${query}`, {
    method,
    headers: {
      "authorization": "Bearer atr_at_v1.test-access-token-value-that-is-long-enough",
      "content-type": "application/json",
      "x-app-version": "1.0.0",
      "x-device-id": "550e8400-e29b-41d4-a716-446655440000",
      "x-platform": "android",
      "x-request-id": "mobile-trades-request",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function trade(overrides: Record<string, unknown> = {}) {
  return {
    id: "purchase-own",
    displayNumber: 77,
    buyerId: "buyer-1",
    sellerId: "private-seller-id",
    listingId: "private-listing-id",
    buyerName: "Buyer One",
    buyerWhatsapp: "+972500000000",
    buyerNotes: "private note",
    buyerReceivingWalletAddress: "private-wallet",
    usdtAmount: "500",
    fiatAmount: "1650.00",
    pricePerUsdt: "3.30",
    listingPriceAtRequest: "3.30",
    priceMode: "listing_price",
    currency: "ILS",
    network: "TRC20",
    paymentMethod: "Bank Transfer",
    timeline: [],
    status: "pending",
    createdAt: "2026-09-06T12:00:00.000Z",
    updatedAt: "2026-09-06T12:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireMobileApiUser.mockResolvedValue({
    user: {
      id: "buyer-1",
      email: "buyer@example.test",
      fullName: "Buyer One",
      role: "buyer",
      roles: ["buyer"],
      sellerStatus: "buyer",
    },
    accessToken: "access",
    unauthorized: null,
  });
  mocks.checkRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.hasRole.mockReturnValue(true);
  mocks.prepareTradeEventEmails.mockResolvedValue(async () => undefined);
  mocks.createPurchaseRequest.mockResolvedValue({
    request: trade(),
    metrics: { totalMs: 1 },
  });
});

describe("mobile trades collection route", () => {
  it("keeps the native trade list participant-only even for privileged roles", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: {
        id: "buyer-1",
        email: "owner@example.test",
        fullName: "Owner",
        role: "owner",
        roles: ["owner", "admin"],
        sellerStatus: "buyer",
      },
      accessToken: "access",
      unauthorized: null,
    });
    mocks.getMyPurchaseRequests.mockResolvedValue([
      trade(),
      trade({ id: "purchase-foreign", buyerId: "other-buyer", sellerId: "other-seller" }),
    ]);

    const response = await GET(mobileRequest("GET"));
    const payload = await response.json();
    const serialized = JSON.stringify(payload);

    expect(response.status).toBe(200);
    expect(payload.trades).toHaveLength(1);
    expect(payload.total).toBe(1);
    expect(payload.pagination).toEqual({ limit: 30, offset: 0, nextOffset: null });
    expect(payload.trades[0]).toMatchObject({ id: "purchase-own", side: "buyer", usdtAmount: "500" });
    for (const value of [
      "purchase-foreign",
      "private-seller-id",
      "private-listing-id",
      "+972500000000",
      "private note",
      "private-wallet",
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("paginates participant trades after sorting and rejects invalid bounds", async () => {
    mocks.getMyPurchaseRequests.mockResolvedValue([
      trade({ id: "older", updatedAt: "2026-09-05T12:00:00.000Z" }),
      trade({ id: "newer", updatedAt: "2026-09-06T12:00:00.000Z" }),
    ]);

    const response = await GET(mobileRequest("GET", undefined, "?limit=1&offset=1"));
    await expect(response.json()).resolves.toMatchObject({
      trades: [{ id: "older" }],
      total: 2,
      pagination: { limit: 1, offset: 1, nextOffset: null },
    });

    mocks.requireMobileApiUser.mockClear();
    const invalid = await GET(mobileRequest("GET", undefined, "?limit=0"));
    expect(invalid.status).toBe(400);
    expect(mocks.requireMobileApiUser).not.toHaveBeenCalled();
  });

  it("creates a request from the authenticated identity and ignores forged contact fields", async () => {
    const response = await POST(mobileRequest("POST", {
      feePolicyVersion: "buyer_seller_1pct_v1",
        listingId: "listing-1",
      usdtAmount: "500",
      receivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      priceMode: "listing_price",
      safetyAcknowledged: false,
      buyerName: "Forged Buyer",
      buyerWhatsapp: "+972599999999",
      buyerNotes: "contact me elsewhere",
    }));

    expect(response.status).toBe(201);
    expect(mocks.createPurchaseRequest).toHaveBeenCalledWith(expect.objectContaining({
      buyerId: "buyer-1",
      buyerName: "Buyer One",
      feePolicyVersion: "buyer_seller_1pct_v1",
        listingId: "listing-1",
      priceMode: "listing_price",
      offeredPrice: undefined,
    }));
    const input = mocks.createPurchaseRequest.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input).not.toHaveProperty("buyerWhatsapp");
    expect(input).not.toHaveProperty("buyerNotes");
    expect(mocks.after).toHaveBeenCalledOnce();
  });

  it("rejects an account without a canonical display name before creating a trade", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: {
        id: "buyer-1",
        email: "buyer@example.test",
        fullName: "   ",
        role: "buyer",
        roles: ["buyer"],
        sellerStatus: "buyer",
      },
      accessToken: "access",
      unauthorized: null,
    });

    const response = await POST(mobileRequest("POST", {
      feePolicyVersion: "buyer_seller_1pct_v1",
        listingId: "listing-1",
      usdtAmount: "500",
      receivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      priceMode: "listing_price",
      safetyAcknowledged: false,
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(mocks.createPurchaseRequest).not.toHaveBeenCalled();
  });

  it("rejects accounts without a buyer or approved-seller role before mutation", async () => {
    mocks.hasRole.mockReturnValue(false);

    const response = await POST(mobileRequest("POST", {
      feePolicyVersion: "buyer_seller_1pct_v1",
        listingId: "listing-1",
      usdtAmount: "500",
      receivingWalletAddress: "wallet-value",
      paymentMethod: "Bank Transfer",
      priceMode: "listing_price",
      safetyAcknowledged: false,
    }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "BUYER_ROLE_REQUIRED" } });
    expect(mocks.createPurchaseRequest).not.toHaveBeenCalled();
  });

  it.each(["ar", "en"] as const)("sends the verification URL only to the account that needs it in %s", async locale => {
    const makeRequest = () => {
      const request = mobileRequest("POST", {
        feePolicyVersion: "buyer_seller_1pct_v1", listingId: "listing-1", usdtAmount: "420",
        receivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", paymentMethod: "Bank Transfer", priceMode: "listing_price",
      });
      request.headers.set("accept-language", locale);
      return request;
    };
    for (const [code, status] of [["WHATSAPP_VERIFICATION_REQUIRED", 403], ["TRADE_PARTICIPANT_UNAVAILABLE", 409]] as const) {
      mocks.createPurchaseRequest.mockRejectedValueOnce(Object.assign(new Error("private verification details"), { name: "TradeBlockedError", code }));
      const response = await POST(makeRequest());
      expect(response.status).toBe(status);
      const { error } = await response.json();
      expect(error.code).toBe(code);
      expect(error.message).not.toContain("private verification details");
      if (code === "WHATSAPP_VERIFICATION_REQUIRED") {
        expect(error.message).toContain(`https://www.alphatraders.co.il/${locale}/verify-account`);
      } else {
        expect(error.message).not.toMatch(/https:|whatsapp|واتساب|تحقق/i);
      }
    }
  });

  it.each(["en", "ar"])("rejects a code that does not cover the claimed USDT in %s", async (locale) => {
    const failure = Object.assign(new Error("ATM amount mismatch"), { name: "TradeBlockedError", code: "CARDLESS_PAYMENT_AMOUNT_MISMATCH", details: { requiredTotal: "1315.02", enteredAmount: "1300" } });
    mocks.createPurchaseRequest.mockRejectedValue(failure);
    const request = mobileRequest("POST", { feePolicyVersion: "buyer_seller_1pct_v1", listingId: "listing-1", usdtAmount: "420",
      receivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", paymentMethod: "Cardless ATM Withdrawal", priceMode: "listing_price" });
    request.headers.set("accept-language", locale);
    const response = await POST(request);
    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.code).toBe("CARDLESS_DETAILS_REQUIRED");
    expect(payload.error.message).toContain("1,315.02");
    expect(payload.error.message).toContain(locale === "ar" ? "بالضبط" : "exactly");
  });

  it.each(["en", "ar"])("sends a trade link only for a duplicate seller and localizes the three-request limit in %s", async locale => {
    for (const code of ["PURCHASE_REQUEST_ALREADY_SUBMITTED", "ACTIVE_TRADE_EXISTS"]) {
      mocks.createPurchaseRequest.mockRejectedValueOnce(Object.assign(new Error("private details"), {
        name: "TradeBlockedError", code, purchaseRequestId: "request-1",
      }));
      const request = mobileRequest("POST", {
        feePolicyVersion: "buyer_seller_1pct_v1", listingId: "listing-2", usdtAmount: "500",
        receivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", paymentMethod: "Bank Transfer",
        priceMode: "buyer_offer", offeredPrice: "3.10",
      });
      request.headers.set("accept-language", locale);
      const response = await POST(request);
      expect(response.status).toBe(409);
      const { error } = await response.json();
      expect(error.code).toBe(code);
      expect(error.message).not.toContain("private details");
      if (code === "PURCHASE_REQUEST_ALREADY_SUBMITTED") {
        expect(error.purchaseRequestId).toBe("request-1");
        expect(error.message).toContain(locale === "ar" ? "هذا البائع" : "this seller");
      } else {
        expect(error).not.toHaveProperty("purchaseRequestId");
        expect(error.message).toContain(locale === "ar" ? "3 طلبات" : "3 open requests");
      }
    }
  });

  it("maps wallet validation failures to a stable localized mobile error", async () => {
    mocks.createPurchaseRequest.mockRejectedValue(new Error("TRC20 requires a valid 34-character Tron address beginning with T."));

    const response = await POST(mobileRequest("POST", {
      feePolicyVersion: "buyer_seller_1pct_v1",
        listingId: "listing-1",
      usdtAmount: "500",
      receivingWalletAddress: "invalid-wallet",
      paymentMethod: "Bank Transfer",
      priceMode: "listing_price",
      safetyAcknowledged: false,
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "WALLET_ADDRESS_INVALID" } });
  });
});
