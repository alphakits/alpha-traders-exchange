import { effectiveListingMinimum, formatListingTradeLimit, MINIMUM_LISTING_USDT } from "@alpha-traders/contracts";
import { currencyText } from "@/components/ui/currency-text";
import { tradeListingMaximum } from "@/lib/listing-trade-limits";

export function ListingTradeLimits({ listing, isAr }: {
  listing: { availableAmount: string; minimumTrade?: string; maximumTrade?: string };
  isAr: boolean;
}) {
  const minimum = effectiveListingMinimum(listing.minimumTrade || MINIMUM_LISTING_USDT);
  const maximum = tradeListingMaximum(listing);
  return (
    <p className="listing-trade-limits flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-[#D1D5DB]">
      {isAr ? "حدود الصفقة (الأدنى – الأقصى)" : "Trade limits (min – max)"}
      <bdi dir="ltr" className="break-words font-medium text-white">
        {currencyText(`${formatListingTradeLimit(minimum)} – ${formatListingTradeLimit(maximum)} USDT`, { preserveMoneyPrecision: true })}
      </bdi>
    </p>
  );
}
