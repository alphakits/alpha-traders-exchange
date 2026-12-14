"use client";


import { CreateListingLabel } from "@/components/ui/create-listing-label";
import { formatListingCardUsdt } from "@alpha-traders/contracts";
import { brandText, currencyText, moneyText } from "@/components/ui/currency-text";
import { WiseAccountSelect, type WiseAccountSummary } from "./wise-account-select";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { listingMaximumForAvailableAmount, listingMaximumTracksAvailableAmount, sellerAtmRangeNotice } from "@/lib/listing-trade-limits";
import { isListingCommissionRequiredMessage } from "@/lib/listing-commission-policy";
import { effectiveListingMinimum } from "@alpha-traders/contracts";
import { DEFAULT_LISTING_MINIMUM, sellerListingRangeIssue, sellerListingHasTradeLock } from "@/lib/seller-listing-client";
import { groupOwnTrades } from "@/lib/trades-workspace";

import type { Dispatch, FormEvent, SetStateAction } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock3, Copy, Edit3, PauseCircle, PlayCircle, Store, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { GroupedDecimalInput } from "@/components/ui/grouped-decimal-input";
import { Textarea } from "@/components/ui/textarea";
import { DiscordShareAction, type DiscordListingSharingStatus } from "@/components/sections/usdt-exchange/discord-share-action";
import { sellerListingWorkspaceAnchor } from "@/lib/action-destinations";
import { getIsraeliBankDisplayName, getListingBankSelectionLimit, parseIsraeliBankSelection, serializeIsraeliBankSelection } from "@/lib/israeli-banks";
import { MARKETPLACE_PAYMENT_METHODS, MAX_LISTING_PAYMENT_METHODS, type MarketplacePaymentMethod } from "@/lib/marketplace-payment-methods";
import { LISTING_CHANGE_REASONS } from "@/lib/listing-change-reasons";
import { ensurePayoutBankIsSupported, syncListingBankSelection } from "@/lib/seller-listing-bank-selection";
import { cn } from "@/lib/utils";
import type { MarketplaceListing, PurchaseRequest, SupportedNetwork } from "@/types/alpha-exchange";
import type { SellerBankAccount } from "@/components/sections/usdt-exchange/usdt-exchange-page";

export type ListingEditForm = {
  availableAmount: string;
  maximumTradeFollowsAmount?: boolean;
  price: string;
  currency: string;
  network: SupportedNetwork;
  paymentMethods: string[];
  bankAccountId: string;
  bankName: string;
  bankTransferProvider?: "israeli_bank" | "wise";
  wiseAccountId?: string;
  minimumTrade: string;
  maximumTrade: string;
  sellerDescription: string;
  changeReason: string;
  changeExplanation: string;
};

type ListingEditOriginal = ListingEditForm;

export type SellerListingsWorkspacePortalProps = {
  wiseEnabled?: boolean;
  wiseAccounts?: WiseAccountSummary[];
  wiseAccountsLoading?: boolean;
  discordShareActionKey: string | null;
  discordSharing: DiscordListingSharingStatus | null;
  editingListingId: string | null;
  handleDiscordListingShare: (listing: MarketplaceListing) => Promise<void>;
  handleSellerListingDelete: (listing: MarketplaceListing) => Promise<void>;
  handleSellerListingDuplicate: (listing: MarketplaceListing) => Promise<void>;
  handleSellerListingEditSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  handleSellerListingRenew: (listing: MarketplaceListing) => Promise<void>;
  handleSellerListingStatus: (listing: MarketplaceListing, nextStatus: "active" | "paused") => Promise<void>;
  isAr: boolean;
  isListingActionBusy: (listingId: string) => boolean;
  isListingEditSubmitDisabled: boolean;
  isMobileViewport: boolean;
  isWorkspaceWidgetsLoading: boolean;
  listingActionKey: string | null;
  listingMutationNeedsRefresh?: boolean;
  isReloadingListings?: boolean;
  reloadSellerListings?: () => Promise<void>;
  listingEditAmount: number;
  listingEditBankAccountMismatch: boolean;
  listingEditForm: ListingEditForm;
  listingEditGuardTone: string;
  listingEditNeedsReason: boolean;
  listingEditPriceInvalid: boolean;
  listingEditPriceValid: boolean;
  listingEditReasonValid: boolean;
  listingEditRequiresBank: boolean;
  listingEditRequiresBankAccount: boolean;
  listingEditSelectedBanks: string[];
  listingEditSelectedMethods: MarketplacePaymentMethod[];
  listingEditTradeRangeInvalid: boolean;
  locale: "ar" | "en";
  marketPricePerUsdt: number;
  marketReferenceAvailable: boolean;
  maxAllowedListingPrice: number;
  myListings: MarketplaceListing[];
  scrollToCreateListingSection: () => boolean;
  sellerBankAccounts: SellerBankAccount[];
  sellerBankAccountsLoading: boolean;
  sellerDashboardListingsTarget: HTMLDivElement | null;
  sellerExpandedListingId: string | null;
  sellerListingsExpanded: boolean;
  sellerRequests: PurchaseRequest[];
  sellerWorkspaceMessage: string | null;
  sellerWorkspaceMessageFeedbackKey?: number;
  setEditingListingId: Dispatch<SetStateAction<string | null>>;
  setListingEditForm: Dispatch<SetStateAction<ListingEditForm>>;
  setListingEditOriginal: Dispatch<SetStateAction<ListingEditOriginal | null>>;
  setSellerExpandedListingId: Dispatch<SetStateAction<string | null>>;
  setSellerListingsExpanded: Dispatch<SetStateAction<boolean>>;
  shortListingRef: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").shortListingRef;
  sortedDashboardListings: MarketplaceListing[];
  ISRAELI_BANKS: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").ISRAELI_BANKS;
  formatIls: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").formatIls;
  listingChangeReasonLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").listingChangeReasonLabel;
  listingStatusLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").listingStatusLabel;
  normalizeDecimalInput: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").normalizeDecimalInput;
  normalizePaymentMethodList: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").normalizePaymentMethodList;
  paymentMethodEmoji: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").paymentMethodEmoji;
  paymentMethodLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").paymentMethodLabel;
  renderBankLogo: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").renderBankLogo;
  requiresBankSelection: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").requiresBankSelection;
  toNumber: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").toNumber;
  toggleSelection: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").toggleSelection;
};

