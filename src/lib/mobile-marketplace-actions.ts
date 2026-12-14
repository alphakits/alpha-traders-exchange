import type { MobileBuyerRequestConflict, MobileMarketplaceListing } from "@alpha-traders/contracts";
import { isRequestableMarketplaceListing, MAX_BUYER_ACTIVE_REQUESTS } from "@/lib/requestable-listing";
import type { MarketplaceListing } from "@/types/alpha-exchange";

/** Use the public, unreserved balance on both the listing and the seller profile. */
export function mobileMarketplaceActions(
  listing: MarketplaceListing,
  viewerUserId?: string,
): MobileMarketplaceListing["actions"] {
  const isCurrentUser = viewerUserId === listing.sellerId;
  let buyerRequestConflict: MobileBuyerRequestConflict | undefined;
  if (viewerUserId && !isCurrentUser) {
    if (listing.viewerBuyerRequestId) {
      buyerRequestConflict = { reason: "same_seller", requestId: listing.viewerBuyerRequestId };
    } else if ((listing.viewerBuyerRequestCount ?? 0) >= MAX_BUYER_ACTIVE_REQUESTS) {
      buyerRequestConflict = { reason: "limit" };
    }
  }
  const canBuyNow = !isCurrentUser && !buyerRequestConflict && isRequestableMarketplaceListing(listing);
  return {
    canViewSellerProfile: true,
    buyerRequestConflict,
    canBuyNow,
    canMakeOffer: canBuyNow && listing.currency.trim().toUpperCase() === "ILS",
  };
}
