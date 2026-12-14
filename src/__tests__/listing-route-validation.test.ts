import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  requireMarketplaceVerificationForTrading: vi.fn(),
  canPublishListings: vi.fn(),
  getMarketplaceListingById: vi.fn(),
  updateMarketplaceListingForSeller: vi.fn(),
  renewMarketplaceListing: vi.fn(),
  deleteMarketplaceListingForSeller: vi.fn(),
  fetchUsdIlsMarketRate: vi.fn(),
  getListingPriceValidationError: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
  requireMarketplaceVerificationForTrading: mocks.requireMarketplaceVerificationForTrading,
}));

vi.mock("@/lib/rate-limit", () => ({
  checkSharedRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  canPublishListings: mocks.canPublishListings,
  getMarketplaceListingById: mocks.getMarketplaceListingById,
  updateMarketplaceListingForSeller: mocks.updateMarketplaceListingForSeller,
  renewMarketplaceListing: mocks.renewMarketplaceListing,
  deleteMarketplaceListingForSeller: mocks.deleteMarketplaceListingForSeller,
}));

vi.mock("@/lib/listing-price-validation", () => ({
  fetchUsdIlsMarketRate: mocks.fetchUsdIlsMarketRate,
  getListingPriceValidationError: mocks.getListingPriceValidationError,
}));

import { PATCH } from "@/app/api/alpha-exchange/listings/[listingId]/route";

