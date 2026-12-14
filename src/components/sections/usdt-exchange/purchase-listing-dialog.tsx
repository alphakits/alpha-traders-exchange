"use client";

import { BuyerRequestNotice } from "./buyer-request-access";
import type { BuyerRequestBlock } from "@/lib/purchase-response";
import { formatMoneyNumber } from "@/lib/accent-text";
import { WiseAccountSelect, type WiseAccountSummary } from "./wise-account-select";
import { brandText, currencyText, moneyText } from "@/components/ui/currency-text";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { TradePaymentSummary } from "@/components/sections/usdt-exchange/trade-payment-summary";
import { MINIMUM_LISTING_USDT, getCardlessWithdrawalBankOptions, isCardlessWithdrawalBank, parseCardlessWithdrawalDetails, validateCardlessIlsAmount, getCardlessCashAmountOptions, calculateCardlessUsdtAmount, normalizeCardlessDigits, type CardlessVerificationKind } from "@alpha-traders/contracts";
import { CardlessWithdrawalFields } from "@/components/sections/trade-room/cardless-withdrawal-fields";
import type { SupportedNetwork } from "@/types/alpha-exchange";
import { useEffect, useRef, type FormEventHandler } from "react";
import { AlertTriangle, BadgePercent, HandCoins, Loader2, ShieldCheck, Star, X, Zap } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { GroupedDecimalInput } from "@/components/ui/grouped-decimal-input";
import { normalizePriceOfferInput } from "@/lib/price-offer";
import { RoleBadge } from "@/components/ui/role-badge";
import { RankBadge } from "@/components/ui/rank-badge";
import { getIsraeliBankDisplayName, parseIsraeliBankSelection } from "@/lib/israeli-banks";
import { getMarketplacePaymentMethodOptions, isBankTransferPaymentMethod, isCardlessAtmPaymentMethod, normalizeMarketplacePaymentMethod } from "@/lib/marketplace-payment-methods";
import { formatMeasuredResponseTime, sellerRatingDisplay, sellerScoreDisplay } from "@alpha-traders/contracts";
import { useLiveUserPresence } from "@/lib/user-presence-client";
import { cn } from "@/lib/utils";
import type { MarketplaceListing, PremiumSellerProfileData, SellerLevel } from "@/types/alpha-exchange";

type Locale = "ar" | "en";

type BuyerInfo = {
  usdtAmount: string;
  receivingWalletAddress: string;
  receivingNetwork?: SupportedNetwork;
  buyerWiseAccountId?: string;
  cardlessBankName?: string;
  cardlessWithdrawalCode?: string;
  cardlessVerificationKind?: CardlessVerificationKind;
  cardlessVerificationValue?: string;
  cardlessIlsAmount?: string;
};

type PurchaseListingDialogProps = {
  wiseEnabled?: boolean;
  wiseAccounts?: WiseAccountSummary[];
  wiseAccountsLoading?: boolean;
  locale: Locale;
  listing: MarketplaceListing;
  sellerProfileData: PremiumSellerProfileData | null;
  isSellerProfileLoading: boolean;
  selectedAmount: number;
  selectedPrice: number;
  estimatedTradeValue: number;
  estimatedBuyerFee: number;
  estimatedTotal: number;
  purchaseSubmitted: boolean;
  buyerBlock?: BuyerRequestBlock;
  buyerInfo: BuyerInfo;
  onBuyerDetailsChange?: (details: Partial<BuyerInfo>) => void;
  selectedPaymentMethods: string[];
  selectedPaymentMethod: string | null;
  buyerTradeAmount: number;
  selectedMinTrade: number;
  selectedMaxTrade: number;
  buyerTradeAmountInvalid: boolean;
  buyerWalletValidationError: string | null;
  buyerWalletInvalid: boolean;
  priceMode: "listing_price" | "buyer_offer";
  offeredPrice: string;
  minimumOfferedPrice: string;
  maximumOfferedPrice: string;
  offerPriceInvalid: boolean;
  offeredTradePrice: number;
  requiresSafetyNotice: boolean;
  safetyAcknowledged: boolean;
  showVerificationCta: boolean;
  isRedirectingToVerification: boolean;
  statusMessage: string | null;
  statusMessageFeedbackKey?: number;
  isSubmittingPurchase: boolean;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onPaymentMethodChange: (method: string) => void;
  onBuyerAmountChange: (value: string) => void;
  onBuyerWalletChange: (value: string) => void;
  onOfferedPriceChange: (value: string) => void;
  onSafetyAcknowledgedChange: (value: boolean) => void;
  onGoToVerification: () => void;
  formatIls: (value: number) => string;
  paymentMethodEmoji: (method: string) => string;
  paymentMethodLabel: (method: string, isAr?: boolean) => string;
  sellerLevelToneKey: (level?: SellerLevel) => string;
};

function safeText(value: unknown, fallback = "—") {
  if (typeof value === "string" && value.trim()) return value;
  return fallback;
}