export function SellerListingsWorkspacePortal(props: SellerListingsWorkspacePortalProps) {
  const {
    discordShareActionKey,
    discordSharing,
    editingListingId,
    handleDiscordListingShare,
    handleSellerListingDelete,
    handleSellerListingDuplicate,
    handleSellerListingEditSubmit,
    handleSellerListingRenew,
    handleSellerListingStatus,
    isAr,
    isListingActionBusy,
    isListingEditSubmitDisabled,
    isMobileViewport,
    isWorkspaceWidgetsLoading,
    listingActionKey,
    listingEditAmount,
    listingEditBankAccountMismatch,
    listingEditForm,
    listingEditGuardTone,
    listingEditNeedsReason,
    listingEditPriceInvalid,
    listingEditPriceValid,
    listingEditReasonValid,
    listingEditRequiresBank,
    listingEditRequiresBankAccount,
    listingEditSelectedBanks,
    listingEditSelectedMethods,
    listingEditTradeRangeInvalid,
    locale,
    marketPricePerUsdt,
    marketReferenceAvailable,
    maxAllowedListingPrice,
    myListings,
    scrollToCreateListingSection,
    sellerBankAccounts,
    sellerBankAccountsLoading,
    sellerDashboardListingsTarget,
    sellerExpandedListingId,
    sellerListingsExpanded,
    sellerRequests,
    sellerWorkspaceMessage,
    sellerWorkspaceMessageFeedbackKey,
    setEditingListingId,
    setListingEditForm,
    setListingEditOriginal,
    setSellerExpandedListingId,
    setSellerListingsExpanded,
    shortListingRef,
    sortedDashboardListings,
    ISRAELI_BANKS,
    formatIls,
    listingChangeReasonLabel,
    listingStatusLabel,
    normalizeDecimalInput,
    normalizePaymentMethodList,
    paymentMethodEmoji,
    paymentMethodLabel,
    renderBankLogo,
    requiresBankSelection,
    toNumber,
    toggleSelection,
  } = props;

  const bankSelectionLimit = getListingBankSelectionLimit(listingEditSelectedMethods);
  const rangeIssue = editingListingId ? sellerListingRangeIssue(listingEditForm, isAr) : null;
  const atmNotice = !rangeIssue && !listingEditTradeRangeInvalid && listingEditSelectedMethods?.length
    ? sellerAtmRangeNotice({ ...listingEditForm, minimumTrade: listingEditForm.minimumTrade || DEFAULT_LISTING_MINIMUM }, listingEditSelectedMethods, isAr) : null;
  const noPaymentAmount = Boolean(atmNotice && listingEditSelectedMethods.length === 1);
  return (() => {
          const sellerListingsWorkspace = (
          <Card
            id="my-listings-section"
            tabIndex={-1}
            className="scroll-mt-24 border-white/10 bg-[#0B0B0B]/90"
          >
            <CardHeader>
              {sellerWorkspaceMessage ? (
                <ActionFeedback revealKey={sellerWorkspaceMessageFeedbackKey} as="p" role="status" aria-live="polite" className={cn("rounded-xl border border-white/20 bg-white/5 p-3 text-sm text-white", isListingCommissionRequiredMessage(sellerWorkspaceMessage) && "commission-notice commission-surface")}>{currencyText(sellerWorkspaceMessage)}</ActionFeedback>
              ) : null}
              {props.listingMutationNeedsRefresh ? (
                <Button type="button" size="sm" variant="exchange-secondary" disabled={props.isReloadingListings} onClick={() => void props.reloadSellerListings?.()}>
                  {props.isReloadingListings ? (isAr ? "جارٍ إعادة التحميل..." : "Reloading...") : (isAr ? "إعادة تحميل العروض" : "Reload listings")}
                </Button>
              ) : null}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>{isAr ? "قائمتي" : "My Listings"}</CardTitle>
                  <CardDescription>{isAr ? "عدّل عروضك أو أوقفها أو جدّدها." : "Edit, pause, or renew your listings."}</CardDescription>
                </div>
                {sortedDashboardListings.length ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="exchange-secondary"
                    className="h-9 w-full sm:w-auto"
                    onClick={() => {
                      const newestListing = sortedDashboardListings[0];
                      setSellerListingsExpanded(true);
                      setSellerExpandedListingId(newestListing?.id ?? null);
                      window.requestAnimationFrame(() => {
                        if (!newestListing) return;
                        document.getElementById(sellerListingWorkspaceAnchor(newestListing))?.focus({ preventScroll: true });
                      });
                    }}
                  >
                    {isAr ? "إدارة العروض" : "Manage Listings"}
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {isWorkspaceWidgetsLoading ? (
                Array.from({ length: 2 }).map((_, index) => (
                  <div key={`my-listings-skeleton-${index}`} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="h-3 w-32 animate-pulse rounded bg-white/10" />
                    <div className="mt-3 h-4 w-full animate-pulse rounded bg-white/10" />
                    <div className="mt-2 h-4 w-4/5 animate-pulse rounded bg-white/10" />
                  </div>
                ))
              ) : null}
              {!isWorkspaceWidgetsLoading && myListings.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-black/20 p-5 text-center shadow-[0_8px_24px_rgba(2,6,23,0.35)]">
                  <Store className="mx-auto h-5 w-5 text-[#C9A227]" />
                  <p className="mt-2 text-sm font-medium text-white">{isAr ? "ليس لديك عروض نشطة حتى الآن" : "You don’t have any active listings yet."}</p>
                  <p className="mt-1 text-xs text-[#9CA3AF]">{isAr ? "أنشئ عرضًا لاستقبال الطلبات." : "Create a listing to receive requests."}</p>
                  <Button variant="exchange" type="button" size="sm" className="mt-3 seller-cta" onClick={() => { void scrollToCreateListingSection(); }}>
                    <CreateListingLabel>{isAr ? "إنشاء عرض" : "Create Listing"}</CreateListingLabel>
                  </Button>
                </div>
              ) : null}
              {(sellerListingsExpanded
                ? sortedDashboardListings
                : sortedDashboardListings.slice(0, isMobileViewport ? 1 : 2)
              ).map((listing) => {
                const requestsCount = sellerRequests.filter((request) => request.listingId === listing.id).length;
                const listingBusy = isListingActionBusy(listing.id);
                const isDashboardListingExpanded = sellerExpandedListingId === listing.id;
                const isAwaitingApproval = listing.status === "draft" && listing.approvalStatus === "pending";
                const isLockedForActiveTrade = sellerListingHasTradeLock(listing);
                const cannotChangeListing = isLockedForActiveTrade || ["completed", "cancelled", "closed"].includes(listing.status);
                const needsRenewal = listing.status === "expired" || Date.parse(listing.expiresAt ?? "") <= Date.now();
                const activeTradeId = listing.activeTradeRequestId || groupOwnTrades(sellerRequests, listing.sellerId, "seller").active
                  .find(request => request.listingId === listing.id && request.status !== "pending")?.id;
                const listingPaymentMethods = normalizePaymentMethodList(listing.paymentMethods, listing.paymentMethod)
                  .map((method) => `${paymentMethodLabel(method, isAr)}${listing.bankTransferProvider === "wise" && method === "Bank Transfer" ? " · Wise · USD" : ""}`)
                  .join(isAr ? "، " : ", ") || (isAr ? "غير محدد" : "Not set");
                const listingAttention = isAwaitingApproval
                  ? (isAr ? "بانتظار موافقة الإدارة" : "Awaiting admin approval")
                  : isLockedForActiveTrade
                    ? (isAr ? "مقفل بسبب صفقة نشطة" : "Active trade lock")
                    : listing.status === "paused"
                      ? (isAr ? "متوقف مؤقتاً" : "Paused")
                      : listing.status === "active"
                        ? (isAr ? "مباشر" : "Live")
                        : listingStatusLabel(listing.status, isAr);
                const listingRequiredAction = isAwaitingApproval
                  ? (isAr ? "انتظر موافقة Alpha Traders" : "Wait for Alpha Traders approval")
                  : isLockedForActiveTrade
                    ? (isAr ? "أكمل الصفقة النشطة" : "Complete the active trade")
                    : needsRenewal && ["active", "paused", "expired"].includes(listing.status)
                      ? (isAr ? "جدّد العرض لتحديث صلاحيته وإظهاره للمشترين" : "Renew to restore a future expiry and go live")
                    : listing.status === "paused"
                      ? (isAr ? "استأنف عندما تكون جاهزاً" : "Resume when ready")
                      : listing.status === "active"
                        ? (isAr ? "راقب طلبات الشراء" : "Monitor purchase requests")
                        : (isAr ? "راجع حالة العرض" : "Review listing status");
                return (
                  <div
                    id={sellerListingWorkspaceAnchor(listing)}
                    key={listing.id}
                    tabIndex={-1}
                    data-seller-compact-listing="true"
                    data-listing-id={listing.id}
                    data-preserve-number-format
                    className="scroll-mt-24 overflow-hidden rounded-2xl border border-white/10 bg-black/20 transition-all duration-200 hover:border-[#C9A227]/30"
                  >
                    <button
                      type="button"
                      className="grid w-full gap-2 px-3 py-3 text-start transition hover:bg-white/[0.03] sm:grid-cols-[1.15fr_0.8fr_0.7fr_1fr_1fr_auto] sm:items-center"
                      aria-expanded={isDashboardListingExpanded}
                      aria-controls={`seller-listing-details-${listing.id}`}
                      onClick={() => setSellerExpandedListingId((current) => current === listing.id ? null : listing.id)}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">{isAr ? "العرض" : "Listing"} {currencyText(shortListingRef(listing))}</p>
                        <p className="mt-0.5 text-xs text-[#9CA3AF]">{currencyText(listingAttention)}</p>
                      </div>
                      <p className="text-xs text-[#D1D5DB]"><span className="text-[#9CA3AF]">{currencyText(isAr ? "الكمية " : "Amount ")}</span>{currencyText(`${formatListingCardUsdt(listing.availableAmount)} USDT`, { groupQuantities: true, preserveMoneyPrecision: true })}</p>
                        <p className="text-xs text-[#D1D5DB]"><span className="text-[#9CA3AF]">{currencyText(isAr ? "السعر " : "Price ")}</span>{currencyText(listing.currency === "USD" ? `${toNumber(listing.price).toFixed(2)} USD` : formatIls(toNumber(listing.price)), { groupQuantities: true, preserveMoneyPrecision: true })}</p>
                      <p className="min-w-0 truncate text-xs text-[#D1D5DB]" title={listingPaymentMethods}><span className="text-[#9CA3AF]">{isAr ? "الدفع " : "Payment "}</span>{currencyText(listingPaymentMethods)}</p>
                      <p className={cn("text-xs font-medium", isAwaitingApproval || isLockedForActiveTrade ? "text-amber-200" : "text-[#BFDBFE]")}>{brandText(listingRequiredAction)}</p>
                      <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#F4D87A]">{isDashboardListingExpanded ? (isAr ? "إغلاق" : "Close") : (isAr ? "إدارة" : "Manage")}<ChevronDown className={cn("h-4 w-4 transition-transform", isDashboardListingExpanded && "rotate-180")} /></span>
                    </button>
                    <div
                      id={`seller-listing-details-${listing.id}`}
                      className={cn(
                        "border-t border-white/10 px-3 pb-3 pt-3",
                        !isDashboardListingExpanded && "hidden",
                      )}
                    >
                    {listing.status === "draft" && listing.approvalStatus === "pending" ? (
                      <p className="mb-3 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-100">
                        {brandText(isAr ? "بانتظار الموافقة. العرض غير ظاهر للمشترين بعد." : "Pending approval. Buyers cannot see this listing yet.")}
                      </p>
                    ) : null}
                    <div className="grid gap-2 rounded-xl border border-white/10 bg-black/20 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                      <p>{isAr ? "الحالة" : "Status"}: <span className="text-white">{currencyText(listingStatusLabel(listing.status, isAr))}</span></p>
                      <p>{isAr ? "الإجراء المطلوب" : "Required action"}: <span className="text-white">{brandText(listingRequiredAction)}</span></p>
                      <p>{isAr ? "طلبات الشراء" : "Purchase requests"}: <span className="text-white">{requestsCount}</span></p>
                      <p>{isAr ? "آخر نشاط" : "Last activity"}: <span className="text-white">{new Date(listing.updatedAt || listing.createdAt).toLocaleString(isAr ? "ar-IL" : "en-IL")}</span></p>
                    </div>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
                      <DiscordShareAction
                        listing={listing}
                        sharing={discordSharing}
                        busy={discordShareActionKey === listing.id}
                        locale={locale}
                        onShare={(selected) => {
                          void handleDiscordListingShare(selected);
                        }}
                      />
                    </div>
                    {isLockedForActiveTrade ? (
                      <div className="mt-3 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-sm text-amber-100">
                        <p>{isAr ? "التعديل والإيقاف والتجديد والإزالة مقفلة لحماية شروط الصفقة النشطة. أكمل الصفقة في غرفة التداول أولاً." : "Edit, pause, renew and remove are locked to protect the active trade’s agreed terms. Complete the trade in its room first."}</p>
                        {activeTradeId ? <a className="mt-2 inline-flex min-h-11 items-center rounded-lg border border-amber-300/40 px-3 font-semibold underline underline-offset-4" href={`/${locale}/trade-room/${encodeURIComponent(activeTradeId)}`}>{isAr ? "فتح غرفة التداول" : "Open trade room"}</a>
                          : <p className="mt-2">{isAr ? "افتح صفقاتك النشطة من لوحة البائع لمتابعة الصفقة." : "Open Active Trades from your seller dashboard to continue the trade."}</p>}
                      </div>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="exchange-secondary"
                        className="min-h-11"
                        disabled={listingBusy || cannotChangeListing}
                        onClick={() => {
                          setEditingListingId(listing.id);
                          const editForm: ListingEditForm = {
                            availableAmount: listing.availableAmount,
                            price: listing.price,
                            currency: listing.currency,
                            network: listing.network,
                            paymentMethods: normalizePaymentMethodList(listing.paymentMethods, listing.paymentMethod),
                            bankAccountId: listing.bankAccountId ?? "",
                            bankName: listing.bankName ?? "",
                            bankTransferProvider: listing.bankTransferProvider ?? "israeli_bank",
                            wiseAccountId: listing.wiseAccountId ?? "",
                            minimumTrade: effectiveListingMinimum(listing.minimumTrade) ?? DEFAULT_LISTING_MINIMUM,
                            maximumTrade: listingMaximumForAvailableAmount(listing),
                            maximumTradeFollowsAmount: listingMaximumTracksAvailableAmount({
                              availableAmount: listing.availableAmount, maximumTrade: listingMaximumForAvailableAmount(listing),
                            }),
                            sellerDescription: listing.sellerDescription ?? "",
                            changeReason: "",
                            changeExplanation: "",
                          };
                          const preparedForm = listing.bankTransferProvider === "wise" ? editForm : syncListingBankSelection(editForm, sellerBankAccounts);
                          setListingEditForm(preparedForm);
                          setListingEditOriginal(editForm);
                        }}
                      >
                        <Edit3 className="h-4 w-4" />
                        {isAr ? "تعديل" : "Edit"}
                      </Button>
                      {listing.status === "paused" && !needsRenewal ? (
                        <Button type="button" size="sm" variant="exchange-secondary" className="min-h-11" disabled={listingBusy || cannotChangeListing} onClick={() => void handleSellerListingStatus(listing, "active")}>
                          <PlayCircle className="h-4 w-4" />
                          {listingActionKey === `${listing.id}:resume` ? (isAr ? "جارٍ الاستئناف..." : "Resuming...") : (isAr ? "استئناف" : "Resume")}
                        </Button>
                      ) : listing.status === "active" ? (
                        <Button type="button" size="sm" variant="exchange-secondary" className="min-h-11" disabled={listingBusy || cannotChangeListing} onClick={() => void handleSellerListingStatus(listing, "paused")}>
                          <PauseCircle className="h-4 w-4" />
                          {listingActionKey === `${listing.id}:pause` ? (isAr ? "جارٍ الإيقاف..." : "Pausing...") : (isAr ? "إيقاف مؤقت" : "Pause")}
                        </Button>
                      ) : null}
                      {["active", "paused", "expired", "matched", "in_trade"].includes(listing.status) ? (
                        <Button type="button" size="sm" variant="exchange-secondary" className="min-h-11" disabled={listingBusy || cannotChangeListing} onClick={() => void handleSellerListingRenew(listing)}>
                          <Clock3 className="h-4 w-4" />
                          {listingActionKey === `${listing.id}:renew` ? (isAr ? "جارٍ التجديد..." : "Renewing...") : (isAr ? "تجديد" : "Renew")}
                        </Button>
                      ) : null}
                      <Button type="button" size="sm" variant="exchange-secondary" className="min-h-11" disabled={listingBusy || cannotChangeListing} onClick={() => void handleSellerListingDelete(listing)}>
                        <Trash2 className="h-4 w-4" />
                        {listingActionKey === `${listing.id}:delete` ? (isAr ? "جارٍ الحذف..." : "Deleting...") : (isAr ? "حذف" : "Delete")}
                      </Button>
                      <Button type="button" size="sm" variant="exchange-secondary" className="min-h-11" disabled={listingBusy} onClick={() => void handleSellerListingDuplicate(listing)}>
                        <Copy className="h-4 w-4" />
                        {listingActionKey === `${listing.id}:duplicate` ? (isAr ? "جارٍ النسخ..." : "Duplicating...") : (isAr ? "نسخ العرض" : "Duplicate Listing")}
                      </Button>
                    </div>
                    {editingListingId === listing.id ? (
                      <form className="mt-3 grid gap-2 md:grid-cols-4" onSubmit={event => rangeIssue || noPaymentAmount ? event.preventDefault() : handleSellerListingEditSubmit(event)}>
                        {props.wiseEnabled || listingEditForm.bankTransferProvider === "wise" ? <div className="space-y-2 md:col-span-4"><label htmlFor="edit-bank-provider" className="block text-sm">{isAr ? "مسار الدفع والعملة" : "Payment route and currency"}</label><select id="edit-bank-provider" value={listingEditForm.bankTransferProvider ?? "israeli_bank"} onChange={event => setListingEditForm(previous => ({ ...previous, bankTransferProvider: event.target.value as "israeli_bank" | "wise", currency: event.target.value === "wise" ? "USD" : "ILS", price: "", paymentMethods: ["Bank Transfer"], wiseAccountId: "", bankAccountId: "", bankName: "" }))} className="min-h-11 w-full rounded-lg border border-white/20 bg-[#111] px-3"><option className="currency-money" value="israeli_bank">{isAr ? "الطرق المحلية · ILS" : "Local payment methods · ILS"}</option><option className="currency-money" value="wise" disabled={!props.wiseEnabled}>{isAr ? "تحويل بنكي ← Wise · USD (مسودة)" : "Bank transfer → Wise · USD (draft)"}</option></select></div> : null}
                        <GroupedDecimalInput className="currency-money" aria-invalid={rangeIssue?.field === "availableAmount" || undefined} aria-describedby={rangeIssue?.field === "availableAmount" ? "edit-minimum-help" : undefined} value={listingEditForm.availableAmount} onValueChange={(availableAmount) => {
                          setListingEditForm((prev) => {
                            // Remember explicit intent through intermediate keystrokes such as 7 → 70 → 700 → 7000.
                            const followsAmount = prev.maximumTradeFollowsAmount ?? listingMaximumTracksAvailableAmount(prev);
                            return { ...prev, availableAmount, maximumTradeFollowsAmount: followsAmount,
                              maximumTrade: followsAmount ? availableAmount : prev.maximumTrade };
                          });
                        }} placeholder={isAr ? "الكمية المتاحة" : "Available Amount"} />
                        <div className="space-y-2">
                          <GroupedDecimalInput
                            value={listingEditForm.price}
                            normalize={normalizeDecimalInput}
                            onValueChange={(price) => setListingEditForm((prev) => ({ ...prev, price }))}
                            placeholder={isAr ? "السعر" : "Price"}
                            className={`currency-money ${`transition-all duration-200 ${
                              listingEditPriceInvalid
                                ? "border-red-500/85 shadow-[0_0_0_3px_rgba(239,68,68,0.2)]"
                                : listingEditPriceValid
                                  ? "border-emerald-500/80 shadow-[0_0_0_3px_rgba(16,185,129,0.16)]"
                                  : ""
                            }`}`}
                          />
                          <p className={`text-xs transition-colors duration-200 ${
                            listingEditPriceInvalid ? "text-red-300" : listingEditPriceValid ? "text-emerald-300" : "text-[#9CA3AF]"
                          }`}>
                            {currencyText(listingEditForm.bankTransferProvider === "wise" ? (isAr ? "السعر بالدولار USD لكل USDT." : "Price in USD per USDT.") : !marketReferenceAvailable ? (isAr ? "بانتظار سعر USD/ILS محدّث" : "Waiting for a fresh USD/ILS quote") : listingEditPriceInvalid
                              ? (isAr ? `السعر يتجاوز الحد الأقصى المسموح (${formatIls(maxAllowedListingPrice)}).` : `Price exceeds maximum allowed (${formatIls(maxAllowedListingPrice)}).`)
                              : listingEditPriceValid
                                ? (isAr ? `السعر صالح. الحد الأقصى المسموح هو ${formatIls(maxAllowedListingPrice)}.` : `Valid price. Maximum allowed is ${formatIls(maxAllowedListingPrice)}.`)
                                : (isAr ? `أدخل سعراً لا يتجاوز ${formatIls(maxAllowedListingPrice)}.` : `Enter a price up to ${formatIls(maxAllowedListingPrice)}.`))}
                          </p>
                        </div>
                        <Input className="currency-money" aria-label={isAr ? "العملة" : "Currency"} readOnly={listingEditForm.bankTransferProvider === "wise"} value={listingEditForm.currency} onChange={(event) => setListingEditForm((prev) => ({ ...prev, currency: event.target.value }))} placeholder={isAr ? "العملة" : "Currency"} />
                        <select className="flex h-11 w-full rounded-xl border border-white/15 bg-[#101010] px-3 py-2 text-sm text-white" value={listingEditForm.network} onChange={(event) => setListingEditForm((prev) => ({ ...prev, network: event.target.value as SupportedNetwork }))}>
                          <option value="TRC20">TRC20</option>
                          <option value="ERC20">ERC20</option>
                          <option value="BEP20">BEP20</option>
                          <option value="SOL">SOL</option>
                        </select>
                        <GroupedDecimalInput className="currency-money" aria-invalid={rangeIssue?.field === "minimumTrade" || undefined} aria-describedby="edit-minimum-help" value={listingEditForm.minimumTrade} onValueChange={(minimumTrade) => setListingEditForm((prev) => ({ ...prev, minimumTrade }))} placeholder={isAr ? "الحد الأدنى للصفقة" : "Minimum Trade"} />
                        <GroupedDecimalInput className="currency-money" aria-invalid={rangeIssue?.field === "maximumTrade" || undefined} aria-describedby={rangeIssue?.field === "maximumTrade" ? "edit-minimum-help" : undefined} value={listingEditForm.maximumTrade} onValueChange={(maximumTrade) => {
                          setListingEditForm((prev) => ({ ...prev, maximumTrade,
                            maximumTradeFollowsAmount: listingMaximumTracksAvailableAmount({ availableAmount: prev.availableAmount, maximumTrade }) }));
                        }} placeholder={isAr ? "الحد الأقصى للصفقة" : "Maximum Trade"} />
                        <p id="edit-minimum-help" role={rangeIssue ? "alert" : undefined} className={cn("text-sm md:col-span-4", rangeIssue ? "text-amber-200" : "text-[#9CA3AF]")}>
                          {currencyText(rangeIssue?.message ?? (isAr
                            ? `الحد الأدنى ${DEFAULT_LISTING_MINIMUM} USDT. اترك الحقل فارغًا لاعتماده أو أدخل مبلغًا أعلى.`
                            : `Leave blank for the ${DEFAULT_LISTING_MINIMUM} USDT minimum or enter a higher amount.`), { preserveMoneyPrecision: true })}
                        </p>
                        <div className="md:col-span-2 rounded-2xl border border-white/10 bg-black/20 p-3">
                          <p className="text-xs uppercase tracking-[0.12em] text-[#9CA3AF]">{isAr ? "طريقة الدفع" : "Payment Method"} *</p>
                          {atmNotice ? <p role="status" className="mt-2 text-sm text-amber-200">{currencyText(atmNotice)}</p> : null}
                          <div className="mt-2 grid gap-2 md:grid-cols-3">
                            {MARKETPLACE_PAYMENT_METHODS.map((method) => {
                              const selected = listingEditSelectedMethods.includes(method);
                              return (
                                <button
                                  key={`${listing.id}-method-${method}`}
                                  type="button"
                                  disabled={listingEditForm.bankTransferProvider === "wise" && method !== "Bank Transfer"}
                                  aria-pressed={selected}
                                  onClick={() => setListingEditForm((prev) => {
                                    if (prev.bankTransferProvider === "wise") return { ...prev, paymentMethods: ["Bank Transfer"] };
                                    const nextMethods = toggleSelection(prev.paymentMethods, method, MAX_LISTING_PAYMENT_METHODS, true);
                                    return syncListingBankSelection({
                                      ...prev,
                                      paymentMethods: nextMethods,
                                      bankName: requiresBankSelection(nextMethods) ? prev.bankName : "",
                                    }, sellerBankAccounts);
                                  })}
                                  className={`rounded-xl p-2.5 text-start ${
                                    selected
                                      ? "exchange-action-primary"
                                      : "exchange-action-secondary"
                                  }`}
                                >
                                  <p className="text-xs font-medium text-white">{currencyText(paymentMethodEmoji(method))} {currencyText(paymentMethodLabel(method, isAr))}</p>
                                </button>
                              );
                            })}
                          </div>
                          <p className="mt-2 text-xs text-[#9CA3AF]">{isAr ? `اختر حتى ${MAX_LISTING_PAYMENT_METHODS} طرق.` : `Select up to ${MAX_LISTING_PAYMENT_METHODS} methods.`}</p>
                        </div>
                        <Textarea className="md:col-span-2" value={listingEditForm.sellerDescription} onChange={(event) => setListingEditForm((prev) => ({ ...prev, sellerDescription: event.target.value }))} aria-label={isAr ? "وصف البائع" : "Seller description"} placeholder={isAr ? "وصف البائع" : "Seller Description"} />
                        {listingEditForm.bankTransferProvider === "wise" ? <div className="md:col-span-4"><WiseAccountSelect id="edit-wise-account" locale={locale} purpose="receiving" accounts={props.wiseAccounts ?? []} loading={props.wiseAccountsLoading} value={listingEditForm.wiseAccountId ?? ""} onChange={wiseAccountId => setListingEditForm(previous => ({ ...previous, wiseAccountId }))} /></div> : null}
                        {listingEditRequiresBank ? (
                        <div className="md:col-span-4 rounded-2xl border border-white/10 bg-black/20 p-3">
                          <p className="text-xs uppercase tracking-[0.12em] text-[#9CA3AF]">{listingEditRequiresBankAccount ? (isAr ? "البنوك المدعومة" : "Supported banks") : (isAr ? "بنوك السحب بلا بطاقة" : "Cardless withdrawal banks")} *</p>
                          <p className="mt-1 text-xs text-[#D1D5DB]">{listingEditRequiresBankAccount
                            ? (isAr ? `اختر حتى ${bankSelectionLimit} بنوك تقبل التحويل منها.` : `Choose up to ${bankSelectionLimit} banks you accept transfers from.`)
                            : (isAr ? `اختر حتى ${bankSelectionLimit} بنوك يمكنك استلام السحب بلا بطاقة منها. لا تحتاج إلى إدخال تفاصيل حسابك البنكي.` : `Choose up to ${bankSelectionLimit} banks where you can collect cardless withdrawals. No personal bank account details are needed.`)}</p>
                          <div className="mt-2 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                            {ISRAELI_BANKS.map((bank) => {
                              const selected = listingEditSelectedBanks.includes(bank.name);
                              return (
                                <button
                                  key={`${listing.id}-${bank.id}`}
                                  type="button"
                                  aria-pressed={selected}
                                  disabled={!selected && listingEditSelectedBanks.length >= bankSelectionLimit}
                                  onClick={() => setListingEditForm((prev) => {
                                    const nextBanks = toggleSelection(parseIsraeliBankSelection(prev.bankName), bank.name, bankSelectionLimit);
                                    return { ...prev, bankName: serializeIsraeliBankSelection(nextBanks) };
                                  })}
                                  className={`rounded-xl border p-2 text-start disabled:opacity-50 transition-all duration-200 ${
                                    selected
                                      ? "exchange-action-primary"
                                      : "exchange-action-secondary"
                                  }`}
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/15 bg-black/35">
                                      {renderBankLogo(bank)}
                                    </span>
                                    <div>
                                      <p className="text-xs font-medium text-white">{currencyText(getIsraeliBankDisplayName(bank.name, locale))}</p>
                                      <p className="text-[10px] text-[#9CA3AF]">{bank.code}</p>
                                    </div>
                                  </div>
                                  {selected ? <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#93C5FD]">{isAr ? "محدد" : "Selected"}</p> : null}
                                </button>
                              );
                            })}
                          </div>
                          {listingEditSelectedBanks.length ? <p className="mt-2 text-xs text-[#93C5FD]">{isAr ? "المحدد" : "Selected"}: {currencyText(listingEditSelectedBanks.map((bankName) => getIsraeliBankDisplayName(bankName, locale)).join(isAr ? "، " : ", "))}</p> : null}
                        </div>
                        ) : null}
                        {listingEditRequiresBankAccount ? (
                        <div className="md:col-span-4 rounded-2xl border border-white/10 bg-black/20 p-3">
                          <p className="text-xs uppercase tracking-[0.12em] text-[#9CA3AF]">{isAr ? "الحساب البنكي لاستلام الدفعات" : "Payout bank account"} *</p>
                          {sellerBankAccountsLoading ? (
                            <p className="mt-2 text-xs text-[#D1D5DB]">{isAr ? "جارٍ تحميل حساباتك البنكية المحفوظة..." : "Loading your saved bank accounts..."}</p>
                          ) : sellerBankAccounts.length === 0 ? (
                            <p className="mt-2 text-xs text-amber-300">
                              {isAr ? <>لم يتم العثور على حسابات بنكية محفوظة. أضف حساباً في <a href={`/${locale}/settings?tab=profile#seller-bank-accounts`} className="text-[#93C5FD] underline underline-offset-2">الإعدادات</a> قبل حفظ العرض.</> : <>No saved bank accounts found. Add one in <a href={`/${locale}/settings?tab=profile#seller-bank-accounts`} className="text-[#93C5FD] underline underline-offset-2">Settings</a> before saving this listing.</>}
                            </p>
                          ) : (
                            <>
                              <select
                                className="exchange-select mt-2 flex h-11 w-full rounded-xl border border-white/15 bg-[#101010] px-3 py-2 text-sm text-white"
                                value={listingEditForm.bankAccountId}
                                onChange={(event) => setListingEditForm((prev) => {
                                  const bankAccountId = event.target.value;
                                  const selectedAccount = sellerBankAccounts.find((account) => account.id === bankAccountId);
                                  const nextBanks = ensurePayoutBankIsSupported(
                                    parseIsraeliBankSelection(prev.bankName),
                                    selectedAccount?.bankName,
                                    bankSelectionLimit,
                                  );
                                  return {
                                    ...prev,
                                    bankAccountId,
                                    bankName: serializeIsraeliBankSelection(nextBanks),
                                  };
                                })}
                              >
                                <option value="">{isAr ? "اختر حساباً بنكياً" : "Select bank account"}</option>
                                {sellerBankAccounts.map((account) => (
                                  <option key={account.id} value={account.id}>
                                    {`${getIsraeliBankDisplayName(account.bankName, locale)} • ${account.maskedAccountNumber ?? `****${account.accountLast4}`}${account.isDefault ? (isAr ? " (افتراضي)" : " (Default)") : ""}`}
                                  </option>
                                ))}
                              </select>
                              <p className="mt-2 text-xs text-[#9CA3AF]">{isAr ? "لن يرى المشترون رقم حسابك الكامل أبداً." : "Buyers never see your full account number."}</p>
                            </>
                          )}
                        </div>
                        ) : null}
                        {listingEditNeedsReason ? (
                          <div className="md:col-span-4 rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] p-3">
                            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#FDE68A]">{isAr ? "سبب التغيير" : "Reason for change"} <span className="text-red-300">*</span></p>
                            <p className="mt-1 text-xs text-[#D1D5DB]">{currencyText(isAr ? "يتم تسجيل تعديل الكمية أو السعر أو التوفر لضمان الشفافية في السوق." : "Editing amount, price, or availability is recorded for marketplace accountability.")}</p>
                            <div className="mt-2 grid gap-2 md:grid-cols-2">
                              <select
                                aria-label={isAr ? "سبب تغيير العرض" : "Reason for listing change"}
                                className={cn(
                                  "flex h-11 w-full rounded-xl border bg-[#101010] px-3 py-2 text-sm text-white",
                                  listingEditForm.changeReason ? "border-emerald-500/60" : "border-red-500/70",
                                )}
                                value={listingEditForm.changeReason}
                                onChange={(event) => setListingEditForm((prev) => ({ ...prev, changeReason: event.target.value }))}
                              >
                                <option value="">{isAr ? "اختر سبباً…" : "Select a reason…"}</option>
                                {LISTING_CHANGE_REASONS.map((reason) => (
                                  <option key={reason} value={reason}>{listingChangeReasonLabel(reason, isAr)}</option>
                                ))}
                              </select>
                              <Input
                                aria-label={isAr ? "شرح التغيير" : "Change explanation"}
                                placeholder={isAr ? "اشرح هذا التغيير باختصار" : "Briefly explain this change"}
                                value={listingEditForm.changeExplanation}
                                onChange={(event) => setListingEditForm((prev) => ({ ...prev, changeExplanation: event.target.value }))}
                                className={listingEditForm.changeExplanation.trim().length >= 5 ? "border-emerald-500/60" : "border-red-500/70"}
                              />
                            </div>
                            {!listingEditReasonValid ? (
                              <p className="mt-2 text-xs text-red-300">{isAr ? "اختر سبباً وأضف شرحاً قصيراً (5 أحرف على الأقل)." : "Choose a reason and add a short explanation (at least 5 characters)."}</p>
                            ) : null}
                          </div>
                        ) : null}
                        {listingEditForm.bankTransferProvider !== "wise" ? <div className={`md:col-span-4 rounded-2xl border p-3 text-xs transition-all duration-200 ${listingEditGuardTone}`}>
                          <div className="flex items-start gap-2">
                            {listingEditPriceInvalid ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
                            <div className="space-y-1">
                              <p className="font-medium">
                                {moneyText(!marketReferenceAvailable ? (isAr ? "بانتظار سعر USD/ILS محدّث" : "Waiting for a fresh USD/ILS quote") : listingEditPriceInvalid ? (isAr ? `السعر يتجاوز الحد الأقصى المسموح (${formatIls(maxAllowedListingPrice)})` : `Price exceeds maximum allowed (${formatIls(maxAllowedListingPrice)})`) : (isAr ? "حماية سعر السوق مفعلة" : "Market guard active"))}
                              </p>
                              <p>{currencyText(isAr ? "سعر السوق الحالي" : "Current market")}: {currencyText(marketPricePerUsdt > 0 ? `₪${marketPricePerUsdt.toFixed(5)}` : "—")} {currencyText(isAr ? "لكل 1 USDT" : "per 1 USDT")}</p>
                              <p>{isAr ? "الحد الأقصى المسموح" : "Maximum allowed"}: {moneyText(marketReferenceAvailable ? formatIls(maxAllowedListingPrice) : "—")}</p>
                              {listingEditTradeRangeInvalid && !rangeIssue ? <p className="text-amber-200">{currencyText(isAr ? "يجب ألّا يقلّ الحد الأقصى عن الحد الأدنى وألّا يتجاوز كمية USDT المتاحة." : "The maximum must be at least the minimum and cannot exceed available USDT.")}</p> : null}
                              {listingEditRequiresBank && !listingEditSelectedBanks.length ? <p className="text-amber-200">{isAr ? "اختر بنكاً مدعوماً واحداً على الأقل قبل الحفظ." : "Select at least one supported bank before saving."}</p> : null}
                              {listingEditRequiresBankAccount && !listingEditForm.bankAccountId ? <p className="text-amber-200">{isAr ? "اختر حساباً بنكياً واحداً لاستلام الدفعات قبل الحفظ." : "Select one payout bank account before saving."}</p> : null}
                              {listingEditBankAccountMismatch ? <p className="text-amber-200">{isAr ? "يجب أن تشمل البنوك المدعومة بنك استلام الدفعات المحدد." : "Supported banks must include the selected payout bank."}</p> : null}
                              {listingEditAmount > 0 ? <p>{currencyText(`${listingEditAmount.toLocaleString("en-US", { maximumFractionDigits: 6 })} USDT`)} ≈ {moneyText(formatIls(listingEditAmount * marketPricePerUsdt))}</p> : null}
                            </div>
                          </div>
                        </div> : <p className="md:col-span-4 text-sm text-[#D1D5DB]">{currencyText(isAr ? "تحقق من السعر بالدولار وحساب الاستلام قبل الحفظ." : "Review the USD price and receiving account before saving.")}</p>}
                        <div className="md:col-span-4 flex gap-2">
                          <Button variant="exchange" type="submit" size="sm" disabled={Boolean(rangeIssue) || noPaymentAmount || isListingEditSubmitDisabled || !listingEditReasonValid || listingBusy || cannotChangeListing}>
                            {listingActionKey === `${listing.id}:save` ? (isAr ? "جارٍ الحفظ..." : "Saving...") : (isAr ? "حفظ" : "Save")}
                          </Button>
                          <Button type="button" size="sm" variant="exchange-secondary" onClick={() => { setEditingListingId(null); setListingEditOriginal(null); }}>{isAr ? "إلغاء" : "Cancel"}</Button>
                        </div>
                      </form>
                    ) : null}
                    </div>
                  </div>
                );
              })}
              {sortedDashboardListings.length > (isMobileViewport ? 1 : 2) ? (
                <div className="flex justify-start">
                  <Button
                    type="button"
                    size="sm"
                    variant="exchange-secondary"
                    onClick={() => setSellerListingsExpanded((current) => !current)}
                  >
                    {currencyText(sellerListingsExpanded
                      ? (isAr ? "عرض عدد أقل من العروض" : "Show fewer listings")
                      : (isAr ? `عرض جميع العروض (${sortedDashboardListings.length - (isMobileViewport ? 1 : 2)})` : `View All Listings (${sortedDashboardListings.length - (isMobileViewport ? 1 : 2)})`))}
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
          );
          return sellerDashboardListingsTarget ? createPortal(sellerListingsWorkspace, sellerDashboardListingsTarget) : null;
        })();
}