describe("alpha-exchange listing route validation", () => {
  beforeEach(() => {
    mocks.requireApiUser.mockReset();
    mocks.requireMarketplaceVerificationForTrading.mockReset().mockReturnValue(null);
    mocks.canPublishListings.mockReset();
    mocks.getMarketplaceListingById.mockReset();
    mocks.updateMarketplaceListingForSeller.mockReset();
    mocks.renewMarketplaceListing.mockReset();
    mocks.deleteMarketplaceListingForSeller.mockReset();
    mocks.fetchUsdIlsMarketRate.mockReset();
    mocks.getListingPriceValidationError.mockReset();
    mocks.checkRateLimit.mockReset();

    mocks.requireApiUser.mockResolvedValue({
      user: { id: "seller-1", role: "approved_seller", sellerStatus: "approved_seller", emailVerified: true, verifiedPhone: "", phoneVerifiedAt: "" },
      unauthorized: null,
    });
    mocks.canPublishListings.mockReturnValue(true);
    mocks.checkRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.fetchUsdIlsMarketRate.mockResolvedValue("3.05");
    mocks.getListingPriceValidationError.mockReturnValue(null);
    mocks.updateMarketplaceListingForSeller.mockResolvedValue({ id: "listing-1", status: "active" });
  });

  it("uses stored currency when resuming without sending currency in payload", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1",
      price: "100.00",
      currency: "USD",
      availableAmount: "1000",
      minimumTrade: "100",
      maximumTrade: "1000",
    });

    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH",
      body: JSON.stringify({ status: "active" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });

    expect(response.status).toBe(200);
    expect(mocks.getListingPriceValidationError).toHaveBeenCalledWith(
      expect.objectContaining({ currency: "USD", price: "100.00" }),
    );
  });

  it("rejects maximum trade values above available amount with a clear message", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1",
      price: "3.10",
      currency: "ILS",
      availableAmount: "1000",
      minimumTrade: "100",
      maximumTrade: "1000",
    });

    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH",
      body: JSON.stringify({ maximumTrade: "2000" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });
    const payload = await response.json() as { error?: string };

    expect(response.status).toBe(400);
    expect(payload.error).toBe("Maximum trade must be less than or equal to available amount.");
    expect(mocks.updateMarketplaceListingForSeller).not.toHaveBeenCalled();
  });

  it.each(["75", "199.999999"])("rejects an explicit minimum of %s USDT without saving a partial edit", async minimumTrade => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1", currency: "ILS", price: "3.10", availableAmount: "1000",
      minimumTrade: "500", maximumTrade: "1000",
    });
    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH", body: JSON.stringify({ availableAmount: "1200", minimumTrade }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("200 USDT") });
    expect(mocks.updateMarketplaceListingForSeller).not.toHaveBeenCalled();
  });

  it("validates an omitted full-balance maximum against the replenished amount", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1", price: "1", currency: "USD", availableAmount: "500", minimumTrade: "200", maximumTrade: "500",
      paymentMethod: "Face-to-Face (Meet in Person)",
    });
    const response = await PATCH(new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH", body: JSON.stringify({ availableAmount: "2000", minimumTrade: "700",
        changeReason: "Changed available balance", changeExplanation: "Replenishing inventory" }),
    }), { params: Promise.resolve({ listingId: "listing-1" }) });
    expect(response.status).toBe(200);
    expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalledWith(expect.objectContaining({
      availableAmount: "2000", minimumTrade: "700", maximumTrade: undefined,
    }));
  });

  it("pauses legacy partially sold listings without waiting for market quotes or revalidating bank details", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1", availableAmount: "33709.67742", maximumTrade: "35000",
      minimumTrade: "200", paymentMethod: "Bank Transfer", bankName: "",
    });
    mocks.fetchUsdIlsMarketRate.mockRejectedValue(new Error("Market service unavailable"));
    const response = await PATCH(new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH", body: JSON.stringify({ status: "paused" }),
    }), { params: Promise.resolve({ listingId: "listing-1" }) });
    expect(response.status).toBe(200);
    expect(mocks.fetchUsdIlsMarketRate).not.toHaveBeenCalled();
    expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalledWith({
      listingId: "listing-1", sellerId: "seller-1", actorUserId: "seller-1", status: "paused",
    });
  });

  it.each([{ status: "active" }, { sellerDescription: "Available this evening" }])(
    "permits a status or description update after a legacy partial sale: %j", async (body) => {
      mocks.getMarketplaceListingById.mockResolvedValue({
        id: "listing-1", price: "3.3", currency: "ILS", availableAmount: "2011.285267",
        minimumTrade: "600", maximumTrade: "7,000", paymentMethod: "Face-to-Face (Meet in Person)",
      });
      const response = await PATCH(new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
        method: "PATCH", body: JSON.stringify(body),
      }), { params: Promise.resolve({ listingId: "listing-1" }) });
      expect(response.status).toBe(200);
      expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalled();
    },
  );

  it("saves existing displayed terms after a partial sale without a spurious reason requirement", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1", price: "3.3", currency: "ILS", availableAmount: "2011.285267",
      minimumTrade: "600", maximumTrade: "7,000", paymentMethod: "Face-to-Face (Meet in Person)",
    });
    const response = await PATCH(new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH", body: JSON.stringify({
        availableAmount: "2011.285267", maximumTrade: "2011.285267", minimumTrade: "600",
        price: "3.30", sellerDescription: "Updated payment instructions",
      }),
    }), { params: Promise.resolve({ listingId: "listing-1" }) });
    expect(response.status).toBe(200);
    expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalledWith(expect.objectContaining({
      maximumTrade: "2011.285267", changeReason: undefined,
    }));
  });

  it("accepts all three supported payment methods on a listing", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1",
      price: "3.10",
      currency: "ILS",
      availableAmount: "1000",
      minimumTrade: "100",
      maximumTrade: "1000",
      paymentMethods: ["Bank Transfer"],
      paymentMethod: "Bank Transfer",
      bankName: "Bank Hapoalim",
    });

    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH",
      body: JSON.stringify({
        paymentMethods: ["Bank Transfer", "Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
        bankName: "Bank Hapoalim, Bank Leumi",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });

    expect(response.status).toBe(200);
    expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethods: ["Bank Transfer", "Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
      bankName: "Bank Hapoalim, Bank Leumi",
    }));
  });

  it("forwards every editable seller field in one atomic listing update", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1",
      price: "3.10",
      currency: "ILS",
      availableAmount: "1000",
      minimumTrade: "100",
      maximumTrade: "1000",
      network: "TRC20",
      paymentMethods: ["Face-to-Face (Meet in Person)"],
      paymentMethod: "Face-to-Face (Meet in Person)",
      bankName: undefined,
      sellerDescription: "",
    });

    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH",
      body: JSON.stringify({
        availableAmount: "750",
        price: "3.20",
        currency: "ILS",
        network: "BEP20",
        paymentMethods: ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
        bankName: "Bank Hapoalim",
        minimumTrade: "275",
        maximumTrade: "700",
        sellerDescription: "Fast local settlement.",
        responseTime: "10 min",
        changeReason: "Price updated",
        changeExplanation: "Updated the active listing terms.",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });

    expect(response.status).toBe(200);
    expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalledWith(expect.objectContaining({
      listingId: "listing-1",
      sellerId: "seller-1",
      actorUserId: "seller-1",
      availableAmount: "750",
      price: "3.20",
      currency: "ILS",
      network: "BEP20",
      paymentMethod: "Face-to-Face (Meet in Person)",
      paymentMethods: ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
      bankAccountId: undefined,
      bankName: "Bank Hapoalim",
      minimumTrade: "275",
      maximumTrade: "700",
      sellerDescription: "Fast local settlement.",
      responseTime: "10 min",
      changeReason: "Price updated",
      changeExplanation: "Updated the active listing terms.",
    }));
  });

  it("canonicalizes a legacy three-decimal listing price to the two decimals buyers see", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1",
      price: "3.10",
      currency: "ILS",
      availableAmount: "1000",
      minimumTrade: "100",
      maximumTrade: "1000",
      paymentMethods: ["Face-to-Face (Meet in Person)"],
      paymentMethod: "Face-to-Face (Meet in Person)",
    });

    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH",
      body: JSON.stringify({
        price: "3.263",
        changeReason: "Price updated",
        changeExplanation: "Correct the displayed marketplace price.",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });

    expect(response.status).toBe(200);
    expect(mocks.updateMarketplaceListingForSeller).toHaveBeenCalledWith(expect.objectContaining({
      price: "3.26",
    }));
  });

  it("requires supported banks when cardless ATM is enabled", async () => {
    mocks.getMarketplaceListingById.mockResolvedValue({
      id: "listing-1",
      price: "3.10",
      currency: "ILS",
      availableAmount: "1000",
      minimumTrade: "100",
      maximumTrade: "1000",
      paymentMethods: ["Face-to-Face (Meet in Person)"],
      paymentMethod: "Face-to-Face (Meet in Person)",
      bankName: undefined,
    });

    const request = new NextRequest("http://localhost/api/alpha-exchange/listings/listing-1", {
      method: "PATCH",
      body: JSON.stringify({ paymentMethods: ["Cardless ATM Withdrawal"] }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await PATCH(request, { params: Promise.resolve({ listingId: "listing-1" }) });
    const payload = await response.json() as { error?: string };

    expect(response.status).toBe(400);
    expect(payload.error).toBe("Please choose at least one supported bank before saving the listing.");
    expect(mocks.updateMarketplaceListingForSeller).not.toHaveBeenCalled();
  });
});
