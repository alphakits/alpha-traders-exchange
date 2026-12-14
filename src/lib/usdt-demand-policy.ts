import { getBuyerRequestConflict, isDemandReservedTrade, MAX_BUYER_ACTIVE_REQUESTS, MAX_SELLER_ACTIVE_TRADES } from "@/lib/requestable-listing";
import { isTradeAmountLessThan, subtractTradeAmounts, listingAmountIssue } from "@/lib/trade-amount";
import { z } from "zod";
import { MINIMUM_LISTING_USDT, isSellerCounterPrice, calculateTradePaymentTotal, canonicalizeTradeAmount, getIlsReferencePriceBounds, parseCardlessCashAmount } from "@alpha-traders/contracts";
import type { AlphaExchangeDb, AlphaExchangeUser, MarketplaceListing, PurchaseRequest } from "@/types/alpha-exchange";
import type { DemandTerms, UsdtDemand } from "@/types/usdt-demand";
import type { MarketSnapshot } from "@/types/market";
import { isFxReferenceUsable } from "@/lib/fx-reference-policy";
import { hasAdultConfirmation } from "@/lib/age-eligibility";
import { needsMarketplacePhoneVerification, needsMarketplaceWhatsAppVerification } from "@/lib/phone-verification";
import { hasRole } from "@/lib/roles";
import { hasSellerOperationalAccess } from "@/lib/seller-approval-verification";
import { isWisePaymentsEnabled } from "@/lib/wise-payments-capability";
import { getReviewedWiseAccount } from "@/lib/wise-store-policy";

export const DEMAND_TTL_MS = 12 * 60 * 60 * 1000;
export const DEMAND_PUBLICATION_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DEMAND_PUBLICATION_LIMIT = 2;
export const DEMAND_COOLDOWN_MS = 5 * 60 * 1000;
/** Legacy rows may store a 24-hour expiry. Terms/response edits are not a new
 * publication and cannot restart the current twelve-hour lifetime. */
export function demandExpiresAtMs(demand: UsdtDemand) {
  const publicationTimes = demand.history.filter(h => ["created", "renewed"].includes(h.action))
    .map(h => Date.parse(h.at)).filter(Number.isFinite);
  const publishedAt = publicationTimes.length ? Math.max(...publicationTimes) : Date.parse(demand.createdAt);
  const storedExpiry = Date.parse(demand.expiresAt);
  return Number.isFinite(publishedAt) && Number.isFinite(storedExpiry)
    ? Math.min(storedExpiry, publishedAt + DEMAND_TTL_MS) : 0;
}
/** Preserve the acceptance lock for rows reopened by the previous policy. */
export function demandAcceptedMatch(demand: UsdtDemand) {
  const matched = demand.history.findLast(h => h.action === "matched");
  if (demand.state !== "matched" && !matched) return null;
  return { purchaseRequestId: demand.purchaseRequestId ?? matched?.purchaseRequestId,
    offerId: demand.acceptedOfferId ?? matched?.offerId };
}
export class DemandError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); this.name = "DemandError"; }
}
const demandPriceSchema = z.string().regex(/^\d{1,4}(?:\.\d{1,2})?$/).refine(v => Number(v) > 0).transform(v => Number(v).toFixed(2));
export const demandTermsSchema = z.object({
  currency: z.enum(["ILS", "USD"]).optional(),
  bankTransferProvider: z.enum(["israeli_bank", "wise"]).optional(),
  amount: z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/).refine(v => Number(v) > 0).transform(v => canonicalizeTradeAmount(v)!),
  price: demandPriceSchema,
  network: z.enum(["TRC20", "BEP20", "ERC20", "SOL"]),
  paymentMethod: z.enum(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"]),
  city: z.string().trim().max(80).regex(/^[\p{L}\p{M}\s.,'’\-]*$/u).default(""),
}).strict().refine(v => v.paymentMethod !== "Face-to-Face (Meet in Person)" || (v.city.length >= 2 && /\p{L}/u.test(v.city)), "Enter the meeting city.")
  .refine(v => v.bankTransferProvider === "wise"
    ? v.paymentMethod === "Bank Transfer" && v.currency === "USD"
    : v.currency !== "USD", "Wise bank transfers require an explicit USD price and currency.")
  .transform(v => {
    const { currency, bankTransferProvider, ...legacy } = v;
    return { ...legacy, city: v.paymentMethod === "Face-to-Face (Meet in Person)" ? v.city : "",
      ...(bankTransferProvider === "wise" ? { currency: currency as "USD", bankTransferProvider } : {}) };
  });
export const demandCreateSchema = z.object({ terms: demandTermsSchema, operationId: z.string().uuid() }).strict();
export const demandChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("cancel"), revision: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("edit"), revision: z.number().int().positive(), terms: demandTermsSchema }).strict(),
  z.object({ action: z.literal("renew"), revision: z.number().int().positive(), terms: demandTermsSchema }).strict(),
]);
export const demandOfferSchema = z.object({ revision: z.number().int().positive(), listingId: z.string().min(1).max(100), price: demandPriceSchema, operationId: z.string().uuid() }).strict();
const demandMatchBindingSchema = z.object({
  usdtDemandId: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/),
  usdtDemandOfferId: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/),
  usdtDemandRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
