import { effectiveListingMinimum, MINIMUM_LISTING_USDT } from "@alpha-traders/contracts";
import { canonicalizeNonNegativeTradeAmount, canonicalizeTradeAmount, isTradeAmountLessThan, listingAmountIssue } from "@/lib/trade-amount";
import { normalizeListingPrice } from "@/lib/price-offer";
import { parseIsraeliBankSelection, serializeIsraeliBankSelection } from "@/lib/israeli-banks";
import { requiresIsraeliBankSelection, requiresSellerPayoutBankAccount, resolveListingPaymentMethods } from "@/lib/marketplace-payment-methods";
import type { MarketplaceListing, SupportedNetwork } from "@/types/alpha-exchange";

export type SellerListingEditValues = {
  availableAmount: string; price: string; currency: string; network: SupportedNetwork;
  paymentMethods: string[]; bankAccountId: string; bankName: string;
  bankTransferProvider?: "israeli_bank" | "wise"; wiseAccountId?: string;
  minimumTrade: string; maximumTrade: string; sellerDescription: string;
};

export const DEFAULT_LISTING_MINIMUM = String(MINIMUM_LISTING_USDT);

type ListingRange = Pick<MarketplaceListing, "availableAmount" | "minimumTrade" | "maximumTrade">;

/** Also check cached listings and local updates that predate a marketplace refresh. */
export function listingHasTradableRange(listing: ListingRange) {
  const minimum = effectiveListingMinimum(listing.minimumTrade || DEFAULT_LISTING_MINIMUM);
  return minimum !== null && listingAmountIssue({ availableAmount: listing.availableAmount, maximumTrade: listing.maximumTrade, minimumTrade: minimum }, minimum) === null;
}

export function sellerListingRangeIssue(form: ListingRange, isAr: boolean) {
  const issue = (field: keyof ListingRange, message: string) => ({ field, message });
  const belowFloor = (value: string) => Boolean(value) && Number(canonicalizeTradeAmount(value) ?? 0) < MINIMUM_LISTING_USDT;
  if (belowFloor(form.availableAmount)) return issue("availableAmount", isAr
    ? `أدخل كمية متاحة لا تقل عن ${MINIMUM_LISTING_USDT} USDT.`
    : `Enter at least ${MINIMUM_LISTING_USDT} USDT as the available amount.`);
  if (belowFloor(form.minimumTrade)) return issue("minimumTrade", isAr
    ? `حدّد الحد الأدنى للصفقة بـ ${MINIMUM_LISTING_USDT} USDT أو أكثر.`
    : `Set the minimum trade to ${MINIMUM_LISTING_USDT} USDT or more.`);
  if (belowFloor(form.maximumTrade)) return issue("maximumTrade", isAr
    ? `حدّد الحد الأقصى للصفقة بـ ${MINIMUM_LISTING_USDT} USDT أو أكثر.`
    : `Set the maximum trade to ${MINIMUM_LISTING_USDT} USDT or more.`);
  if (!form.availableAmount) return null;
  const minimum = form.minimumTrade || DEFAULT_LISTING_MINIMUM;
  const maximum = form.maximumTrade || form.availableAmount;
  if (isTradeAmountLessThan(form.availableAmount, minimum)) return issue("availableAmount", isAr
    ? `زد الكمية المتاحة إلى ${minimum} USDT على الأقل أو خفّض الحد الأدنى للصفقة.`
    : `Increase the available amount to at least ${minimum} USDT or lower your minimum trade.`);
  if (isTradeAmountLessThan(maximum, minimum)) return issue("maximumTrade", isAr
    ? `ارفع الحد الأقصى للصفقة إلى ${minimum} USDT على الأقل.`
    : `Raise the maximum trade to at least ${minimum} USDT.`);
  if (isTradeAmountLessThan(form.availableAmount, maximum)) return issue("maximumTrade", isAr
    ? `خفّض الحد الأقصى للصفقة إلى ${form.availableAmount} USDT أو أقل.`
    : `Lower the maximum trade to ${form.availableAmount} USDT or less.`);
  return null;
}