export function PurchaseListingDialog({
  wiseEnabled = false,
  wiseAccounts = [],
  wiseAccountsLoading = false,
  locale,
  listing,
  sellerProfileData,
  isSellerProfileLoading,
  selectedAmount,
  selectedPrice,
  estimatedTradeValue,
  estimatedBuyerFee,
  estimatedTotal,
  purchaseSubmitted,
  buyerBlock,
  buyerInfo,
  onBuyerDetailsChange,
  selectedPaymentMethods,
  selectedPaymentMethod,
  buyerTradeAmount,
  selectedMinTrade: suppliedMinimum,
  selectedMaxTrade,
  buyerTradeAmountInvalid: suppliedAmountInvalid,
  buyerWalletValidationError,
  buyerWalletInvalid,
  priceMode,
  offeredPrice,
  minimumOfferedPrice,
  maximumOfferedPrice,
  offerPriceInvalid,
  offeredTradePrice,
  requiresSafetyNotice,
  safetyAcknowledged,
  showVerificationCta,
  isRedirectingToVerification,
  statusMessage,
  statusMessageFeedbackKey,
  isSubmittingPurchase,
  onClose,
  onSubmit,
  onPaymentMethodChange,
  onBuyerAmountChange,
  onBuyerWalletChange,
  onOfferedPriceChange,
  onSafetyAcknowledgedChange,
  onGoToVerification,
  formatIls: formatLegacyIls,
  paymentMethodEmoji,
  paymentMethodLabel,
  sellerLevelToneKey,
}: PurchaseListingDialogProps) {
  const isAr = locale === "ar";
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
        opener.focus({ preventScroll: true });
      } else {
        document.getElementById("buyer-marketplace-listings")?.focus({ preventScroll: true });
      }
    };
  }, []);
  const isWise = listing.bankTransferProvider === "wise";
  const formatIls = (value: number) => listing.currency === "USD" ? `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD` : formatLegacyIls(value);
  const paymentMethodOptions = getMarketplacePaymentMethodOptions(selectedPaymentMethods);
  const availablePaymentMethods = new Set(paymentMethodOptions
    .filter((option) => option.available)
    .map((option) => option.method));
  const normalizedSelectedPaymentMethod = normalizeMarketplacePaymentMethod(selectedPaymentMethod);
  const selectedPaymentMethodIsAvailable = normalizedSelectedPaymentMethod !== null
    && availablePaymentMethods.has(normalizedSelectedPaymentMethod);
  const receivingNetwork = buyerInfo.receivingNetwork ?? listing.network;
  const selectedMinTrade = Math.max(MINIMUM_LISTING_USDT, suppliedMinimum);
  const buyerTradeAmountInvalid = suppliedAmountInvalid || !Number.isFinite(buyerTradeAmount)
    || buyerTradeAmount < selectedMinTrade || buyerTradeAmount > selectedMaxTrade;
  const isCardless = isCardlessAtmPaymentMethod(selectedPaymentMethod);
  const noTradeRange = selectedMaxTrade < selectedMinTrade;
  const belowMinimum = buyerTradeAmount < selectedMinTrade;
  const aboveMaximum = buyerTradeAmount > selectedMaxTrade;
  const limitToUse = belowMinimum ? selectedMinTrade : selectedMaxTrade;
  const limitText = limitToUse.toLocaleString("en-US", { maximumFractionDigits: 6 });
  const amountGuidance = noTradeRange
    ? (isAr ? "الكمية المتاحة أقل من الحد الأدنى. اختر عرضًا آخر." : "Available USDT is below the minimum. Choose another listing.")
    : (!isCardless || buyerInfo.usdtAmount) && (belowMinimum || aboveMaximum)
      ? belowMinimum
        ? (isAr ? `الحد الأدنى للصفقة ${limitText} USDT.` : `The minimum trade is ${limitText} USDT.`)
        : (isAr ? `الحد الأقصى المتاح ${limitText} USDT.` : `The available maximum is ${limitText} USDT.`)
      : null;
  const cardlessPrice = (priceMode === "buyer_offer" ? offeredTradePrice : selectedPrice).toFixed(2);
  const cashBeforeFeeUsdt = calculateCardlessUsdtAmount(buyerInfo.cardlessIlsAmount, cardlessPrice);
  const cardlessCashOptions = isCardless
    ? getCardlessCashAmountOptions(cardlessPrice, selectedMinTrade, selectedMaxTrade, true)
    : [];
  const selectedCashOption = cardlessCashOptions.find((option) => Number(option.ilsAmount) === Number(buyerInfo.cardlessIlsAmount));
  const cardlessCashUnavailable = isCardless && Boolean(buyerInfo.cardlessIlsAmount) && !selectedCashOption;
  const cardlessInvalid = isCardless && (
    !selectedCashOption
    || Number(selectedCashOption.usdtAmount) !== buyerTradeAmount
    || !isCardlessWithdrawalBank(buyerInfo.cardlessBankName)
    || !parseCardlessWithdrawalDetails({ withdrawalCode: buyerInfo.cardlessWithdrawalCode, verificationKind: buyerInfo.cardlessVerificationKind, verificationValue: buyerInfo.cardlessVerificationValue }).ok
    || !validateCardlessIlsAmount(buyerInfo.cardlessIlsAmount, estimatedTotal.toFixed(2))
  );
  const paymentTotalInvalid = !Number.isFinite(estimatedTotal) || estimatedTotal <= 0;
  const offerPriceField = {
    id: "buyer-offered-price",
    value: offeredPrice,
    placeholder: minimumOfferedPrice || "0.00",
    autoComplete: "off",
    className: cn("currency-money pl-7 text-left", offerPriceInvalid ? "border-red-500/80" : offeredPrice && "border-emerald-500/70"),
    "aria-invalid": offerPriceInvalid || undefined,
    "aria-describedby": "buyer-offer-price-help",
  };
  const purchaseDisabled = cardlessInvalid || paymentTotalInvalid || isSubmittingPurchase
    || (isWise && (!wiseEnabled || wiseAccountsLoading || !wiseAccounts.some(account => account.id === buyerInfo.buyerWiseAccountId && account.ownershipReviewStatus === "manually_reviewed")))
    || !selectedPaymentMethodIsAvailable
    || buyerTradeAmountInvalid
    || buyerWalletInvalid
    || (priceMode === "buyer_offer" && offerPriceInvalid)
    || (requiresSafetyNotice && !safetyAcknowledged);

  const modalPresence = useLiveUserPresence(listing.sellerId, sellerProfileData?.profile ?? listing.sellerProfile);
  const modalName = sellerProfileData?.profile.sellerName ?? listing.sellerDisplayName;
  const modalLevel = sellerProfileData?.sellerLevel ?? listing.sellerReputation?.level;
  const modalToneKey = listing.sellerProfile?.isOwner ? "legendary" : sellerLevelToneKey(modalLevel);
  const metrics = sellerProfileData ?? listing.sellerReputation;
  const modalScore = sellerScoreDisplay(metrics, isAr);
  const modalRating = sellerRatingDisplay(metrics, isAr);
  const modalResponse = formatMeasuredResponseTime(metrics?.responseTimeMinutes, isAr, metrics?.responseSampleCount);
  const modalCompleted = metrics?.completedTrades ?? 0;
  const modalPhoto = sellerProfileData?.profile.profilePhotoUrl ?? listing.sellerProfile?.profilePhotoUrl;

  return (
    <div className="alpha-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={priceMode === "buyer_offer" ? (isAr ? "تقديم عرض سعر" : "Make a Price Offer") : (isAr ? "شراء USDT" : "Buy USDT")} className="alpha-modal-panel flex max-h-[92vh] w-full max-w-[700px] flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#0B0B0B]/95 shadow-[0_24px_80px_rgba(0,0,0,0.5)]">
        <div className={`flex shrink-0 items-start justify-between gap-3 px-5 pt-5 sm:px-6 ${isAr ? "flex-row-reverse" : ""}`}>
          <div>
            <h3 className="text-2xl font-semibold">{currencyText(priceMode === "buyer_offer" ? (isAr ? "قدّم عرض سعر" : "Make a Price Offer") : (isAr ? "شراء USDT" : "Buy USDT"))}</h3>
            <p className={`mt-1 inline-flex items-center gap-1.5 text-xs text-[#C9A227] ${isAr ? "flex-row-reverse" : ""}`}>
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{currencyText(priceMode === "buyer_offer" ? (isAr ? "اختر سعرك · قبول البائع مطلوب" : "Choose your price · seller approval required") : (isAr ? "صفقة منظّمة · تسوية مباشرة" : "Structured trade · direct settlement"))}</span>
            </p>
          </div>
          <button type="button" disabled={isSubmittingPurchase} aria-label={priceMode === "buyer_offer" ? (isAr ? "إغلاق نافذة عرض السعر" : "Close price offer sheet") : (isAr ? "إغلاق نافذة شراء USDT" : "Close Buy USDT sheet")} onClick={onClose} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/20 text-[#D1D5DB] transition hover:border-[#A9D8F3] hover:text-[#A9D8F3] disabled:opacity-50">
            <X className="h-4 w-4" />
          </button>
        </div>

        {buyerBlock && !purchaseSubmitted ? (
          <div className="space-y-3 overflow-y-auto px-5 pb-5 pt-4 sm:px-6" role="status">
            <BuyerRequestNotice block={buyerBlock} isAr={isAr} />
            <Button type="button" className="min-h-11 w-full" variant="exchange-secondary" disabled={isSubmittingPurchase} onClick={onClose}>
              {isAr ? "العودة إلى العروض" : "Back to listings"}
            </Button>
          </div>
        ) : !purchaseSubmitted ? (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4 pt-4 sm:px-6">
              <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                <div className={`flex items-center gap-3 ${isAr ? "flex-row-reverse" : ""}`}>
                  {modalPhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={modalPhoto} alt={isAr ? `صورة ${safeText(modalName, "البائع")}` : `${safeText(modalName, "Seller")} profile`} className="h-12 w-12 shrink-0 rounded-full border border-white/15 object-cover" />
                  ) : (
                    <div className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-sm font-semibold text-white">
                      {currencyText(safeText(modalName, isAr ? "بائع" : "Seller").split(" ").map((part) => part[0]).join("").slice(0, 2))}
                    </div>
                  )}
                  <div className={`min-w-0 flex-1 ${isAr ? "text-right" : ""}`}>
                    <div className={`flex flex-wrap items-center gap-2 ${isAr ? "flex-row-reverse" : ""}`}>
                      <p className={cn("truncate text-base font-semibold", listing.sellerProfile?.isOwner ? "profile-identity-name--owner" : `seller-rank-name seller-rank-name--${modalToneKey}`)}>{currencyText(safeText(modalName, isAr ? "بائع" : "Seller"))}</p>
                      <RoleBadge variant={listing.sellerProfile?.isOwner ? "owner" : "approved_seller"} locale={locale} className={cn("seller-rank-badge", `seller-rank-badge--${modalToneKey}`)} />
                      <RankBadge rank={modalLevel} locale={locale} audience="seller" />
                    </div>
                    <div className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#9CA3AF] ${isAr ? "flex-row-reverse" : ""}`}>
                      <span className={cn("inline-flex items-center gap-1", `seller-presence--${modalPresence.tone}`)}>
                        <span className={cn("seller-presence-dot", `seller-presence-dot--${modalPresence.tone}`)} aria-hidden="true" />
                        {currencyText(isAr ? modalPresence.labelAr : modalPresence.label)}
                      </span>
                      <span><ShieldCheck className="mr-0.5 inline h-3 w-3 text-[#93C5FD]" />{modalScore.label} {modalScore.value}</span>
                      <span><Zap className="me-0.5 inline h-3 w-3 text-[#F4D87A]" />{modalResponse}</span>
                      <span><HandCoins className="me-0.5 inline h-3 w-3" />{modalCompleted.toLocaleString("en-IL")} {isAr ? "صفقات" : "trades"}</span>
                      <span><Star className="mr-0.5 inline h-3 w-3 text-[#F4D87A]" />{modalRating.text}</span>
                      {isSellerProfileLoading && !sellerProfileData ? <span className="text-[10px] italic text-[#9CA3AF]">{isAr ? "جارٍ التحديث…" : "refreshing…"}</span> : null}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[#C9A227]/25 bg-gradient-to-r from-emerald-500/10 via-black/50 to-[#C9A227]/12 p-3">
                <div className={`flex items-end justify-between gap-3 ${isAr ? "flex-row-reverse" : ""}`}>
                  <div className={isAr ? "text-right" : ""}>
                    <p className="text-2xl font-bold leading-none text-white">{moneyText(selectedAmount.toLocaleString("en-US", { maximumFractionDigits: 6 }), { preserveMoneyPrecision: true })}</p>
                    <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-emerald-200/90">{currencyText(isAr ? "USDT متاح" : "USDT Available")}</p>
                  </div>
                  <div className={isAr ? "text-left" : "text-right"}>
                    <p className="text-2xl font-bold leading-none text-[#C9A227]">{moneyText(priceMode === "buyer_offer" && offeredTradePrice <= 0 ? "—" : formatIls(priceMode === "buyer_offer" ? offeredTradePrice : selectedPrice))}</p>
                    <p className="mt-1 text-[11px] uppercase tracking-[0.12em] text-[#D1D5DB]">{currencyText(priceMode === "buyer_offer" ? (isAr ? "سعرك المقترح" : "Your offered price") : (isAr ? "سعر العرض" : "Listing price"))} · {currencyText(`${listing.currency} / USDT`)}</p>
                    {priceMode === "buyer_offer" ? <p className="mt-1 text-[10px] text-[#9CA3AF]">{currencyText(isAr ? "سعر البائع" : "Seller price")}: {moneyText(formatIls(selectedPrice))}</p> : null}
                  </div>
                </div>
                <TradePaymentSummary isAr={isAr} amount={buyerTradeAmount} subtotal={estimatedTradeValue} buyerFee={estimatedBuyerFee} total={estimatedTotal} formatFiat={formatIls} paymentMethod={selectedPaymentMethod ? paymentMethodLabel(selectedPaymentMethod, isAr) : undefined} network={buyerInfo.receivingNetwork ?? listing.network} />
                {buyerTradeAmount > 0 && paymentTotalInvalid ? <p role="alert" className="mt-2 text-sm text-red-300">{currencyText(isAr ? "زد الكمية حتى يبلغ إجمالي الدفع 0.01 على الأقل بعملة العرض." : "Increase the amount until the payment total is at least 0.01 in the listing currency.")}</p> : null}
                <p className="commission-notice mt-2 text-xs text-[#D1D5DB]">{currencyText(isAr ? "يشمل عمولتك 1%. تستلم كامل كمية USDT." : "Includes your 1% fee. You receive the full USDT amount.")}</p>
              </div>

              <form id="buy-usdt-form" className="grid gap-3" onSubmit={event => purchaseDisabled ? event.preventDefault() : onSubmit(event)}>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-[#D1D5DB]">
                  <p className="text-xs uppercase tracking-[0.14em] text-[#9CA3AF]">{isAr ? "اختر طريقة الدفع" : "Choose payment method"}</p>
                  <div className="mt-3 grid gap-2 md:grid-cols-3">
                    {paymentMethodOptions.map(({ method, available }) => {
                      const selected = selectedPaymentMethod === method;
                      return (
                        <button key={`purchase-method-${listing.id}-${method}`} type="button" disabled={!available} aria-disabled={!available} onClick={() => onPaymentMethodChange(method)} className={`rounded-xl p-3 ${isAr ? "text-right" : "text-left"} ${selected ? "exchange-action-primary" : "exchange-action-secondary"}`}>
                          <p className={`text-sm font-medium ${available ? "text-white" : "text-[#9CA3AF]"}`}>{currencyText(paymentMethodEmoji(method))} {currencyText(paymentMethodLabel(method, isAr))}{currencyText(isWise && method === "Bank Transfer" ? " · Wise · USD" : "")}</p>
                          {selected ? <p className="mt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#93C5FD]">{isAr ? "مختارة لهذه الصفقة" : "Selected for this trade"}</p> : null}
                          {!available ? <p className="mt-2 text-[10px] text-[#9CA3AF]">{isAr ? "غير متاحة في هذا العرض" : "Not offered on this listing"}</p> : null}
                        </button>
                      );
                    })}
                  </div>
                  <p className={`mt-3 text-[11px] text-[#9CA3AF] ${isAr ? "text-right" : "text-left"}`}>{isAr ? "يمكن اختيار الطرق التي فعّلها البائع لهذا العرض فقط." : "Only payment methods enabled by this seller can be selected."}</p>
                  {!isWise && isBankTransferPaymentMethod(selectedPaymentMethod) && parseIsraeliBankSelection(listing.bankName).length ? (
                    <p className="mt-3 text-xs text-[#D1D5DB]">{isAr ? "البنوك المدعومة" : "Supported banks"}: <span className="text-white">{currencyText(parseIsraeliBankSelection(listing.bankName).map((bankName) => getIsraeliBankDisplayName(bankName, locale)).join(isAr ? "، " : ", "))}</span></p>
                  ) : null}
                </div>
                {isWise ? <WiseAccountSelect id="purchase-wise-account" locale={locale} purpose="sending" accounts={wiseAccounts} loading={wiseAccountsLoading} value={buyerInfo.buyerWiseAccountId ?? ""} disabled={isSubmittingPurchase || !wiseEnabled} onChange={buyerWiseAccountId => onBuyerDetailsChange?.({ buyerWiseAccountId })} /> : null}
                {isCardless ? <div className="space-y-2 rounded-xl border border-[#C9A227]/30 bg-[#C9A227]/5 p-3">
                  <label htmlFor="cardless-cash-input" className="block text-sm font-medium">{currencyText(isAr ? "أدخل مبلغ السحب بالشيكل" : "Enter withdrawal amount in ILS")}</label>
                  <Input id="cardless-cash-input" dir="ltr" inputMode="numeric" disabled={isSubmittingPurchase} placeholder="100 – 10,000" value={formatMoneyNumber(buyerInfo.cardlessIlsAmount ?? "")} onChange={(event) => {
                    const cash = normalizeCardlessDigits(event.target.value).replace(/[,٬\s]/g, "");
                    if (!/^\d*$/.test(cash)) return;
                    onBuyerDetailsChange?.({ cardlessIlsAmount: cash, usdtAmount: calculateCardlessUsdtAmount(cash, cardlessPrice, true) ?? "" });
                  }} className="currency-money" aria-invalid={cardlessCashUnavailable || undefined} aria-describedby="cardless-amount-help buyer-amount-help" />
                  <label htmlFor="cardless-ils-amount" className="text-sm font-medium">{currencyText(isAr ? "مبلغ رمز السحب بالشيكل" : "Withdrawal code amount in ILS")}</label>
                  <select id="cardless-ils-amount" required disabled={isSubmittingPurchase} dir="ltr" style={{ colorScheme: "dark" }} className="currency-money min-h-11 w-full rounded-lg border border-white/20 bg-[#111] px-3 text-white" value={buyerInfo.cardlessIlsAmount ?? ""} onChange={(event) => {
                    const option = cardlessCashOptions.find((item) => item.ilsAmount === event.target.value);
                    onBuyerDetailsChange?.({ cardlessIlsAmount: event.target.value, usdtAmount: option?.usdtAmount ?? "" });
                  }} aria-invalid={cardlessCashUnavailable || undefined} aria-describedby="cardless-amount-help buyer-amount-help">
                    <option className="currency-money" value="">{isAr ? "اختر مبلغ السحب من البنك" : "Select the bank withdrawal amount"}</option>
                    {cardlessCashUnavailable ? <option className="currency-money" value={buyerInfo.cardlessIlsAmount} disabled>{formatIls(Number(buyerInfo.cardlessIlsAmount))} — {isAr ? "غير متاح لهذا العرض" : "Unavailable for this listing"}</option> : null}
                    {cardlessCashOptions.map((option) => <option key={option.ilsAmount} value={option.ilsAmount}>{formatMoneyNumber(`₪${option.ilsAmount} · ${option.usdtAmount} USDT`)}</option>)}
                  </select>
                  <p id="cardless-amount-help" className="commission-notice text-xs text-[#D1D5DB]">{currencyText(isAr ? "أدخل مبلغ رمز السحب الفعلي بمضاعفات ₪100. عمولتك 1% مشمولة في المبلغ وتُحسب كمية USDT تلقائيًا. يجب أن تكون كمية USDT ضمن حدود الصفقة التي حدّدها البائع والرصيد المتاح." : "Enter the exact cash amount of your ATM code in ₪100 steps. Your 1% fee is included in that amount, and USDT is calculated automatically. The calculated USDT must fit the seller’s minimum, maximum and available balance.")}</p>
                  {!cardlessCashOptions.length ? <p role="alert" className="text-xs text-red-300">{currencyText(isAr ? `لا يوجد مبلغ سحب بين 100 و10,000 شيكل يناسب حدود هذا العرض (${formatMoneyNumber(String(selectedMinTrade))} – ${formatMoneyNumber(String(selectedMaxTrade))} USDT) بالسعر الحالي. اختر طريقة دفع أخرى أو عرضاً آخر، أو اطلب من البائع تعديل حدود عرضه.` : `No withdrawal amount from ₪100 to ₪10,000 fits this listing’s limits (${formatMoneyNumber(String(selectedMinTrade))} – ${formatMoneyNumber(String(selectedMaxTrade))} USDT) at the current price. Choose another payment method or listing, or ask the seller to adjust their listing limits.`)}</p> : cardlessCashUnavailable ? <p role="alert" className="text-xs text-red-300">{currencyText(isAr ? "مبلغ الرمز لا يناسب العرض. لا تستخدم رمزًا لمبلغ مختلف. اختر عرضًا آخر أو أنشئ رمزًا بمبلغ متاح." : "This code amount does not fit the listing. Do not use a code for a different amount. Choose another listing or create a code for an available amount.")}</p> : null}
                </div> : null}
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-2 md:col-span-3">
                    <label htmlFor="buyer-usdt-amount" className="text-sm font-medium text-white">{currencyText(isAr ? "كمية USDT" : "USDT Amount")} <span className="text-red-300">*</span></label>
                    <GroupedDecimalInput id="buyer-usdt-amount" placeholder={isCardless ? (isAr ? "تُحسب من مبلغ السحب أعلاه" : "Calculated from cash amount above") : (isAr ? "أدخل الكمية" : "Enter amount")} readOnly={isCardless} value={buyerInfo.usdtAmount} onValueChange={onBuyerAmountChange} className={cn("currency-money text-left", buyerTradeAmountInvalid ? "border-red-500/80" : buyerTradeAmount > 0 && "border-emerald-500/70")} aria-invalid={buyerTradeAmountInvalid || undefined} aria-describedby="buyer-amount-help" />
                    {isCardless && cashBeforeFeeUsdt ? <div className="space-y-1 text-xs text-[#D1D5DB]" aria-live="polite">
                      <p className="commission-notice">{currencyText(isAr ? `قبل العمولة: ₪${buyerInfo.cardlessIlsAmount} ÷ ₪${cardlessPrice} = ${cashBeforeFeeUsdt} USDT` : `Before fee: ₪${buyerInfo.cardlessIlsAmount} ÷ ₪${cardlessPrice} = ${cashBeforeFeeUsdt} USDT`)}</p>
                      <p className="commission-notice">{currencyText(isAr ? `تستلم ${buyerInfo.usdtAmount} USDT. مبلغ السحب يشمل عمولة المشتري 1%.` : `You receive ${buyerInfo.usdtAmount} USDT. Your withdrawal amount includes the buyer’s 1% fee.`)}</p>
                    </div> : null}
                    <div id="buyer-amount-help" className="space-y-1 text-sm">
                      {!noTradeRange ? <p className="text-[#D1D5DB]">
                        {isAr ? "حدود الصفقة (الأدنى – الأقصى)" : "Trade limits (min – max)"}{" "}
                        <bdi dir="ltr">{currencyText(`${selectedMinTrade.toLocaleString("en-US", { maximumFractionDigits: 6 })} - ${selectedMaxTrade.toLocaleString("en-US", { maximumFractionDigits: 6 })} USDT`, { preserveMoneyPrecision: true })}</bdi>
                      </p> : null}
                      <p role="status" aria-live="polite" className="text-red-300">
                        {amountGuidance ? currencyText(amountGuidance, { preserveMoneyPrecision: true }) : null}
                      </p>
                    </div>
                    {amountGuidance || cardlessCashUnavailable || (isCardless && !cardlessCashOptions.length) ? (
                      <div className="flex flex-wrap gap-2">
                        {!isCardless && !noTradeRange && amountGuidance ? (
                          <Button type="button" variant="exchange-secondary" className="min-h-11" disabled={isSubmittingPurchase} onClick={() => {
                            onBuyerAmountChange(String(limitToUse));
                            document.getElementById("buyer-usdt-amount")?.focus();
                          }}>
                            {currencyText(isAr ? `استخدم ${limitText} USDT` : `Use ${limitText} USDT`, { preserveMoneyPrecision: true })}
                          </Button>
                        ) : null}
                        <button type="button" className="min-h-11 text-sm text-[#A9D8F3] underline underline-offset-2" onClick={onClose} disabled={isSubmittingPurchase}>
                          {isAr ? "العودة إلى العروض" : "Back to listings"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                  {priceMode === "buyer_offer" ? (
                    <div className="space-y-2 md:col-span-3">
                      <label htmlFor="buyer-offered-price" className="inline-flex items-center gap-2 text-sm font-medium text-white">
                        <BadgePercent className="h-4 w-4 text-[#F4D87A]" />
                        {currencyText(isAr ? "سعرك لكل USDT" : "Your Price per USDT")} <span className="text-red-300">*</span>
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm currency-money">₪</span>
                        {Number(maximumOfferedPrice) >= 1000
                          ? <GroupedDecimalInput {...offerPriceField} normalize={normalizePriceOfferInput} onValueChange={onOfferedPriceChange} />
                          : <Input {...offerPriceField} type="number" dir="ltr" inputMode="decimal" min={minimumOfferedPrice} max={maximumOfferedPrice} step="0.01" onChange={(event) => onOfferedPriceChange(event.target.value)} />}
                      </div>
                      <p id="buyer-offer-price-help" className={`text-xs ${offerPriceInvalid ? "text-red-300" : "text-[#9CA3AF]"}`}>
                        {offerPriceInvalid ? "⚠ " : ""}{currencyText(isAr
                          ? `اختر سعراً من ₪${minimumOfferedPrice} إلى ₪${maximumOfferedPrice}. يمكن أن يكون عرضك أعلى أو أقل من سعر الإعلان بما يصل إلى ₪0.35.`
                          : `Choose from ₪${minimumOfferedPrice} to ₪${maximumOfferedPrice}. Offers may be up to ₪0.35 above or below the listing price.`)}
                      </p>
                    </div>
                  ) : null}
                  <div className="space-y-2 md:col-span-3">
                    <label htmlFor="buyer-receiving-network" className="block text-sm font-medium">{currencyText(isAr ? "شبكة استلام USDT" : "USDT receiving network")}</label>
                    <select id="buyer-receiving-network" value={receivingNetwork} className="min-h-11 w-full rounded-lg border border-white/20 bg-[#111] px-3 text-white" onChange={(event) => onBuyerDetailsChange?.({ receivingNetwork: event.target.value as SupportedNetwork, receivingWalletAddress: "" })}>
                      {Array.from(new Set([listing.network, "TRC20", "BEP20"])).map((network) => <option key={network} value={network}>{network === "BEP20" ? "BEP20 (BNB Smart Chain)" : network === "TRC20" ? "TRC20 (TRON)" : network}</option>)}
                    </select>
                    <p className="text-xs text-[#D1D5DB]">{currencyText(isAr ? "يظهر اختيار الشبكة للبائع قبل قبول الطلب. يجب إرسال USDT على الشبكة المختارة فقط." : "The seller sees your selected network before accepting. USDT must be sent on this network only.")}</p>
                    <label htmlFor="buyer-receiving-wallet" className="text-sm font-medium text-white">{isAr ? "عنوان محفظة الاستلام" : "Receiving Wallet Address"} <span className="text-red-300">*</span></label>
                    <Input id="buyer-receiving-wallet" dir="ltr" required autoComplete="off" spellCheck={false} placeholder={isAr ? `عنوان محفظة ${receivingNetwork}` : `${receivingNetwork} wallet address`} value={buyerInfo.receivingWalletAddress} onChange={(event) => onBuyerWalletChange(event.target.value)} className={`text-left font-mono ${buyerInfo.receivingWalletAddress && buyerWalletInvalid ? "border-red-500/80" : ""}`} aria-describedby="buyer-wallet-guidance" aria-invalid={buyerInfo.receivingWalletAddress ? buyerWalletInvalid : undefined} />
                    <p id="buyer-wallet-guidance" className={`text-xs ${buyerInfo.receivingWalletAddress && buyerWalletInvalid ? "text-red-300" : "text-[#9CA3AF]"}`}>
                      {currencyText(buyerInfo.receivingWalletAddress && buyerWalletValidationError ? buyerWalletValidationError : isAr ? `أدخل العنوان الذي تريد استلام USDT عليه عبر شبكة ${receivingNetwork}. سيبقى مخفياً عن البائع حتى يؤكد استلام الدفع.` : `Enter the address where you want to receive USDT on ${receivingNetwork}. It stays hidden from the seller until the seller confirms receiving payment.`)}
                    </p>
                  </div>
                </div>
                {isCardless ? <>
                  <label htmlFor="cardless-bank" className="text-sm font-medium">{isAr ? "البنك الذي أصدرت منه رمز السحب" : "Bank that issued your withdrawal code"} <span className="text-red-300">*</span></label>
                  <select id="cardless-bank" required disabled={isSubmittingPurchase} value={buyerInfo.cardlessBankName ?? ""} onChange={(event) => onBuyerDetailsChange?.({ cardlessBankName: event.target.value })} className="min-h-11 w-full rounded-lg border border-white/20 bg-[#111] px-3 text-white" aria-describedby="cardless-bank-help">
                    <option value="">{isAr ? "اختر بنك السحب" : "Choose the withdrawal bank"}</option>
                    {getCardlessWithdrawalBankOptions().map((bank) => <option key={bank.code} value={bank.name}>{locale === "ar" ? bank.nameAr : bank.name}</option>)}
                  </select>
                  <p id="cardless-bank-help" className="text-xs text-[#D1D5DB]">{currencyText(isAr ? "اختر البنك الذي أنشأت فيه الرمز. سيظهر للبائع ليعرف من أي صراف آلي يسحب المبلغ." : "Choose the bank where you generated the code. The seller will see which bank’s ATM to visit.")}</p>
                  <CardlessWithdrawalFields isAr={isAr} disabled={isSubmittingPurchase} phase="request"
                    code={buyerInfo.cardlessWithdrawalCode ?? ""} verificationKind={buyerInfo.cardlessVerificationKind ?? "id_number"} verificationValue={buyerInfo.cardlessVerificationValue ?? ""}
                    onCodeChange={(value) => onBuyerDetailsChange?.({ cardlessWithdrawalCode: value })}
                    onKindChange={(value) => onBuyerDetailsChange?.({ cardlessVerificationKind: value })}
                    onValueChange={(value) => onBuyerDetailsChange?.({ cardlessVerificationValue: value })} />
                </> : null}
                {requiresSafetyNotice ? (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100">
                    <p className="font-semibold text-[#FDE68A]">{isAr ? "إرشادات الأمان" : "Safety Guidelines"}</p>
                    <ul className="mt-1 list-disc space-y-1 ps-4 text-[#E5E7EB]">
                      <li>{isAr ? "التقِ في الأماكن العامة فقط." : "Meet only in public places."}</li><li>{isAr ? "اختر مكاناً توجد فيه كاميرات مراقبة." : "Prefer locations with security cameras."}</li><li>{isAr ? "التقِ خلال النهار قدر الإمكان." : "Meet during daylight when possible."}</li><li>{isAr ? "لا تكشف معلومات شخصية غير ضرورية." : "Do not reveal unnecessary personal information."}</li><li>{currencyText(isAr ? "تأكد من تحويل USDT قبل المغادرة." : "Confirm the USDT transfer before leaving.")}</li><li>{isAr ? "أبلغ فوراً عن أي سلوك مشبوه." : "Report suspicious behavior immediately."}</li>
                    </ul>
                    <label className="mt-2 inline-flex cursor-pointer items-start gap-2 text-[#E5E7EB]"><input type="checkbox" checked={safetyAcknowledged} onChange={(event) => onSafetyAcknowledgedChange(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-white/25 bg-black/40 text-[#C9A227] focus:ring-[#C9A227]" /><span>{isAr ? "قرأت إرشادات الخصوصية والأمان وفهمتها." : "I have read and understand the privacy and safety guidelines."}</span></label>
                    <p className="mt-1 text-[#D1D5DB]">{isAr ? "يجب على المشتري والبائع تأكيد هذه الإرشادات قبل بدء الصفقة." : "Both buyer and seller must acknowledge these guidelines before the trade can begin."}</p>
                    <p className="mt-1 text-[#D1D5DB]">{isAr ? <>اقرأ الإرشادات كاملة في <Link href="/safety-trust" locale={locale} className="text-[#93C5FD] underline underline-offset-2">مركز الأمان والثقة</Link>.</> : <>Read full guidance in the <Link href="/safety-trust" locale={locale} className="text-[#93C5FD] underline underline-offset-2">Safety & Trust Center</Link>.</>}</p>
                  </div>
                ) : null}
                {showVerificationCta ? (
                  <Card className="border-[#C9A227]/50 bg-gradient-to-br from-amber-500/15 via-black/60 to-[#C9A227]/10 shadow-[0_0_26px_rgba(201,162,39,0.22)]"><CardContent className="space-y-3 p-4"><div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 text-[#FDE68A]" /><div><p className="text-sm font-semibold text-[#FDE68A]">{isAr ? "⚠️ توثيق المشتري مطلوب" : "⚠️ Buyer Verification Required"}</p><p className="mt-1 text-xs text-[#E5E7EB]">{isAr ? "وثّق حسابك لإرسال هذا الطلب." : "Verify your account to send this request."}</p></div></div><div className="flex flex-col gap-2 sm:flex-row"><Button variant="exchange" type="button" className="w-full sm:w-auto" onClick={onGoToVerification} disabled={isRedirectingToVerification}>{isRedirectingToVerification ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}{isRedirectingToVerification ? (isAr ? "جارٍ الانتقال إلى التوثيق..." : "Redirecting to verification...") : (isAr ? "✅ وثّق الآن" : "✅ Verify Now")}</Button><button type="button" onClick={onGoToVerification} disabled={isRedirectingToVerification} className={`${isAr ? "text-right" : "text-left"} text-xs text-[#A9D8F3] underline underline-offset-2 transition hover:text-[#BCE3F7] disabled:cursor-not-allowed disabled:opacity-70`}>{isAr ? "الانتقال إلى التوثيق ←" : "Go to Verification →"}</button></div></CardContent></Card>
                ) : null}
                {statusMessage && !showVerificationCta ? <Card className="border-amber-500/30 bg-black/30"><ActionFeedback revealKey={statusMessageFeedbackKey} className="flex items-center gap-2 p-3 text-xs text-[#FDE68A]"><AlertTriangle className="h-3.5 w-3.5" /><span>{currencyText(statusMessage)}</span></ActionFeedback></Card> : null}
              </form>
            </div>
            <div className="shrink-0 border-t border-white/10 bg-[#0B0B0B]/95 px-5 py-3 sm:px-6 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="grid gap-2">
                {isCardless && <p id="atm-release-notice" className="text-sm leading-5 text-amber-100">
                  {isAr
                    ? "بإرسال الطلب، تسمح للبائع بسحب النقد. سيظهر له رمز السحب ورقم الهوية أو تاريخ الميلاد فور قبوله نفس الشروط. بعدها لا يمكنك الإلغاء العادي."
                    : "By submitting, you authorize this seller to withdraw the cash. They’ll see your code and ID number or birth date when they accept these terms. You can’t cancel normally after that."}
                </p>}
                <Button variant="exchange" type="submit" form="buy-usdt-form" data-atm-release={isCardless ? "on-acceptance" : undefined} aria-describedby={isCardless ? "atm-release-notice" : undefined} className="min-h-11 w-full" disabled={purchaseDisabled}>{isSubmittingPurchase ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}{isSubmittingPurchase ? (isAr ? "جارٍ الإرسال..." : "Submitting...") : priceMode === "buyer_offer" ? (isAr ? "إرسال عرض السعر" : "Submit Price Offer") : (isAr ? "بدء الصفقة" : "Start Trade")}</Button>
              </div>
              <Button type="button" variant="exchange-secondary" className="mt-2 min-h-11 w-full" disabled={isSubmittingPurchase} onClick={onClose}>{isAr ? "إلغاء" : "Cancel"}</Button>
            </div>
          </>
        ) : (
          <div className="px-5 pb-5 pt-4 sm:px-6"><div className="rounded-2xl border border-[#C9A227]/30 bg-[#C9A227]/10 p-4 text-sm"><p className="text-base font-semibold text-white">{currencyText(priceMode === "buyer_offer" ? (isAr ? "تم إرسال عرض السعر" : "Price Offer Submitted") : (isAr ? "تم إرسال الطلب" : "Request Submitted"))}</p><p className="mt-2 text-[#D1D5DB]">{brandText(priceMode === "buyer_offer" ? (isAr ? "تم إرسال سعرك إلى البائع. ستبدأ الصفقة بالسعر المتفق عليه إذا وافق البائع." : "Your price was sent to the seller. If accepted, the trade will continue at the agreed price.") : (isAr ? "استلمت Alpha Traders طلبك. سنربطك بالبائع المعتمد قريباً." : "Alpha Traders has received your request. We will connect you with the Approved Seller shortly."))}</p><div className="mt-4"><Button variant="exchange" onClick={onClose}>{isAr ? "إغلاق" : "Close"}</Button></div></div></div>
        )}
      </div>
    </div>
  );
}
