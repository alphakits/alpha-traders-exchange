// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getMarketplaceListings: vi.fn(),
  getPremiumSellerProfile: vi.fn(),
  requireMobileApiUser: vi.fn(),
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  getMarketplaceListings: mocks.getMarketplaceListings,
  getPremiumSellerProfile: mocks.getPremiumSellerProfile,
}));
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.requireMobileApiUser }));

import { GET } from "@/app/api/mobile/v1/marketplace/listings/[listingId]/seller/route";

function request(listingId = "listing-1", accessToken?: string) {
  return new NextRequest(`https://www.alphatraders.co.il/api/mobile/v1/marketplace/listings/${listingId}/seller`, {
    headers: {
      "accept-language": "en",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      "x-device-id": "550e8400-e29b-41d4-a716-446655440000",
      "x-app-version": "1.0.0",
      "x-platform": "ios",
      "x-request-id": "seller-request-1",
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireMobileApiUser.mockResolvedValue({
    user: { id: "private-seller-id", role: "approved_seller" },
    accessToken: "access",
    unauthorized: null,
  });
  mocks.getMarketplaceListings.mockResolvedValue([
    {
      id: "listing-1",
      sellerId: "private-seller-id",
      currency: "ILS",
      price: "3.10",
      availableAmount: "1000",
      minimumTrade: "420",
      maximumTrade: "1000",
      paymentMethod: "Bank Transfer",
      paymentMethods: ["Bank Transfer"],
      status: "active",
      approvalStatus: "approved",
    },
  ]);
  mocks.getPremiumSellerProfile.mockResolvedValue({
    sellerId: "private-seller-id",
    profile: {
      sellerId: "private-seller-id",
      sellerName: "Verified Seller",
      publicTradingName: "Alpha OTC",
      profilePhotoUrl: "https://cdn.example/seller.webp",
      bio: "Fast, verified settlement.",
      memberSince: "2025-01-01T00:00:00.000Z",
      languages: ["Arabic", "English"],
      preferredNetworks: ["TRC20"],
      country: "Israel",
      onlineStatus: "online",
      availabilityStatus: "available",
      isEmailVerified: true,
      isPhoneVerified: true,
      isOwner: false,
      isFoundingMember: true,
      isFoundingSeller: true,
      isFeaturedSeller: true,
      contact: {
        email: "private@example.test",
        phone: "+972500000000",
      },
    },
    sellerLevel: "gold",
    trustScore: 97.4,
    completedTrades: 82,
    averageRating: 4.9,
    responseTimeMinutes: 4,
    completionRate: 98.5,
    repeatBuyersPercent: 42,
    totalReviews: 1,
    publicVolumeRange: "50K+ USDT",
    badges: ["top_rated", "fast_responder"],
    latestReviews: [
      {
        id: "private-review-id",
        tradeId: "private-trade-id",
        buyerId: "private-buyer-id",
        buyerName: "Legacy Private Buyer",
        rating: 5,
        comment: "Excellent trade.",
        createdAt: "2026-09-01T00:00:00.000Z",
        verifiedPurchase: true,
        sellerResponse: {
          responderUserId: "private-seller-id",
          message: "Thank you.",
          createdAt: "2026-09-01T01:00:00.000Z",
        },
      },
    ],
    ownerTools: {
      auditHistory: [{ private: "audit-secret" }],
    },
  });
});

describe("GET /api/mobile/v1/marketplace/listings/[listingId]/seller", () => {
  it("returns a public seller projection without persistence or contact identifiers", async () => {
    const response = await GET(request(), {
      params: Promise.resolve({ listingId: "listing-1" }),
    });
    const payload = await response.json();
    const serialized = JSON.stringify(payload);

    expect(response.status).toBe(200);
    expect(payload.requestId).toBe("seller-request-1");
    expect(payload.seller).toMatchObject({
      isPhoneVerified: true,
      listingId: "listing-1",
      displayName: "Alpha OTC",
      isCurrentUser: false,
      level: "gold",
      trustScore: 97.4,
      canMakeOffer: true,
      canBuyNow: true,
      latestReviews: [
        {
          buyerDisplayName: expect.stringMatching(/^AT-\d{6,7}$/),
          comment: "Excellent trade.",
          sellerResponse: { message: "Thank you." },
        },
      ],
    });
    for (const value of [
      "private-seller-id",
      "private-review-id",
      "private-trade-id",
      "private-buyer-id",
      "Legacy Private Buyer",
      "private@example.test",
      "+972500000000",
      "audit-secret",
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it.each([
    { sellerActiveTradeCount: 3 },
    { newRequestBlockReason: "trade_limit" },
    { status: "in_trade", availableAmount: "419.999999" },
    { expiresAt: "2000-01-01T00:00:00Z" },
  ])("keeps the profile visible without offering blocked trades (%j)", async state => {
    const [listing] = await mocks.getMarketplaceListings();
    mocks.getMarketplaceListings.mockResolvedValue([{ ...listing, ...state }]);
    const response = await GET(request(), { params: Promise.resolve({ listingId: "listing-1" }) });
    expect(response.status).toBe(200);
    expect((await response.json()).seller).toMatchObject({ canBuyNow: false, canMakeOffer: false });
  });

  it.each([
    { count: 2, id: undefined, conflict: undefined },
    { count: 3, id: "request-1", conflict: { reason: "same_seller", requestId: "request-1" } },
    { count: 3, id: undefined, conflict: { reason: "limit" } },
  ])("uses the buyer's request limits for both profile actions (%o)", async ({ count, id, conflict }) => {
    const [base] = await mocks.getMarketplaceListings();
    mocks.requireMobileApiUser.mockResolvedValue({ user: { id: "buyer-1" } });
    mocks.getMarketplaceListings.mockResolvedValue([{ ...base, viewerBuyerRequestCount: count, viewerBuyerRequestId: id }]);
    const context = { params: Promise.resolve({ listingId: "listing-1" }) };
    const response = await GET(request("listing-1", "token"), context);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const { seller } = await response.json();
    expect(seller).toMatchObject({ canBuyNow: !conflict, canMakeOffer: !conflict });
    expect(seller.buyerRequestConflict).toEqual(conflict);
    const guest = await (await GET(request(), context)).json();
    expect(guest.seller.buyerRequestConflict).toBeUndefined();
    expect(JSON.stringify(guest.seller)).not.toContain("request-1");
  });

  it("disables trade actions for the authenticated seller without exposing their identifier", async () => {
    const response = await GET(request("listing-1", "token"), {
      params: Promise.resolve({ listingId: "listing-1" }),
    });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(response.headers.get("vary")).toContain("Authorization");
    expect(mocks.requireMobileApiUser).toHaveBeenCalledOnce();
    expect(payload.seller).toMatchObject({
      isCurrentUser: true,
      canBuyNow: false,
      canMakeOffer: false,
    });
    expect(JSON.stringify(payload)).not.toContain("private-seller-id");
  });

  it("excludes moderated reviews from the native projection", async () => {
    const current = await mocks.getPremiumSellerProfile();
    mocks.getPremiumSellerProfile.mockResolvedValue({
      ...current,
      latestReviews: [{ ...current.latestReviews[0], hidden: true }],
    });
    const response = await GET(request("listing-1", "token"), {
      params: Promise.resolve({ listingId: "listing-1" }),
    });
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.seller.latestReviews).toEqual([]);
    expect(JSON.stringify(payload)).not.toContain("Excellent trade.");
  });

  it("removes an unsafe seller image URL from the native projection", async () => {
    const current = await mocks.getPremiumSellerProfile();
    mocks.getPremiumSellerProfile.mockResolvedValue({
      ...current,
      profile: {
        ...current.profile,
        profilePhotoUrl: "https://username:password@cdn.example/private.webp",
      },
    });

    const response = await GET(request(), {
      params: Promise.resolve({ listingId: "listing-1" }),
    });
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.seller.profilePhotoUrl).toBe("");
  });

  it("returns a stable not-found response for listings outside the public feed", async () => {
    mocks.getMarketplaceListings.mockResolvedValue([]);

    const response = await GET(request("missing-listing"), {
      params: Promise.resolve({ listingId: "missing-listing" }),
    });
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error.code).toBe("NOT_FOUND");
    expect(mocks.getPremiumSellerProfile).not.toHaveBeenCalled();
  });

  it("rejects malformed listing identifiers before reading marketplace data", async () => {
    const response = await GET(request("bad%2Fid"), {
      params: Promise.resolve({ listingId: "bad/id" }),
    });

    expect(response.status).toBe(400);
    expect(mocks.getMarketplaceListings).not.toHaveBeenCalled();
  });
});
