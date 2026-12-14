import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  scheduleListingPublicationEmails: vi.fn(),
  requireApiUser: vi.fn(), canPublishListings: vi.fn(), createMarketplaceListingWithOutcome: vi.fn(),
  getMarketplaceListingById: vi.fn(), updateMarketplaceListingForSeller: vi.fn(),
  renewMarketplaceListing: vi.fn(), deleteMarketplaceListingForSeller: vi.fn(),
  checkSharedRateLimit: vi.fn(),
}));
vi.mock("@/lib/marketplace-email-events", () => ({
  scheduleListingPublicationEmails: mocks.scheduleListingPublicationEmails,
}));

vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
  requireMarketplaceVerificationForTrading: () => null,
  requirePhoneVerificationForTrading: () => null,
}));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: vi.fn(async () => null) }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  canPublishListings: mocks.canPublishListings,
  createMarketplaceListingWithOutcome: mocks.createMarketplaceListingWithOutcome,
  getMarketplaceListings: vi.fn(),
  getMarketplaceListingById: mocks.getMarketplaceListingById,
  updateMarketplaceListingForSeller: mocks.updateMarketplaceListingForSeller,
  renewMarketplaceListing: mocks.renewMarketplaceListing,
  deleteMarketplaceListingForSeller: mocks.deleteMarketplaceListingForSeller,
}));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.checkSharedRateLimit }));
vi.mock("@/lib/listing-price-validation", () => ({
  fetchUsdIlsMarketRate: vi.fn(async () => 4), getListingPriceValidationError: () => null,
}));

import { POST } from "@/app/api/alpha-exchange/listings/route";
import { PATCH, DELETE } from "@/app/api/alpha-exchange/listings/[listingId]/route";

type Method = "POST" | "PATCH" | "DELETE";
const methods = ["POST", "PATCH", "DELETE"] as const;
const context = () => ({ params: Promise.resolve({ listingId: "listing-own" }) });
function request(method: Method, expectedUserId?: string) {
  const body = method === "POST" ? {
    availableAmount: "1000", price: "3.30", currency: "ILS", network: "TRC20",
    paymentMethods: ["Face-to-Face (Meet in Person)"], minimumTrade: "100", maximumTrade: "1000",
    acceptedCommissionPolicy: true,
  } : method === "PATCH" ? { status: "paused" } : {
    changeReason: "Personal reason", changeExplanation: "No longer available today",
  };
  return new NextRequest(`http://localhost/api/alpha-exchange/listings${method === "POST" ? "" : "/listing-own"}`, {
    method, body: JSON.stringify(body), headers: {
      "Content-Type": "application/json", ...(expectedUserId ? { "x-alpha-expected-user-id": expectedUserId } : {}),
    },
  });
}
function call(method: Method, expectedUserId?: string) {
  const incoming = request(method, expectedUserId);
  return method === "POST" ? POST(incoming) : method === "PATCH" ? PATCH(incoming, context()) : DELETE(incoming, context());
}
function mutation(method: Method) {
  return method === "POST" ? mocks.createMarketplaceListingWithOutcome : method === "PATCH" ? mocks.updateMarketplaceListingForSeller : mocks.deleteMarketplaceListingForSeller;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireApiUser.mockResolvedValue({ user: { id: "seller-current", fullName: "Fixture seller", role: "approved_seller" }, unauthorized: null });
  mocks.canPublishListings.mockReturnValue(true);
  mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.createMarketplaceListingWithOutcome.mockResolvedValue({ listing: { id: "listing-new", sellerId: "seller-current", status: "active", approvalStatus: "approved" }, created: true });
  mocks.updateMarketplaceListingForSeller.mockResolvedValue({ id: "listing-own", sellerId: "seller-current", status: "paused" });
  mocks.deleteMarketplaceListingForSeller.mockResolvedValue(undefined);
});

describe("seller listing account-intent boundary", () => {
  it.each(methods)("rejects delayed %s from the previous account before reads or mutations", async method => {
    const result = await call(method, "seller-previous");
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ error: "Account changed. Please retry." });
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(result.headers.get("Vary")).toBe("Cookie");
    expect(mocks.getMarketplaceListingById).not.toHaveBeenCalled();
    expect(mocks.canPublishListings).not.toHaveBeenCalled();
    expect(mocks.checkSharedRateLimit).not.toHaveBeenCalled();
    expect(mutation(method)).not.toHaveBeenCalled();
  });

  it.each(methods)("accepts matching account intent for %s using the authenticated session", async method => {
    expect((await call(method, "seller-current")).status).toBe(method === "POST" ? 201 : 200);
    expect(mutation(method)).toHaveBeenCalledWith(expect.objectContaining({ sellerId: "seller-current", actorUserId: "seller-current" }));
  });

  it.each(methods)("preserves existing clients without an intent header for %s", async method => {
    expect((await call(method)).status).toBe(method === "POST" ? 201 : 200);
    expect(mutation(method)).toHaveBeenCalledWith(expect.objectContaining({ sellerId: "seller-current", actorUserId: "seller-current" }));
  });

  it.each(methods)("never uses a %s intent header to authenticate a session", async method => {
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await call(method, "seller-current")).status).toBe(401);
    expect(mutation(method)).not.toHaveBeenCalled();
  });
});
