// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getMarketplaceListings: vi.fn(),
  requireMobileApiUser: vi.fn(),
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  getMarketplaceListings: mocks.getMarketplaceListings,
}));
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.requireMobileApiUser }));

import { GET } from "@/app/api/mobile/v1/marketplace/listings/route";

function request(query = "", accessToken?: string) {
  return new NextRequest(`https://www.alphatraders.co.il/api/mobile/v1/marketplace/listings${query}`, {
    headers: {
      "accept-language": "en",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      "x-device-id": "550e8400-e29b-41d4-a716-446655440000",
      "x-app-version": "1.0.0",
      "x-platform": "android",
      "x-request-id": "market-request-1",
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
      sellerDisplayName: "Verified Seller",
      photos: ["https://cdn.example/listing.webp"],
      displayNumber: 81,
      originalAmount: "15000",
      availableAmount: "12000",
      price: "3.30",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      paymentMethods: ["Bank Transfer"],
      bankAccountId: "private-bank-record",
      bankName: "Bank Hapoalim",
      minimumTrade: "500",
      maximumTrade: "12000",
      notes: "private seller notes",
      sellerDescription: "Fast settlement",
      responseTime: "5 min",
      status: "active",
      approvalStatus: "approved",
      createdAt: "2026-09-06T00:00:00.000Z",
      updatedAt: "2026-09-06T00:00:00.000Z",
      sellerProfile: {
        sellerId: "private-seller-id",
        sellerName: "Verified Seller",
        profilePhotoUrl: "https://cdn.example/seller.webp",
        memberSince: "2026-01-01T00:00:00.000Z",
        languages: ["Arabic"],
        preferredNetworks: ["TRC20"],
        bio: "",
        onlineStatus: "online",
        availabilityStatus: "available",
        isOwner: false,
        isPhoneVerified: true,
        isFoundingSeller: true,
        isFeaturedSeller: true,
        contact: { email: "private@example.test", phone: "+972500000000" },
      },
      sellerReputation: {
        sellerId: "private-seller-id",
        trustScore: 98,
        rating: 4.9,
        completedTrades: 82,
        responseTimeMinutes: 4,
        level: "gold",
      },
    },
    {
      id: "draft-1",
      status: "draft",
      approvalStatus: "pending",
    },
  ]);
});

