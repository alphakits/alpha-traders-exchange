import { normalizeListingPrice, getCardlessCashAmountOptions } from "@alpha-traders/contracts";
import { canonicalizeNonNegativeTradeAmount, canonicalizeTradeAmount, isTradeAmountLessThan } from "@/lib/trade-amount";

export { listingMaximumTracksAvailableAmount, listingMaximumAfterAmountEdit } from "@alpha-traders/contracts";

/** Existing listings can retain their original limit after a partial sale. */
export function listingMaximumForAvailableAmount(listing: {
  availableAmount?: string | null;
  maximumTrade?: string | null;
}): string {
  const available = canonicalizeTradeAmount(listing.availableAmount);
  const maximum = canonicalizeTradeAmount(listing.maximumTrade);
  if (!available) return maximum ?? "0";
  if (!maximum || isTradeAmountLessThan(available, maximum)) return available;
  return maximum;
}

/** Keep an exhausted balance at zero instead of falling back to the original cap. */
export function tradeListingMaximum(listing?: { availableAmount?: string; maximumTrade?: string } | null) {
  if (!listing) return undefined;
  if (canonicalizeNonNegativeTradeAmount(listing.availableAmount) === "0") return "0";
  return listingMaximumForAvailableAmount(listing);
}

/** Compare the quoted USDT quantity, including all six decimals, never the fiat total. */
export function tradeAmountLimitIssue(amount: string, minimum: string | undefined, maximum: string | undefined, locale: string) {
  const below = minimum ? isTradeAmountLessThan(amount, minimum) : false;
  const above = maximum ? isTradeAmountLessThan(maximum, amount) : false;
  if (below === false && above === false) return null;
  if (below === null || above === null || maximum === "0" || (minimum && maximum && isTradeAmountLessThan(maximum, minimum))) {
    return locale === "he" ? "אין כמות זמינה בגבולות המודעה. רעננו את העסקה."
      : locale === "ar" ? "لا توجد كمية متاحة ضمن حدود العرض. حدّث الصفقة."
        : "No amount is available within the listing limits. Refresh the trade.";
  }
  const limit = canonicalizeNonNegativeTradeAmount(below ? minimum : maximum);
  return below
    ? locale === "he" ? `המינימום לעסקה הוא ${limit} USDT.` : locale === "ar" ? `الحد الأدنى للصفقة ${limit} USDT.` : `The minimum trade is ${limit} USDT.`
    : locale === "he" ? `המקסימום הזמין הוא ${limit} USDT.` : locale === "ar" ? `الحد الأقصى المتاح ${limit} USDT.` : `The available maximum is ${limit} USDT.`;
}

/** A mixed listing can still settle by another method when no ATM code fits. */
export function sellerAtmRangeNotice(
  form: { price: string; minimumTrade: string; maximumTrade: string; availableAmount: string },
  methods: readonly string[], isAr: boolean,
) {
  if (!methods.includes("Cardless ATM Withdrawal")) return null;
  const price = normalizeListingPrice(form.price);
  const maximum = tradeListingMaximum(form);
  if (!price || !maximum || getCardlessCashAmountOptions(price, form.minimumTrade || "0", maximum, true, true).length) return null;
  return methods.length === 1
    ? isAr ? "لا يوجد مبلغ سحب بمضاعفات 100 شيكل يناسب حدودك بعد عمولة المشتري 1%. عدّل الحدود أو أضف طريقة دفع أخرى."
      : "No ₪100 withdrawal step fits your limits after the 1% buyer fee. Adjust the limits or add another payment method."
    : isAr ? "لا يوجد مبلغ سحب يناسب حدودك بهذا السعر بعد عمولة المشتري 1%. تبقى طرق الدفع الأخرى متاحة."
      : "No ATM amount fits your limits at this price after the 1% buyer fee. Other payment methods remain available.";
}
