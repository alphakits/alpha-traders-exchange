import { isCompletedTradeCorrectionAudit } from "@/lib/completed-trade-correction-audit";
import { CorrectionConflictError } from "@/lib/completed-trade-correction-errors";
import { listingMaximumAfterAmountEdit, listingMaximumForAvailableAmount } from "@/lib/listing-trade-limits";
import { minimumRequestableListingAmount } from "@/lib/requestable-listing";
import { canonicalizeNonNegativeTradeAmount } from "@/lib/trade-amount";
import { isDemandReservedTrade } from "@/lib/usdt-demand-policy";
import type { AlphaExchangeDb, MarketplaceListing, PurchaseRequest } from "@/types/alpha-exchange";

const MICRO = BigInt(1_000_000);
export function quantityMicros(value: string) {
  const valid = canonicalizeNonNegativeTradeAmount(value);
  if (valid === null) throw new CorrectionConflictError("The recorded USDT quantity is invalid.");
  const [whole, fraction = ""] = valid.split(".");
  return BigInt(whole) * MICRO + BigInt(fraction.padEnd(6, "0"));
}
export function fromQuantityMicros(n: bigint) {
  if (n < BigInt(0)) throw new CorrectionConflictError("The corrected inventory would be negative.");
  const fraction = (n % MICRO).toString().padStart(6, "0").replace(/0+$/, "");
  return (n / MICRO).toString() + (fraction ? "." + fraction : "");
}

/** Only undo pauses known to be a result of settlement inventory, never an owner's publication choice. */
function hasAutomaticInventoryPause(db: AlphaExchangeDb, listingId: string) {
  const transitions = db.auditLogs.filter(a => {
    if (a.listingId !== listingId) return false;
    if (["listing_paused", "listing_resumed", "listing_reopened", "listing_closed", "listing_completed", "listing_removed", "listing_expired", "listing_cancelled"].includes(a.action)) return true;
    if (!isCompletedTradeCorrectionAudit(a)) return false;
    const change = (a.newValue as { summary?: { before?: { listingStatus?: string }; after?: { listingStatus?: string } } }).summary;
    return Boolean(change?.after?.listingStatus && change.after.listingStatus !== change.before?.listingStatus);
  }).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const latest = transitions[0];
  if (!latest) return false;
  if (latest.action === "listing_paused") return !!latest.purchaseRequestId && !!latest.details?.includes("remainder is below");
  if (!isCompletedTradeCorrectionAudit(latest)) return false;
  const change = (latest.newValue as { summary: { after: { listingStatus: string } } }).summary;
  return change.after.listingStatus === "paused";
}

/** Apply the difference once. A later absolute stock count owns the present balance. */
export function correctCompletedInventory(db: AlphaExchangeDb, request: PurchaseRequest, listing: MarketplaceListing | undefined,
  sold: string, recordedAt: string) {
  const delta = quantityMicros(request.usdtAmount) - quantityMicros(sold);
  if (!listing || delta === BigInt(0)) return;
  const completion = request.completedAt ?? request.completionReceipt?.completedAt;
  if (!completion) throw new CorrectionConflictError("A recorded completion time is required to reconcile listing inventory.");
  const wasRecounted = db.auditLogs.some(a => a.listingId === listing.id && a.action === "listing_edited"
    && Date.parse(a.createdAt) > Date.parse(completion) && typeof a.newValue === "object" && a.newValue !== null
    && Object.hasOwn(a.newValue, "availableAmount"));
  if (wasRecounted) return;
  const corrected = quantityMicros(listing.availableAmount) + delta;
  const reserved = db.purchaseRequests.filter(r => r.listingId === listing.id && r.id !== request.id && isDemandReservedTrade(r))
    .reduce((sum, r) => sum + quantityMicros(r.usdtAmount), BigInt(0));
  if (corrected < reserved) throw new CorrectionConflictError("The larger sale exceeds unreserved inventory on this listing.");
  const available = fromQuantityMicros(corrected);
  if (corrected > quantityMicros(listing.originalAmount)) throw new CorrectionConflictError("Restoring this amount would exceed the recorded listing inventory.");
  const maximum = listingMaximumAfterAmountEdit(listing, available);
  listing.maximumTrade = corrected === BigInt(0) ? "0" : listingMaximumForAvailableAmount({ availableAmount: available, maximumTrade: maximum });
  listing.availableAmount = available;
  listing.updatedAt = recordedAt;
  // Closed, withdrawn, paused and expired listings retain their owner's publication decision.
  const automaticallyPaused = listing.status === "paused" && hasAutomaticInventoryPause(db, listing.id);
  if (!automaticallyPaused && !["completed", "active", "in_trade", "matched"].includes(listing.status)) return;
  if (corrected === BigInt(0)) {
    listing.status = "completed";
    listing.completedAt = listing.completedAt ?? recordedAt;
  } else if (listing.status === "completed" || listing.status === "active" || automaticallyPaused) {
    delete listing.completedAt;
    if (listing.expiresAt && Date.parse(listing.expiresAt) <= Date.parse(recordedAt)) {
      listing.status = "expired";
      listing.expiredAt ??= recordedAt;
    } else {
      listing.status = Number(available) < minimumRequestableListingAmount(listing) ? "paused" : "active";
    }
  }
}
