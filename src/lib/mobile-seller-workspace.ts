import { effectiveListingMinimum, type MobileSellerListing, type MobileSellerListingDetail } from "@alpha-traders/contracts";
import type { MarketplaceListing } from "@/types/alpha-exchange";
import { mobileMarketplaceAccessError } from "@/lib/mobile-api";
import { listingMaximumForAvailableAmount, tradeListingMaximum } from "@/lib/listing-trade-limits";
import { isRequestableMarketplaceListing } from "@/lib/requestable-listing";

export function canResumeMobileSellerListing(listing: MarketplaceListing) {
  return listing.status === "paused" && isRequestableMarketplaceListing({ ...listing, status: "active" });
}

export function toMobileSellerListing(listing: MarketplaceListing): MobileSellerListing {
  const historical = ["completed", "cancelled", "closed"].includes(listing.status);
  return {
    id: listing.id,
    displayNumber: listing.displayNumber,
    availableAmount: listing.availableAmount,
    price: listing.price,
    currency: listing.currency,
    network: listing.network,
    paymentMethods: [...listing.paymentMethods],
    minimumTrade: historical ? listing.minimumTrade : effectiveListingMinimum(listing.minimumTrade) ?? listing.minimumTrade,
    maximumTrade: historical ? listingMaximumForAvailableAmount(listing) : tradeListingMaximum(listing) ?? "0",
    status: listing.status,
    approvalStatus: listing.approvalStatus,
    expiresAt: listing.expiresAt,
    updatedAt: listing.updatedAt,
    actions: {
      canPause: listing.status === "active",
      canResume: canResumeMobileSellerListing(listing),
    },
  };
}

export function toMobileSellerListingDetail(listing: MarketplaceListing): MobileSellerListingDetail {
  return {
    ...toMobileSellerListing(listing),
    photos: [...listing.photos],
    bankAccountId: listing.bankAccountId,
    bankName: listing.bankName,
    sellerDescription: listing.sellerDescription,
    notes: listing.notes ?? "",
    responseTime: listing.responseTime,
    createdAt: listing.createdAt,
  };
}

export function isIdempotentSellerListingStatus(
  listing: MarketplaceListing,
  status: "active" | "paused",
) {
  return listing.status === status;
}

export function sellerListingMutationError(error: unknown) {
  const access = mobileMarketplaceAccessError(error);
  if (access) return access;
  const message = error instanceof Error ? error.message : "";
  if (/not found|only your own listings/i.test(message)) {
    return { code: "NOT_FOUND" as const, status: 404 };
  }
  if (
    /locked|no longer editable|pending approval|pending commission|outstanding commission|remain hidden|restricted|only switch|changed while/i.test(message)
    || /(?:minimum trade|maximum trade|available amount) must|no amount fits these trade limits|expired listings must be renewed/i.test(message)
  ) {
    return { code: "LISTING_ACTION_NOT_ALLOWED" as const, status: 409 };
  }
  return { code: "SERVICE_UNAVAILABLE" as const, status: 503 };
}
