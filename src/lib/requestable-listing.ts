import { canonicalizeTradeAmount, getCardlessCashAmountOptions, getPurchaseMinimumTrade, normalizeListingPrice } from "@alpha-traders/contracts";
import { isCardlessAtmPaymentMethod, resolveListingPaymentMethods } from "@/lib/marketplace-payment-methods";
import { subtractTradeAmounts } from "@/lib/trade-amount";
import type { MarketplaceListing, PurchaseRequest } from "@/types/alpha-exchange";

export const MAX_SELLER_ACTIVE_TRADES = 3;

export function isDemandReservedTrade(trade: PurchaseRequest) {
  return ["accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"].includes(trade.status)
    || (trade.status === "pending" && Boolean(trade.usdtDemandId));
}

/** A pending Buy Request match already owns its own slot and quantity. */
export function sellerTradeCapacity(
  requests: readonly PurchaseRequest[], sellerId: string, listingId: string, availableAmount: string, excludingRequestId?: string,
) {
  let activeCount = 0;
  let remaining = availableAmount;
  for (const trade of requests) {
    if (trade.sellerId !== sellerId || trade.id === excludingRequestId || !isDemandReservedTrade(trade)) continue;
    activeCount++;
    if (trade.listingId === listingId) remaining = subtractTradeAmounts(remaining, trade.usdtAmount) ?? "0";
  }
  return { atLimit: activeCount >= MAX_SELLER_ACTIVE_TRADES, remaining };
}

/** Mixed listings retain the seller's floor. ATM-only stock must fit an exact cash step. */
export function minimumRequestableListingAmount(listing: MarketplaceListing) {
  const methods = resolveListingPaymentMethods(listing.paymentMethods, listing.paymentMethod);
  const atmOnly = methods.length > 0 && methods.every(isCardlessAtmPaymentMethod);
  const minimum = getPurchaseMinimumTrade(listing.minimumTrade);
  if (!atmOnly) return minimum;
  const [first] = getCardlessCashAmountOptions(normalizeListingPrice(listing.price) ?? "", listing.minimumTrade,
    listing.maximumTrade || listing.availableAmount, true, true);
  return first ? Number(first.usdtAmount) : Number.POSITIVE_INFINITY;
}

/** Count listings that can take another request, including a partially reserved listing. */
export function isRequestableMarketplaceListing(
  listing: MarketplaceListing,
  availableAmount = listing.availableAmount,
  now = Date.now(),
) {
  if (!["active", "matched", "in_trade"].includes(listing.status)
    || (listing.approvalStatus !== undefined && listing.approvalStatus !== "approved")
    || listing.newRequestBlockReason || (listing.sellerActiveTradeCount ?? 0) >= MAX_SELLER_ACTIVE_TRADES) return false;
  const available = Number(canonicalizeTradeAmount(availableAmount));
  const maximum = Number(canonicalizeTradeAmount(listing.maximumTrade || listing.availableAmount));
  const minimum = minimumRequestableListingAmount(listing);
  if (!Number.isFinite(available) || available <= 0 || !Number.isFinite(maximum) || maximum <= 0
    || Math.min(available, maximum) < minimum) return false;
  if (listing.expiresAt) {
    const expiry = Date.parse(listing.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= now) return false;
  }
  return true;
}