/** Any supplied request binding commits this command to the demand flow.
 * Invalid/partial bindings must never fall back to a listing-price purchase. */
export function parseDemandMatchBinding(input: unknown) {
  const parsed = demandMatchBindingSchema.safeParse(input);
  if (!parsed.success) throw new DemandError("INVALID_DEMAND_MATCH", "Refresh the buy request and select a current seller response.", 400);
  return parsed.data;
}
export function demandEnabled() { return process.env.ALPHA_USDT_REQUESTS_ENABLED === "1"; }
export function assertDemandEnabled() {
  if (!demandEnabled()) throw new DemandError("FEATURE_UNAVAILABLE", "USDT requests are unavailable.", 404);
}
export function assertDemandActor(user: AlphaExchangeUser | undefined): asserts user is AlphaExchangeUser {
  if (!user || user.disabled || !user.emailVerified || needsMarketplacePhoneVerification(user) || !hasAdultConfirmation(user)
    || !(hasRole(user, "buyer") || hasSellerOperationalAccess(user))) {
    throw new DemandError("ACCESS_DENIED", "An email-confirmed adult exchange account is required.", 403);
  }
}
export function canRespond(db: AlphaExchangeDb, seller: AlphaExchangeUser | undefined, requesterId: string) {
  try { assertDemandActor(seller); } catch { return false; }
  const buyer = db.users.find(u => u.id === requesterId);
  try { assertDemandActor(buyer); } catch { return false; }
  if (needsMarketplaceWhatsAppVerification(seller) || needsMarketplaceWhatsAppVerification(buyer)) return false;
  return seller.id !== requesterId && hasSellerOperationalAccess(seller) && !seller.isProfileHidden
    && seller.availabilityStatus !== "vacation"
    && !seller.blockedUserIds?.includes(requesterId) && !buyer.blockedUserIds?.includes(seller.id)
    && !(db.marketplaceEnforcementRecords ?? []).some(r => r.sellerId === seller.id && r.status === "active");
}
export function demandReference(market: MarketSnapshot, now = Date.now()) {
  if (!isFxReferenceUsable(market, now)) return null;
  const bounds = getIlsReferencePriceBounds(market.pairs.usdtIls.price);
  return bounds ? { price: String(market.pairs.usdtIls.price), minimum: bounds.minimumPrice, maximum: bounds.maximumPrice, quotedAt: market.pairs.usdtIls.quotedAt, validUntil: market.pairs.usdtIls.validUntil } : null;
}
export function assertDemandPrice(price: string, market: MarketSnapshot, now = Date.now(), terms?: Pick<DemandTerms, "currency" | "bankTransferProvider" | "paymentMethod">) {
  if (terms?.bankTransferProvider === "wise" || terms?.currency === "USD") {
    if (!isWisePaymentsEnabled()) throw new DemandError("WISE_UNAVAILABLE", "Wise USD transfers are unavailable.", 404);
    if (terms.bankTransferProvider !== "wise" || terms.currency !== "USD" || terms.paymentMethod !== "Bank Transfer") {
      throw new DemandError("TERMS_CHANGED", "Wise requires Bank Transfer with an explicit USD price.");
    }
    const result = demandPriceSchema.safeParse(price);
    if (!result.success) throw new DemandError("USD_PRICE_INVALID", "Enter a positive USD price with up to two decimal places.");
    // This is an explicitly negotiated USD price, not a fabricated USDT/USD quote.
    return result.data;
  }
  const reference = demandReference(market, now);
  if (!reference) throw new DemandError("QUOTE_UNAVAILABLE", "A fresh USD/ILS reference is required. Please try again shortly.");
  const result = demandPriceSchema.safeParse(price);
  if (!result.success || Number(result.data) < Number(reference.minimum) || Number(result.data) > Number(reference.maximum)) throw new DemandError("PRICE_OUTSIDE_BAND", `Price must be between ₪${reference.minimum} and ₪${reference.maximum}.`);
  return result.data;
}
function meetsDemandMinimum(amount: string) {
  return isTradeAmountLessThan(amount, String(MINIMUM_LISTING_USDT)) === false;
}
export function assertDemandTerms(terms: DemandTerms, market: MarketSnapshot, now = Date.now()) {
  if (!meetsDemandMinimum(terms.amount)) {
    throw new DemandError("MINIMUM_REQUEST_AMOUNT", `Request at least ${MINIMUM_LISTING_USDT} USDT.`, 400);
  }
  assertDemandPrice(terms.price, market, now, terms);
  const total = calculateTradePaymentTotal(terms.amount, terms.price, true);
  if (!total || Number(total) < 0.01) throw new DemandError(terms.currency === "USD" ? "USD_AMOUNT_INVALID" : "AMOUNT_INVALID", `The payment total must be at least ${terms.currency === "USD" ? "USD " : "₪"}0.01.`);
  if (terms.paymentMethod === "Cardless ATM Withdrawal" && !parseCardlessCashAmount(total)) throw new DemandError("ATM_AMOUNT_INVALID", "The total including the buyer fee must match an ATM cash amount in ₪100 steps.");
}
export { isDemandReservedTrade };
export function demandListingAvailableAmount(db: AlphaExchangeDb, listing: MarketplaceListing, excludingTrade?: string) {
  return db.purchaseRequests.filter(t => t.id !== excludingTrade && t.sellerId === listing.sellerId
    && t.listingId === listing.id && isDemandReservedTrade(t))
    .reduce((remaining, t) => subtractTradeAmounts(remaining, t.usdtAmount) ?? "0", listing.availableAmount);
}
export function demandState(db: AlphaExchangeDb, demand: UsdtDemand, market: MarketSnapshot, now = Date.now()) {
  const accepted = demandAcceptedMatch(demand);
  if (accepted) {
    const trade = db.purchaseRequests.find(t => t.id === accepted.purchaseRequestId);
    if (trade && ["completed", "review_open", "locked"].includes(trade.status)) return "fulfilled" as const;
    if (trade && ["cancelled", "declined"].includes(trade.status)) return "trade_cancelled" as const;
    return "matched" as const;
  }
  if (demand.state !== "open") return demand.state;
  if (demandExpiresAtMs(demand) <= now) return "expired" as const;
  // Keep old matches and history intact. Owners can edit or cancel an undersized open request.
  if (!meetsDemandMinimum(demand.amount)) return "paused" as const;
  try { assertDemandPrice(demand.price, market, now, demand); } catch { return "paused" as const; }
  return "open" as const;
}
export function assertDemandListing(db: AlphaExchangeDb, demand: UsdtDemand, listing: MarketplaceListing | undefined, excludingTrade?: string): asserts listing is MarketplaceListing {
  const seller = db.users.find(u => u.id === listing?.sellerId);
  if (!listing || !canRespond(db, seller, demand.requesterId) || !["active", "matched", "in_trade"].includes(listing.status)
    || (listing.approvalStatus !== undefined && listing.approvalStatus !== "approved")
    || listing.currency !== (demand.currency ?? "ILS") || listing.network !== demand.network
    || (listing.bankTransferProvider ?? "israeli_bank") !== (demand.bankTransferProvider ?? "israeli_bank")
    || (demand.bankTransferProvider === "wise" && !isWisePaymentsEnabled())
    || !(listing.paymentMethods ?? [listing.paymentMethod]).includes(demand.paymentMethod)
    || (demand.paymentMethod === "Face-to-Face (Meet in Person)"
      && normalizeDemandCity(seller?.city) !== normalizeDemandCity(demand.city))
    || (listing.expiresAt && !(Date.parse(listing.expiresAt) > Date.now()))) throw new DemandError("LISTING_UNAVAILABLE", "Choose an approved, available listing matching this request.");
  if (demand.bankTransferProvider === "wise") {
    try { getReviewedWiseAccount(seller, listing.wiseAccountId); }
    catch { throw new DemandError("LISTING_UNAVAILABLE", "The seller must select a current ownership-reviewed Wise USD account matching their platform identity."); }
  }
  const active = db.purchaseRequests.filter(t => t.id !== excludingTrade && t.sellerId === listing.sellerId && isDemandReservedTrade(t));
  if (active.length >= MAX_SELLER_ACTIVE_TRADES) throw new DemandError("SELLER_TRADE_LIMIT", "The seller already has three open trades.");
  const available = demandListingAvailableAmount(db, listing, excludingTrade);
  if (listingAmountIssue(listing, demand.amount, available)) throw new DemandError("AMOUNT_UNAVAILABLE", "The requested amount no longer fits this listing's available amount or limits.");
}
function normalizeDemandCity(city: string | undefined) {
  return (city ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
export function assertDemandResponsePrice(demand: UsdtDemand, listing: MarketplaceListing, price: string) {
  // Matching the requested price is the seller's explicit agreement to the buyer's terms.
  if (Number(price) !== Number(demand.price) && !isSellerCounterPrice(demand.price, listing.price, price)) {
    throw new DemandError("COUNTER_PRICE_RANGE", "Match the requested rate or counter above it, up to your listing rate.");
  }
}

// A seller response is only a quote. Reserve a buyer slot when the buyer selects it.
export function demandMatchBlockCode(db: AlphaExchangeDb, buyerId: string, sellerId: string, excludingTrade?: string) {
  const conflict = getBuyerRequestConflict(db.purchaseRequests, buyerId, sellerId, excludingTrade);
  if (!conflict) return undefined;
  return conflict.reason === "same_seller" ? "PURCHASE_REQUEST_ALREADY_SUBMITTED" as const : "ACTIVE_TRADE_EXISTS" as const;
}

export type DemandMatchInput = { buyerId: string; demandId: string; offerId: string; revision: number; listingId: string; amount: string; paymentMethod?: string; network?: string; currency?: string; bankTransferProvider?: string };
export function validateDemandMatch(db: AlphaExchangeDb, input: DemandMatchInput, market: MarketSnapshot, excludingTrade?: string) {
  assertDemandEnabled();
  assertDemandActor(db.users.find(u => u.id === input.buyerId));
  const demand = (db.usdtDemands ?? []).find(d => d.id === input.demandId && d.requesterId === input.buyerId);
  if (!demand) throw new DemandError("NOT_FOUND", "Request not found.", 404);
  if (demandAcceptedMatch(demand) || demand.state !== "open" || demand.revision !== input.revision || demandExpiresAtMs(demand) <= Date.now()) throw new DemandError("REQUEST_CHANGED", "This request changed or closed. Refresh before continuing.");
  const offer = demand.offers.find(o => o.id === input.offerId);
  if (!offer || offer.state !== "open" || offer.revision !== demand.revision || offer.listingId !== input.listingId) throw new DemandError("OFFER_CHANGED", "This response is no longer available.");
  if (input.amount !== demand.amount || input.paymentMethod !== demand.paymentMethod || input.network !== demand.network) throw new DemandError("TERMS_CHANGED", "Review the current request amount, payment method and network.");
  if ((input.currency ?? "ILS") !== (demand.currency ?? "ILS") || (input.bankTransferProvider ?? "israeli_bank") !== (demand.bankTransferProvider ?? "israeli_bank")) {
    throw new DemandError("TERMS_CHANGED", "Review the request currency and bank-transfer provider.");
  }
  assertDemandTerms(demand, market);
  assertDemandTerms({ ...demand, price: offer.price }, market);
  const listing = db.marketplaceListings.find(l => l.id === offer.listingId);
  assertDemandListing(db, demand, listing, excludingTrade);
  if (listing.sellerId !== offer.sellerId || listing.updatedAt !== offer.listingUpdatedAt) throw new DemandError("LISTING_CHANGED", "The seller changed this listing. Ask for an updated response.");
  assertDemandResponsePrice(demand, listing, offer.price);
  const conflict = demandMatchBlockCode(db, input.buyerId, listing.sellerId, excludingTrade);
  if (conflict) throw new DemandError(conflict, conflict === "PURCHASE_REQUEST_ALREADY_SUBMITTED"
    ? "You already have an open request or trade with this seller."
    : `You can have up to ${MAX_BUYER_ACTIVE_REQUESTS} open requests or trades with different sellers. Finish or cancel one first.`);
  return { demand, offer };
}
export function commitDemandMatch(db: AlphaExchangeDb, input: DemandMatchInput, market: MarketSnapshot, trade: PurchaseRequest) {
  const { demand, offer } = validateDemandMatch(db, input, market, trade.id);
  if (canonicalizeTradeAmount(trade.usdtAmount) !== canonicalizeTradeAmount(demand.amount)
    || trade.pricePerUsdt !== offer.price || trade.feePolicyVersion !== "buyer_seller_1pct_v1" || trade.currency !== (demand.currency ?? "ILS")
    || (trade.bankTransferProvider ?? "israeli_bank") !== (demand.bankTransferProvider ?? "israeli_bank")) throw new DemandError("TERMS_CHANGED", "Review the amount, seller price, currency, provider and buyer fee.");
  demand.state = "matched";
  demand.purchaseRequestId = trade.id;
  demand.acceptedOfferId = offer.id;
  demand.updatedAt = new Date().toISOString();
  demand.history.push({ action: "matched", actorId: input.buyerId, at: demand.updatedAt, revision: demand.revision,
    purchaseRequestId: trade.id, offerId: offer.id });
  for (const candidate of demand.offers) if (candidate.state === "open") candidate.state = candidate.id === offer.id ? "accepted" : "superseded";
}