function editValues(form: SellerListingEditValues): Record<string, unknown> {
  const wise = form.bankTransferProvider === "wise";
  const methods = resolveListingPaymentMethods(form.paymentMethods);
  return {
    availableAmount: canonicalizeTradeAmount(form.availableAmount) ?? form.availableAmount,
    price: normalizeListingPrice(form.price) ?? form.price,
    currency: form.currency.trim().toUpperCase(),
    network: form.network,
    paymentMethods: methods,
    bankTransferProvider: wise ? "wise" : "israeli_bank",
    wiseAccountId: wise ? form.wiseAccountId : undefined,
    bankAccountId: !wise && requiresSellerPayoutBankAccount(methods) ? form.bankAccountId || undefined : undefined,
    bankName: !wise && requiresIsraeliBankSelection(methods) ? serializeIsraeliBankSelection(parseIsraeliBankSelection(form.bankName)) : undefined,
    minimumTrade: canonicalizeNonNegativeTradeAmount(form.minimumTrade || DEFAULT_LISTING_MINIMUM) ?? form.minimumTrade,
    maximumTrade: canonicalizeTradeAmount(form.maximumTrade || form.availableAmount) ?? form.maximumTrade,
    sellerDescription: form.sellerDescription.trim(),
  };
}

/** Send the user's edits, preserving unrelated saved terms and their validation boundaries. */
export function sellerListingEditChanges(original: SellerListingEditValues, current: SellerListingEditValues) {
  const before = editValues(original);
  const after = editValues(current);
  return Object.fromEntries(Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])));
}

function comparableValue(key: string, value: unknown) {
  if (["availableAmount", "maximumTrade"].includes(key)) return canonicalizeTradeAmount(String(value ?? ""));
  if (key === "minimumTrade") return canonicalizeNonNegativeTradeAmount(String(value ?? "0"));
  if (key === "price") return normalizeListingPrice(String(value ?? ""));
  if (key === "bankTransferProvider") return value ?? "israeli_bank";
  if (key === "currency") return String(value ?? "").trim().toUpperCase();
  if (key === "paymentMethods") return JSON.stringify(resolveListingPaymentMethods(value));
  if (key === "bankName") return serializeIsraeliBankSelection(parseIsraeliBankSelection(String(value ?? "")));
  return typeof value === "string" ? value.trim() : value;
}

/** A successful transport alone is not proof that the intended listing changed. */
export function confirmedSellerListing(
  value: unknown,
  expected: { sellerId: string; listingId?: string; differentFromId?: string; status?: "active" | "paused"; changes?: Record<string, unknown> },
): value is MarketplaceListing {
  if (!value || typeof value !== "object") return false;
  const listing = value as Record<string, unknown>;
  if (typeof listing.id !== "string" || !listing.id || listing.sellerId !== expected.sellerId) return false;
  if (expected.listingId && listing.id !== expected.listingId) return false;
  if (expected.differentFromId && listing.id === expected.differentFromId) return false;
  if (expected.status && listing.status !== expected.status) return false;
  if (!["draft", "active", "paused", "matched", "in_trade", "expired", "completed", "cancelled", "closed"].includes(String(listing.status))) return false;
  if (typeof listing.availableAmount !== "string" || canonicalizeNonNegativeTradeAmount(listing.availableAmount) === null) return false;
  if (typeof listing.price !== "string" || normalizeListingPrice(listing.price) === null) return false;
  if (typeof listing.updatedAt !== "string" || !Number.isFinite(Date.parse(listing.updatedAt))) return false;
  if (typeof listing.currency !== "string" || !listing.currency.trim()) return false;
  if (!["TRC20", "ERC20", "BEP20", "SOL"].includes(String(listing.network))) return false;
  for (const [key, value] of Object.entries(expected.changes ?? {})) {
    if (["changeReason", "changeExplanation"].includes(key) || value === undefined) continue;
    if (comparableValue(key, listing[key]) !== comparableValue(key, value)) return false;
  }
  return true;
}

export function confirmedListingPublication(
  value: unknown,
  identity: { sellerId: string; differentFromId?: string },
  submitted: { availableAmount: string; price: string; currency: string; network: string; minimumTrade: string; maximumTrade: string },
  replay: boolean,
): value is MarketplaceListing {
  // A verified replay returns the current listing, which may have changed since publication.
  if (replay) return confirmedSellerListing(value, identity);
  const { availableAmount, price, currency, network, maximumTrade } = submitted;
  const minimumTrade = submitted.minimumTrade.trim() || DEFAULT_LISTING_MINIMUM;
  return confirmedSellerListing(value, { ...identity, status: "active", changes: { availableAmount, price, currency, network, minimumTrade, maximumTrade } })
    && value.approvalStatus === "approved";
}

/** Keep the card and handlers aligned with the server's active-trade lock. */
export function sellerListingHasTradeLock(listing: Pick<MarketplaceListing, "status" | "activeTradeRequestId">) {
  return Boolean(listing.activeTradeRequestId) || listing.status === "matched" || listing.status === "in_trade";
}
