import { FxReferenceUnavailableError } from "@/lib/fx-reference-policy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  scheduleListingPublicationEmails: vi.fn(),
  requireApiUser: vi.fn(),
  requireMarketplaceVerificationForTrading: vi.fn(),
  canPublishListings: vi.fn(),
  createMarketplaceListingWithOutcome: vi.fn(),
  getMarketplaceListings: vi.fn(),
  checkSharedRateLimit: vi.fn(),
  fetchUsdIlsMarketRate: vi.fn(),
  getListingPriceValidationError: vi.fn(),
}));

vi.mock("@/lib/marketplace-email-events", () => ({
  scheduleListingPublicationEmails: mocks.scheduleListingPublicationEmails,
}));

vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
  requireMarketplaceVerificationForTrading: mocks.requireMarketplaceVerificationForTrading,
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  canPublishListings: mocks.canPublishListings,
  createMarketplaceListingWithOutcome: mocks.createMarketplaceListingWithOutcome,
  getMarketplaceListings: mocks.getMarketplaceListings,
}));

vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.checkSharedRateLimit }));
vi.mock("@/lib/listing-price-validation", () => ({
  fetchUsdIlsMarketRate: mocks.fetchUsdIlsMarketRate,
  getListingPriceValidationError: mocks.getListingPriceValidationError,
}));

import { POST } from "@/app/api/alpha-exchange/listings/route";

function createRequest(clientOperationId?: string) {
  return new NextRequest("http://localhost/api/alpha-exchange/listings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientOperationId, availableAmount: "400",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankAccountId: "bank-1",
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "400",
      acceptedCommissionPolicy: true,
    }),
  });
}

describe("listing create session boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireMarketplaceVerificationForTrading.mockReturnValue(null);
    mocks.canPublishListings.mockReturnValue(true);
    mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.fetchUsdIlsMarketRate.mockResolvedValue("3.05");
    mocks.getListingPriceValidationError.mockReturnValue(null);
    mocks.createMarketplaceListingWithOutcome.mockResolvedValue({
      created: true,
      listing: { id: "listing-1", sellerId: "seller-1", status: "active", approvalStatus: "approved" },
    });
  });

  it("returns 503 before creating any listing when the source is stale or unavailable", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: "seller-1", fullName: "Seller", role: "approved_seller" }, unauthorized: null });
    mocks.fetchUsdIlsMarketRate.mockRejectedValue(new FxReferenceUnavailableError());
    const response = await POST(createRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "MARKET_REFERENCE_UNAVAILABLE" });
    expect(mocks.createMarketplaceListingWithOutcome).not.toHaveBeenCalled();
    expect(mocks.scheduleListingPublicationEmails).not.toHaveBeenCalled();
  });

  it("keeps the create endpoint protected when no server session exists", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });

    const response = await POST(createRequest());

    expect(response.status).toBe(401);
    expect(mocks.canPublishListings).not.toHaveBeenCalled();
    expect(mocks.createMarketplaceListingWithOutcome).not.toHaveBeenCalled();
    expect(mocks.scheduleListingPublicationEmails).not.toHaveBeenCalled();
  });

  it("allows an authenticated approved seller without a verified phone to publish immediately when phone verification is optional", async () => {
    mocks.requireApiUser.mockResolvedValue({
      user: { id: "seller-1", fullName: "Seller", role: "approved_seller", sellerStatus: "approved_seller", emailVerified: true, verifiedPhone: "", phoneVerifiedAt: "" },
      unauthorized: null,
    });

    const response = await POST(createRequest());
    const payload = await response.json() as { listing?: { status?: string; approvalStatus?: string }; destination?: string };

    expect(response.status).toBe(201);
    expect(payload.listing).toMatchObject({ status: "active", approvalStatus: "approved" });
    expect(mocks.scheduleListingPublicationEmails).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "listing-1", status: "active" }));
    expect(payload.destination).toBe("/usdt-exchange#seller-listing-listing-1");
    expect(mocks.createMarketplaceListingWithOutcome).toHaveBeenCalledWith(expect.objectContaining({ sellerId: "seller-1", actorUserId: "seller-1" }));
  });

  it("returns the original listing without a second publication email when a seller retries", async () => {
    const clientOperationId = crypto.randomUUID();
    mocks.requireApiUser.mockResolvedValue({ user: { id: "seller-1", fullName: "Seller", role: "approved_seller" }, unauthorized: null });
    mocks.createMarketplaceListingWithOutcome.mockResolvedValueOnce({
      listing: { id: "listing-1", sellerId: "seller-1", status: "active", approvalStatus: "approved" }, created: false,
    });
    const response = await POST(createRequest(clientOperationId));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ listing: { id: "listing-1" }, clientOperationId });
    expect(mocks.createMarketplaceListingWithOutcome).toHaveBeenCalledWith(expect.objectContaining({ clientOperationId }));
    expect(mocks.scheduleListingPublicationEmails).not.toHaveBeenCalled();
  });

  it("lets fifteen approved sellers sharing a network create listings independently", async () => {
    const { checkRateLimit } = await vi.importActual<typeof import("@/lib/rate-limit")>("@/lib/rate-limit");
    mocks.checkSharedRateLimit.mockImplementation((input) => checkRateLimit({ ...input, key: `shared-network:${input.key}` }));
    const responses = await Promise.all(Array.from({ length: 15 }, (_, index) => {
      mocks.requireApiUser.mockResolvedValueOnce({
        user: { id: `network-seller-${index}`, fullName: "Seller", role: "approved_seller", emailVerified: true },
        unauthorized: null,
      });
      const request = createRequest();
      request.headers.set("x-vercel-forwarded-for", "203.0.113.15");
      return POST(request);
    }));
    expect(responses.map((response) => response.status)).toEqual(Array(15).fill(201));
    expect(mocks.createMarketplaceListingWithOutcome).toHaveBeenCalledTimes(15);
  });

  it("keeps one seller's limit when their network address changes", async () => {
    const { checkRateLimit } = await vi.importActual<typeof import("@/lib/rate-limit")>("@/lib/rate-limit");
    mocks.checkSharedRateLimit.mockImplementation((input) => checkRateLimit({ ...input, key: `rotating-network:${input.key}` }));
    mocks.requireApiUser.mockResolvedValue({
      user: { id: "limited-seller", fullName: "Seller", role: "approved_seller", emailVerified: true },
      unauthorized: null,
    });
    const responses = await Promise.all(Array.from({ length: 11 }, (_, index) => {
      const request = createRequest();
      request.headers.set("x-vercel-forwarded-for", `203.0.113.${index + 1}`);
      return POST(request);
    }));
    expect(responses.filter((response) => response.status === 201)).toHaveLength(10);
    const blocked = responses.find((response) => response.status === 429);
    expect(blocked).toBeDefined();
    expect(Number(blocked?.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(mocks.createMarketplaceListingWithOutcome).toHaveBeenCalledTimes(10);
  });
});