describe("GET /api/mobile/v1/marketplace/listings", () => {
  it("returns an action-ready public projection without seller contact or persistence identifiers", async () => {
    const response = await GET(request());
    const payload = await response.json();
    const serialized = JSON.stringify(payload);

    expect(response.status).toBe(200);
    expect(response.headers.get("vary")).toBe("Accept-Language, X-App-Version, X-Platform, Authorization");
    expect(payload.requestId).toBe("market-request-1");
    expect(payload.listings).toHaveLength(1);
    expect(payload.total).toBe(1);
    expect(payload.facets).toEqual({
      networks: ["TRC20"],
      currencies: ["ILS"],
      paymentMethods: ["Bank Transfer"],
    });
    expect(payload.pagination).toEqual({ limit: 30, offset: 0, nextOffset: null });
    expect(payload.listings[0]).toMatchObject({
      id: "listing-1",
      seller: {
        displayName: "Verified Seller",
        isCurrentUser: false,
        isPhoneVerified: true,
        trustScore: 98,
        rating: 4.9,
      },
      actions: {
        canViewSellerProfile: true,
        canBuyNow: true,
        canMakeOffer: true,
      },
    });
    for (const value of [
      "private-seller-id",
      "private-bank-record",
      "private seller notes",
      "private@example.test",
      "+972500000000",
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it.each([
    { status: "active", sellerActiveTradeCount: 3, allowed: false },
    { status: "active", newRequestBlockReason: "trade_limit", allowed: false },
    { status: "matched", availableAmount: "499.999999", allowed: false },
    { status: "matched", availableAmount: "500", allowed: true },
    { status: "in_trade", availableAmount: "500.000001", allowed: true },
    { status: "in_trade", newRequestBlockReason: "inventory_reserved", allowed: false },
  ])("uses the unreserved balance and seller capacity on a direct lookup (%j)", async ({ allowed, ...state }) => {
    const [listing] = await mocks.getMarketplaceListings();
    mocks.getMarketplaceListings.mockResolvedValue([{ ...listing, ...state }]);
    const response = await GET(request("?listingId=listing-1"));
    const { listings } = await response.json();
    expect(listings).toHaveLength(1);
    expect(listings[0].actions).toEqual({ canViewSellerProfile: true, canBuyNow: allowed, canMakeOffer: allowed });
    expect(listings[0]).not.toHaveProperty("sellerActiveTradeCount");
    expect(listings[0]).not.toHaveProperty("newRequestBlockReason");
  });

  it("keeps other methods usable when the remaining ATM stock cannot cover a cash step", async () => {
    const [listing] = await mocks.getMarketplaceListings();
    const atm = "Cardless ATM Withdrawal";
    const terms = { ...listing, price: "3.10", minimumTrade: "420", availableAmount: "420", paymentMethod: atm };
    mocks.getMarketplaceListings.mockResolvedValue([
      { ...terms, id: "atm", paymentMethods: [atm] },
      { ...terms, id: "mixed", paymentMethods: [atm, "Bank Transfer"] },
    ]);
    const { listings } = await (await GET(request())).json();
    expect(listings).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "atm", actions: expect.objectContaining({ canBuyNow: false, canMakeOffer: false }) }),
      expect.objectContaining({ id: "mixed", actions: expect.objectContaining({ canBuyNow: true, canMakeOffer: true }) }),
    ]));
  });

  it.each([
    { count: 0, id: undefined, conflict: undefined },
    { count: 2, id: undefined, conflict: undefined },
    { count: 1, id: "request-1", conflict: { reason: "same_seller", requestId: "request-1" } },
    { count: 3, id: "request-1", conflict: { reason: "same_seller", requestId: "request-1" } },
    { count: 3, id: undefined, conflict: { reason: "limit" } },
    { count: 4, id: undefined, conflict: { reason: "limit" } },
  ])("enforces buyer capacity across all listings from a seller for %o", async ({ count, id, conflict }) => {
    const [base] = await mocks.getMarketplaceListings();
    mocks.requireMobileApiUser.mockResolvedValue({ user: { id: "buyer-1" } });
    mocks.getMarketplaceListings.mockResolvedValue(["listing-1", "listing-2"].map(listingId => ({
      ...base, id: listingId, viewerBuyerRequestCount: count, viewerBuyerRequestId: id,
    })));
    const response = await GET(request("", "token"));
    const { listings } = await response.json();
    expect(mocks.getMarketplaceListings).toHaveBeenLastCalledWith(undefined, undefined, "buyer-1");
    expect(listings).toHaveLength(2);
    for (const row of listings) {
      expect(row.actions).toMatchObject({ canBuyNow: !conflict, canMakeOffer: !conflict, canViewSellerProfile: true });
      expect(row.actions.buyerRequestConflict).toEqual(conflict);
      expect(row).not.toHaveProperty("viewerBuyerRequestCount");
      expect(row).not.toHaveProperty("viewerBuyerRequestId");
    }
    const guest = await (await GET(request())).json();
    expect(guest.listings[0].actions).toEqual({ canBuyNow: true, canMakeOffer: true, canViewSellerProfile: true });
    expect(JSON.stringify(guest.listings)).not.toContain("request-1");
  });

  it("personalizes own-listing actions only after validating an optional device session", async () => {
    const response = await GET(request("", "token"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(mocks.requireMobileApiUser).toHaveBeenCalledOnce();
    expect(payload.listings[0]).toMatchObject({
      seller: { isCurrentUser: true },
      actions: { canBuyNow: false, canMakeOffer: false },
    });
  });

  it("returns only absolute credential-free HTTPS listing media", async () => {
    const [listing] = await mocks.getMarketplaceListings();
    mocks.getMarketplaceListings.mockResolvedValue([{
      ...listing,
      photos: [
        "https://cdn.example/listing.webp",
        "http://cdn.example/insecure.webp",
        "data:image/png;base64,AAAA",
        "https://username:password@cdn.example/private.webp",
      ],
      sellerProfile: {
        ...listing.sellerProfile,
        profilePhotoUrl: "http://cdn.example/avatar.webp",
      },
    }]);

    const response = await GET(request());
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.listings[0].photos).toEqual(["https://cdn.example/listing.webp"]);
    expect(payload.listings[0].seller.profilePhotoUrl).toBe("");
  });

  it("returns a bounded page and rejects invalid pagination", async () => {
    const valid = await GET(request("?limit=1&offset=1"));
    expect(valid.status).toBe(200);
    await expect(valid.json()).resolves.toMatchObject({
      listings: [],
      total: 1,
      pagination: { limit: 1, offset: 1, nextOffset: null },
    });

    mocks.getMarketplaceListings.mockClear();
    const invalid = await GET(request("?limit=500&offset=0"));
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(mocks.getMarketplaceListings).not.toHaveBeenCalled();
  });

  it("supports a safe exact-listing lookup for direct trade deep links", async () => {
    const response = await GET(request("?listingId=listing-1&limit=1&offset=0"));
    await expect(response.json()).resolves.toMatchObject({
      listings: [{ id: "listing-1" }],
      total: 1,
      pagination: { limit: 1, offset: 0, nextOffset: null },
    });

    mocks.getMarketplaceListings.mockClear();
    const invalid = await GET(request("?listingId=bad%2Flisting&limit=1"));
    expect(invalid.status).toBe(400);
    expect(mocks.getMarketplaceListings).not.toHaveBeenCalled();
  });

  it("filters before pagination, returns stable facets, and sorts numeric prices", async () => {
    const sourceListings = await mocks.getMarketplaceListings();
    const first = sourceListings[0];
    mocks.getMarketplaceListings.mockResolvedValue([
      first,
      {
        ...first,
        id: "listing-2",
        displayNumber: 82,
        price: "3.10",
        network: "ERC20",
        paymentMethod: "Cash Deposit",
        paymentMethods: ["Cash Deposit"],
        sellerDisplayName: "Second Seller",
        sellerProfile: {
          ...first.sellerProfile,
          onlineStatus: "offline",
          isFeaturedSeller: false,
        },
        sellerReputation: {
          ...first.sellerReputation,
          trustScore: 80,
          rating: 4.2,
        },
      },
    ]);

    const sorted = await GET(request("?sort=price-asc"));
    const sortedPayload = await sorted.json();
    expect(sortedPayload.listings.map((listing: { id: string }) => listing.id)).toEqual(["listing-2", "listing-1"]);
    expect(sortedPayload.facets).toEqual({
      networks: ["ERC20", "TRC20"],
      currencies: ["ILS"],
      paymentMethods: ["Bank Transfer", "Cash Deposit"],
    });

    const filtered = await GET(request("?network=ERC20&online=1&sort=trust-desc"));
    await expect(filtered.json()).resolves.toMatchObject({
      listings: [],
      total: 0,
      facets: { networks: ["ERC20", "TRC20"] },
      pagination: { offset: 0, nextOffset: null },
    });
  });

  it.each(["", "?sort=trust-desc"])("prioritizes rank, completed trades, then trust before pagination (%s)", async (query) => {
    const [base] = await mocks.getMarketplaceListings();
    const sellers = [
      { id: "bronze-featured", level: "bronze", completedTrades: 1, trustScore: 100, featured: true },
      { id: "bronze-more-trades", level: "bronze", completedTrades: 100, trustScore: 20 },
      { id: "bronze-more-trust", level: "bronze", completedTrades: 100, trustScore: 90 },
      { id: "silver", level: "silver", completedTrades: 2, trustScore: 10 },
      { id: "gold", level: "gold", completedTrades: 1, trustScore: 5 },
      { id: "diamond", level: "diamond", completedTrades: 0, trustScore: 0 },
      { id: "elite", level: "elite", completedTrades: 0, trustScore: 0 },
    ];
    mocks.getMarketplaceListings.mockResolvedValue(sellers.map((seller) => ({
      ...base,
      id: seller.id,
      sellerProfile: {
        ...base.sellerProfile,
        isFeaturedSeller: Boolean(seller.featured),
        isOwner: Boolean(seller.featured),
      },
      sellerReputation: { ...base.sellerReputation, ...seller },
    })));

    const response = await GET(request(query));
    const payload = await response.json();
    expect(payload.listings.map((listing: { id: string }) => listing.id)).toEqual([
      "elite", "diamond", "gold", "silver", "bronze-more-trust", "bronze-more-trades", "bronze-featured",
    ]);

    const page = await GET(request(`${query || "?sort=trust-desc"}&limit=2&offset=3`));
    const pagePayload = await page.json();
    expect(pagePayload.listings.map((listing: { id: string }) => listing.id)).toEqual([
      "silver", "bronze-more-trust",
    ]);
  });

  it("keeps fully tied sellers in a stable order across feed refreshes", async () => {
    const [base] = await mocks.getMarketplaceListings();
    const listings = ["listing-c", "listing-a", "listing-b"].map((id) => ({ ...base, id }));
    mocks.getMarketplaceListings.mockResolvedValue(listings);
    const first = await (await GET(request())).json();
    mocks.getMarketplaceListings.mockResolvedValue([...listings].reverse());
    const refreshed = await (await GET(request())).json();

    expect(first.listings.map((listing: { id: string }) => listing.id)).toEqual(["listing-a", "listing-b", "listing-c"]);
    expect(refreshed.listings.map((listing: { id: string }) => listing.id)).toEqual(first.listings.map((listing: { id: string }) => listing.id));
  });

  it.each([
    "?network=unknown",
    "?currency=1",
    "?online=yes",
    "?sort=random",
    `?payment=${encodeURIComponent("x".repeat(81))}`,
  ])("rejects invalid filter query %s before reading listings", async (query) => {
    mocks.getMarketplaceListings.mockClear();

    const response = await GET(request(query));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(mocks.getMarketplaceListings).not.toHaveBeenCalled();
  });
});
