"use client";
import { DEFAULT_LISTING_MINIMUM, sellerListingRangeIssue } from "@/lib/seller-listing-client";
import { sellerAtmRangeNotice } from "@/lib/listing-trade-limits";
import { CreateListingLabel } from "@/components/ui/create-listing-label";
import { formatMoneyNumber } from "@/lib/accent-text";
import { listingMaximumTracksAvailableAmount, type sellerRatingDisplay, type sellerScoreDisplay } from "@alpha-traders/contracts";
import { WiseAccountSelect, type WiseAccountSummary } from "./wise-account-select";
import { UserPresence } from "@/components/ui/user-presence";


import { AttentionSiren } from "@/components/ui/attention-siren";
import { CommissionCheckoutPanel } from "./commission-checkout-panel";
import { CommissionNetworkFeeNotice } from "./commission-network-fee-notice";
import { CommissionAutomationPanel } from "./commission-automation-panel";
import { HelpDetails } from "@/components/ui/help-details";
import { PublicAccountId } from "@/components/ui/public-account-id";
import { publicAccountId, isPublicOwnerIdentity } from "@/lib/public-account-identity";

import { brandText, currencyText, moneyText } from "@/components/ui/currency-text";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { SellerTradeRequestCard } from "./seller-trade-request-card";
import { useState, type Dispatch, type FormEvent, type ReactNode, type RefCallback, type SetStateAction } from "react";
import { AlertTriangle, Building2, Check, CheckCircle2, ChevronDown, ChevronRight, Clock3, Copy, Loader2, MessageCircle, PartyPopper, ShieldCheck, Star, TrendingUp, Trophy, Users, Wallet, WalletCards, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldLabel, requiredFieldClasses } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { GroupedDecimalInput } from "@/components/ui/grouped-decimal-input";
import { AccountWelcome } from "@/components/ui/account-welcome";
import { RankBadge } from "@/components/ui/rank-badge";
import { SellerRankCard, type SellerRankSummary } from "@/components/ui/seller-rank-card";
import { accountRoleIdentity } from "@/lib/account-role-identity";
import { RoleBadge } from "@/components/ui/role-badge";
import { Textarea } from "@/components/ui/textarea";
import { CLIENT_COMMISSION_WALLETS, COMMISSION_NETWORKS, type CommissionNetworkId, type CommissionWalletConfiguration } from "@/lib/commission-config";
import type { CommissionWorkspaceAction } from "@/lib/dashboard-workspace";
import { getIsraeliBankDisplayName, getListingBankSelectionLimit, parseIsraeliBankSelection, serializeIsraeliBankSelection } from "@/lib/israeli-banks";
import { MARKETPLACE_PAYMENT_METHODS, MAX_LISTING_PAYMENT_METHODS, type MarketplacePaymentMethod } from "@/lib/marketplace-payment-methods";
import { ensurePayoutBankIsSupported, syncListingBankSelection } from "@/lib/seller-listing-bank-selection";
import { containsArabicText, localizeActivityCopy } from "@/lib/notification-localization";
import { normalizeTradeAmountInput } from "@/lib/trade-amount";
import { normalizeTransactionHash } from "@/lib/tx-hash-utils";
import { cn } from "@/lib/utils";
import type { MarketSnapshot } from "@/types/market";
import type { AlphaExchangeActivityLogEntry, MarketplaceListing, PurchaseRequest, PurchaseRequestStatus, SellerApplication, PublicSellerReputationSnapshot, SupportedNetwork } from "@/types/alpha-exchange";
import type { ClientSessionUser } from "@/lib/client-session-user";
import type { ListingCreateResult, SellerBankAccount, SellerCommissionStatus, TradeQueueSectionKey } from "@/components/sections/usdt-exchange/usdt-exchange-page";

function ListingCreateSection({
  id,
  number,
  title,
  icon,
  children,
  hidden = false,
}: {
  id: string;
  number: number;
  title: string;
  icon: ReactNode;
  children: ReactNode;
  hidden?: boolean;
}) {
  return (
    <section hidden={hidden} aria-labelledby={id} className={cn("alpha-step-panel min-w-0 rounded-2xl border border-white/10 bg-black/20 p-3 sm:p-4", hidden && "hidden")}>
      <div className="mb-4 flex items-center gap-3">
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#C9A227]/35 bg-[#C9A227]/10 text-sm font-semibold text-[#D4AF37]">
          {number}
        </span>
        <h4 id={id} tabIndex={-1} className="min-w-0 flex-1 scroll-mt-28 text-base font-semibold leading-6 text-white outline-none">{currencyText(title)}</h4>
        <span aria-hidden="true" className="shrink-0 text-[#D4AF37]">{icon}</span>
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

function formatExactCommissionUsdt(value: number) {
  return `${value.toLocaleString("en-US", {
    minimumFractionDigits: 6,
    maximumFractionDigits: 6,
  })} USDT`;
}

export type ListingCreateForm = {
  availableAmount: string;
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
  maximumTradeFollowsAmount?: boolean;
  sellerDescription: string;
};

type SellerOverviewStats = {
  activeListings: number;
  pendingRequests: number;
  completedTrades: number | null;
  totalUsdtSold: number | null;
  estimatedEarnings: number;
  averageResponseTime: string;
  rating: ReturnType<typeof sellerRatingDisplay>;
  score: ReturnType<typeof sellerScoreDisplay>;
  tradeRequests: number;
  successRate: number;
  completionRate: number;
  revenueGenerated: number;
  repeatBuyers: number;
  averageTradeSize: number;
  reputation: PublicSellerReputationSnapshot | null;
};

export type SellerWorkspaceSectionProps = {
  wiseEnabled?: boolean;
  wiseAccounts?: WiseAccountSummary[];
  wiseAccountsLoading?: boolean;
  activityHistory: AlphaExchangeActivityLogEntry[];
  commissionAdvancedOpen: boolean;
  commissionCopied: boolean;
  commissionNetwork: CommissionNetworkId;
  commissionPayBusy: boolean;
  commissionPayMessage: string | null;
  commissionPayMessageFeedbackKey?: number;
  commissionPayOpen: boolean;
  commissionCheckoutOpen?: boolean;
  commissionPayableAmountDue: number;
  commissionPayerType: "personal" | "exchange" | null;
  commissionQrDataUrl: string | null;
  commissionTotalAmountDue: number;
  commissionTxSignature: string;
  commissionWalletConfiguration: CommissionWalletConfiguration | null;
  commissionWorkspaceAction: CommissionWorkspaceAction;
  deferredSellerPanelsReady: boolean;
  evidenceUploading: Record<string, boolean>;
  groupedActivityHistory: Array<{ dayKey: string; label: string; items: AlphaExchangeActivityLogEntry[] }>;
  onCommissionSettled?: () => void | Promise<void>;
  handleCommissionPayNow: () => Promise<void>;
  handleOpenTradeRoom: (requestId: string) => void;
  handlePrefetchTradeRoom: (requestId: string) => void;
  handleSellerListingCreateSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  handleSellerRequestAction: (requestId: string, nextStatus: "accepted" | "declined" | "funds_received" | "usdt_release_pending" | "usdt_sent", options?: { safetyAcknowledged?: boolean }) => Promise<void>;
  handleSubmitSellerResponse: (request: PurchaseRequest) => Promise<void>;
  isAr: boolean;
  isListingCreateSubmitDisabled: boolean;
  isMobileViewport: boolean;
  isWorkspaceWidgetsLoading: boolean;
  desktopNavigation?: boolean;
  showWelcomeHero?: boolean;
  purchaseRequestsState?: "loading" | "ready" | "error";
  onRetryPurchaseRequests?: () => void;
  listingActionKey: string | null;
  listingBlockedByActiveLimit: boolean;
  listingBlockedByCommission: boolean;
  listingBlockedByMarketplaceEnforcement: boolean;
  listingCommissionAgreement: boolean;
  listingCreateAmount: number;
  listingCreateBankAccountMismatch: boolean;
  listingCreateForm: ListingCreateForm;
  listingCreateGuardCardTone: string;
  listingCreateGuardTone: string;
  listingCreatePrice: number;
  listingCreatePriceInvalid: boolean;
  listingCreatePriceValid: boolean;
  listingCreateRequiresBank: boolean;
  listingCreateRequiresBankAccount: boolean;
  listingCreateResult: ListingCreateResult | null;
  listingCreateSelectedBankAccount: SellerBankAccount | undefined;
  listingCreateSelectedBanks: string[];
  listingCreateSelectedMethods: MarketplacePaymentMethod[];
  listingCreateTotalIls: number;
  listingCreateTradeRangeInvalid: boolean;
  listingCreationBlocked: boolean;
  listingCreationBlockedReason: string;
  locale: "ar" | "en";
  marketInsightsCard: ReactNode;
  marketPricePerUsdt: number;
  marketSnapshot: MarketSnapshot | null;
  marketReferenceAvailable: boolean;
  maxAllowedListingPrice: number;
  myListingsById: Map<string, MarketplaceListing>;
  openCommissionPayment: (commissionId: string) => void;
  openMarketplaceCompliancePayment: () => void;
  renderNotificationCenterCard: (sectionId: string, className?: string) => ReactNode;
  requestActionKey: string | null;
  reviewPayableCommissions: () => void;
  scrollToMyListingsSection: () => boolean;
  selectedCommissionWallet: string;
  selectedCommissionWalletAvailable: boolean;
  selectedCommissionWalletError: string;
  sellerApplication: SellerApplication | null;
  sellerBankAccounts: SellerBankAccount[];
  sellerBankAccountsLoading: boolean;
  sellerCommissionStatus: SellerCommissionStatus | null;
  sellerDeferredPanelsRef: RefCallback<HTMLDivElement>;
  sellerEvidenceFiles: Record<string, File | null>;
  sellerExpandedTradeId: string | null;
  sellerOverviewStats: SellerOverviewStats;
  sellerRankSummary?: SellerRankSummary | null;
  sellerRankError?: boolean;
  sellerPrimaryRequestsExpanded: boolean;
  sellerRequestSections: Record<TradeQueueSectionKey, PurchaseRequest[]>;
  sellerRequests: PurchaseRequest[];
  sellerResponseDrafts: Record<string, string>;
  sellerSafetyAcknowledgements: Record<string, boolean>;
  sellerTradeQuery: string;
  sellerTradeStatus: PurchaseRequestStatus | "all" | "active";
  sellerWorkspaceMessage: string | null;
  sellerWorkspaceMessageFeedbackKey?: number;
  sellerWorkspaceSummary: {
    activeListingLimit: number;
    openListingCount: number;
    openTradeCount: number;
    pendingCommissionCount: number;
    canCreateListing: boolean;
    blockedReason: string | null;
    enforcement?: { restricted: boolean; blockReason: string | null };
  } | null;
  sessionUser: ClientSessionUser | null;
  setCommissionAdvancedOpen: Dispatch<SetStateAction<boolean>>;
  setCommissionCopied: Dispatch<SetStateAction<boolean>>;
  setCommissionNetwork: Dispatch<SetStateAction<CommissionNetworkId>>;
  setCommissionPayMessage: Dispatch<SetStateAction<string | null>>;
  setCommissionPayOpen: Dispatch<SetStateAction<boolean>>;
  setCommissionPayerType: Dispatch<SetStateAction<"personal" | "exchange" | null>>;
  setCommissionTxSignature: Dispatch<SetStateAction<string>>;
  setListingCommissionAgreement: Dispatch<SetStateAction<boolean>>;
  setListingCreateForm: Dispatch<SetStateAction<ListingCreateForm>>;
  setListingCreateResult: Dispatch<SetStateAction<ListingCreateResult | null>>;
  setSellerDashboardListingsTarget: Dispatch<SetStateAction<HTMLDivElement | null>>;
  setSellerEvidenceFiles: Dispatch<SetStateAction<Record<string, File | null>>>;
  setSellerExpandedTradeId: Dispatch<SetStateAction<string | null>>;
  setSellerPrimaryRequestsExpanded: Dispatch<SetStateAction<boolean>>;
  setSellerResponseDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  setSellerSafetyAcknowledgements: Dispatch<SetStateAction<Record<string, boolean>>>;
  setSellerTradeQuery: Dispatch<SetStateAction<string>>;
  setSellerTradeStatus: Dispatch<SetStateAction<PurchaseRequestStatus | "all" | "active">>;
  setSellerWorkspaceMessage: Dispatch<SetStateAction<string | null>>;
  sortedSellerRequests: PurchaseRequest[];
  uploadTradeEvidenceFile: (requestId: string, side: "buyer" | "seller", file: File) => Promise<boolean>;
  ISRAELI_BANKS: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").ISRAELI_BANKS;
  CompactTradeTimeline: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").CompactTradeTimeline;
  LocalizedEvidenceFileInput: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").LocalizedEvidenceFileInput;
  formatIls: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").formatIls;
  formatUsdt: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").formatUsdt;
  normalizeDecimalInput: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").normalizeDecimalInput;
  renderBankLogo: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").renderBankLogo;
  shortListingRef: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").shortListingRef;
  shortTradeRef: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").shortTradeRef;
  getTradeQueuePresentation: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").getTradeQueuePresentation;
  formatRelativeMinutesLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").formatRelativeMinutesLabel;
  sellerLevelLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").sellerLevelLabel;
  sellerBadgeLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").sellerBadgeLabel;
  requiresBankSelection: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").requiresBankSelection;
  toggleSelection: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").toggleSelection;
  paymentMethodLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").paymentMethodLabel;
  paymentMethodEmoji: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").paymentMethodEmoji;
  paymentMethodTradeInstruction: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").paymentMethodTradeInstruction;
  safeText: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").safeText;
  sellerAccountStatusLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").sellerAccountStatusLabel;
  spokenLanguageLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").spokenLanguageLabel;
  toNumber: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").toNumber;
  tradeStatusLabel: typeof import("@/components/sections/usdt-exchange/usdt-exchange-page").tradeStatusLabel;
};

type PayableCommissionWithVerification = NonNullable<SellerCommissionStatus["payableRecords"]>[number] & {
  paymentVerificationStatus?: "pending_verification" | "verified" | "failed";
  paymentVerificationNotes?: string;
  paymentSignature?: string;
  paymentSubmittedAt?: string;
  paymentNetwork?: string;
  paymentExpectedAmountMode?: "unique_v1" | "legacy_base";
};

function abbreviatedTronTxId(value: string) {
  const normalized = value.trim();
  if (normalized.length <= 20) return normalized;
  return `${normalized.slice(0, 8)}…${normalized.slice(-8)}`;
}

export function SellerWorkspaceSection(props: SellerWorkspaceSectionProps) {
  const [listingStep, setListingStep] = useState<1 | 2 | 3>(1);
  function changeListingStep(step: 1 | 2 | 3) {
    setListingStep(step);
    window.requestAnimationFrame(() => {
      const heading = document.getElementById(step === 1 ? "create-amount-heading" : step === 2 ? "create-payment-heading" : "create-review-heading");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start", behavior: "instant" });
    });
  }
  const {
    activityHistory,
    commissionAdvancedOpen,
    commissionCopied,
    commissionNetwork,
    commissionPayBusy,
    commissionPayMessage,
    commissionPayMessageFeedbackKey,
    commissionPayOpen,
    commissionCheckoutOpen = false,
    commissionPayableAmountDue,
    commissionPayerType,
    commissionQrDataUrl,
    commissionTotalAmountDue,
    commissionTxSignature,
    commissionWalletConfiguration,
    commissionWorkspaceAction,
    deferredSellerPanelsReady,
    groupedActivityHistory,
    onCommissionSettled,
    handleCommissionPayNow,
    handleSellerListingCreateSubmit,
    isAr,
    isListingCreateSubmitDisabled,
    isMobileViewport,
    isWorkspaceWidgetsLoading,
    desktopNavigation = false,
    purchaseRequestsState = "ready",
    onRetryPurchaseRequests,
    listingActionKey,
    listingBlockedByActiveLimit,
    listingBlockedByCommission,
    listingBlockedByMarketplaceEnforcement,
    listingCommissionAgreement,
    listingCreateAmount,
    listingCreateBankAccountMismatch,
    listingCreateForm,
    listingCreateGuardCardTone,
    listingCreateGuardTone,
    listingCreatePrice,
    listingCreatePriceInvalid,
    listingCreatePriceValid,
    listingCreateRequiresBank,
    listingCreateRequiresBankAccount,
    listingCreateResult,
    listingCreateSelectedBankAccount,
    listingCreateSelectedBanks,
    listingCreateSelectedMethods,
    listingCreateTotalIls,
    listingCreateTradeRangeInvalid,
    listingCreationBlocked,
    listingCreationBlockedReason,
    locale,
    marketInsightsCard,
    marketPricePerUsdt,
    marketSnapshot,
    marketReferenceAvailable,
    maxAllowedListingPrice,
    openCommissionPayment,
    openMarketplaceCompliancePayment,
    renderNotificationCenterCard,
    scrollToMyListingsSection,
    selectedCommissionWallet,
    selectedCommissionWalletAvailable,
    selectedCommissionWalletError,
    sellerBankAccounts,
    sellerBankAccountsLoading,
    sellerCommissionStatus,
    sellerDeferredPanelsRef,
    sellerOverviewStats,
    sellerPrimaryRequestsExpanded,
    sellerRequestSections,
    sellerRequests,
    sellerTradeQuery,
    sellerTradeStatus,
    sellerWorkspaceMessage,
    sellerWorkspaceMessageFeedbackKey,
    sessionUser,
    setCommissionAdvancedOpen,
    setCommissionCopied,
    setCommissionNetwork,
    setCommissionPayMessage,
    setCommissionPayOpen,
    setCommissionPayerType,
    setCommissionTxSignature,
    setListingCommissionAgreement,
    setListingCreateForm,
    setListingCreateResult,
    setSellerDashboardListingsTarget,
    setSellerPrimaryRequestsExpanded,
    setSellerTradeQuery,
    setSellerTradeStatus,
    setSellerWorkspaceMessage,
    sortedSellerRequests,
    ISRAELI_BANKS,
    formatIls,
    formatUsdt,
    normalizeDecimalInput,
    renderBankLogo,
    sellerLevelLabel,
    sellerBadgeLabel,
    requiresBankSelection,
    toggleSelection,
    paymentMethodLabel,
    paymentMethodEmoji,
    safeText,
    sellerAccountStatusLabel,
    spokenLanguageLabel,
    toNumber,
    tradeStatusLabel,
  } = props;

  const selectedCommissionId = sellerCommissionStatus?.commissionId?.trim()
    || (commissionWorkspaceAction.kind === "pay-one" ? commissionWorkspaceAction.commissionId.trim() : "");
  const selectedCommissionPayment = (sellerCommissionStatus?.payableRecords as PayableCommissionWithVerification[] | undefined)
    ?.find((record) => record.commissionId.trim() === selectedCommissionId);
  const showPreviousPaymentInstructions = !sellerCommissionStatus?.legacyPaymentInstructionsRetired && (selectedCommissionPayment
    ? !selectedCommissionPayment.onchainCheckoutRequired
    : Boolean(sellerCommissionStatus?.commissionId && sellerCommissionStatus.commissionId === selectedCommissionId
      && !sellerCommissionStatus.onchainCheckoutRequired));
  const selectedCommissionIsCarried = (selectedCommissionPayment?.source ?? sellerCommissionStatus?.source) === "tolerance_carry_forward";
  const selectedCommissionIsAdminIssued = (selectedCommissionPayment?.source ?? sellerCommissionStatus?.source) === "admin_manual";
  const selectedCommissionIssueReason = selectedCommissionIsCarried
    ? (isAr ? "رصيد غير مدفوع من دفعة عمولة سابقة تم التحقق منها. هذه ليست رسوم تداول إضافية." : "Unpaid balance from an earlier verified commission payment. This is not an additional trading fee.")
    : selectedCommissionPayment?.issueReason?.trim() || sellerCommissionStatus?.issueReason?.trim() || "";
  const selectedCommissionSubmittedAt = selectedCommissionPayment?.paymentSubmittedAt
    ? new Date(selectedCommissionPayment.paymentSubmittedAt)
    : null;
  const selectedCommissionSubmittedAtLabel = selectedCommissionSubmittedAt && !Number.isNaN(selectedCommissionSubmittedAt.getTime())
    ? selectedCommissionSubmittedAt.toLocaleString(isAr ? "ar-IL" : "en-IL")
    : null;
  const selectedCommissionTxId = selectedCommissionPayment?.paymentSignature?.trim() ?? "";
  const isLegacyPendingCommissionPayment = selectedCommissionPayment?.paymentVerificationStatus === "pending_verification"
    && selectedCommissionPayment.paymentExpectedAmountMode === "legacy_base";
  const welcomeRole = sessionUser ? accountRoleIdentity(sessionUser) : "guest";
  const privateAccountName = sessionUser?.fullName?.trim() || (isAr ? "المتداول" : "Trader");
  const isSuspendedSeller = sessionUser?.sellerStatus === "suspended";
  const completedTradesText = sellerOverviewStats.completedTrades?.toLocaleString("en-IL") ?? "—";
  const lifetimeVolumeText = sellerOverviewStats.totalUsdtSold == null
    ? "—"
    : `${sellerOverviewStats.totalUsdtSold.toLocaleString("en-US", { maximumFractionDigits: 6 })} USDT`;
  const accountTotalsStatusText = props.sellerRankError
    ? (props.sellerRankSummary
      ? (isAr ? "هذه آخر إجماليات معروفة. تعذر تحديثها الآن." : "Showing last known account totals. The update is unavailable.")
      : (isAr ? "إجماليات الحساب غير متاحة حالياً." : "Account totals are currently unavailable."))
    : !props.sellerRankSummary
      ? (sessionUser?.sellerStatus === "approved_seller"
        ? (isAr ? "جارٍ تحميل إجماليات الحساب..." : "Loading account totals…")
        : (isAr ? "إجماليات الحساب غير متاحة حالياً." : "Account totals are currently unavailable."))
      : null;
  const accountTotalsNotice = accountTotalsStatusText
    ? <p className="text-xs leading-5 text-[#9CA3AF]">{accountTotalsStatusText}</p>
    : null;
  const [commissionAmountCopied, setCommissionAmountCopied] = useState(false);

  const bankSelectionLimit = getListingBankSelectionLimit(listingCreateSelectedMethods);
  const rangeIssue = sellerListingRangeIssue(listingCreateForm, isAr);
  const amountStepReady = !rangeIssue && listingCreateAmount > 0 && listingCreatePrice > 0
    && !listingCreatePriceInvalid && !listingCreateTradeRangeInvalid;
  const atmNotice = amountStepReady ? sellerAtmRangeNotice({ ...listingCreateForm, minimumTrade: listingCreateForm.minimumTrade || DEFAULT_LISTING_MINIMUM }, listingCreateSelectedMethods, isAr) : null;
  const paymentStepReady = listingCreateSelectedMethods.length > 0
    && !(atmNotice && listingCreateSelectedMethods.length === 1)
    && (!listingCreateRequiresBank || listingCreateSelectedBanks.length > 0)
    && (!listingCreateRequiresBankAccount || Boolean(listingCreateForm.bankAccountId))
    && !listingCreateBankAccountMismatch
    && (listingCreateForm.bankTransferProvider !== "wise" || Boolean(props.wiseEnabled && props.wiseAccounts?.some(account => account.id === listingCreateForm.wiseAccountId && account.ownershipReviewStatus === "manually_reviewed")));
  const isWiseListing = listingCreateForm.bankTransferProvider === "wise";
  const formatListingFiat = (value: number) => isWiseListing ? `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD` : formatIls(value);
  const canAdvanceListing = listingStep === 1 ? amountStepReady : paymentStepReady;

  async function copyExactCommissionAmount() {
    try {
      await navigator.clipboard.writeText(commissionPayableAmountDue.toFixed(6));
      setCommissionAmountCopied(true);
      window.setTimeout(() => setCommissionAmountCopied(false), 2_000);
    } catch {
      setCommissionAmountCopied(false);
      setCommissionPayMessage(isAr ? "تعذر نسخ المبلغ. أدخل الخانات الست كما تظهر." : "The amount could not be copied. Enter all six decimals exactly as shown.");
    }
  }

  return (
<div className="mt-6 flex flex-col gap-5 xl:gap-6">
          {/* Seller Dashboard Hero */}
          {props.showWelcomeHero === false ? (
            <section aria-label={isAr ? "نظرة عامة للبائع" : "Seller overview"}>
              <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-xs text-sky-200"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />{sellerOverviewStats.score.label} {sellerOverviewStats.score.value}</span>
              </div>
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/25 p-4 text-xs text-[#D1D5DB]">
              <p className="text-[11px] uppercase tracking-[0.14em] text-[#9CA3AF]">{isAr ? "سوق اليوم" : "Today’s Market"}</p>
              <p className="mt-1 text-base font-semibold text-white">{currencyText("USDT / ILS")} {currencyText(marketPricePerUsdt > 0 ? `₪${marketPricePerUsdt.toFixed(5)}` : "—")}</p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                <p>{sellerOverviewStats.activeListings} {isAr ? "عروض نشطة" : "Active listings"}</p>
                <p>{sellerOverviewStats.pendingRequests} {isAr ? "طلبات شراء" : "Purchase requests"}</p>
                <p>{completedTradesText} {isAr ? "إجمالي الصفقات" : "Completed trades"}</p>
              </div>
            </div>
            </section>
          ) : (
          <AccountWelcome
            role={welcomeRole}
            locale={isAr ? "ar" : "en"}
            name={privateAccountName}
            headingLevel={2}
            suspended={isSuspendedSeller}
            description={welcomeRole === "owner"
              ? (isAr ? "نظرة شاملة على Alpha Traders جاهزة لك." : "Your Alpha Traders overview is ready.")
              : (isAr ? "عروضك وصفقاتك وتنبيهاتك جاهزة." : "Your listings, trades, and alerts are ready.")}
          >
            {welcomeRole === "approved_seller" ? <SellerRankCard summary={props.sellerRankSummary} error={props.sellerRankError} locale={locale} /> : null}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {welcomeRole !== "owner" ? <RankBadge rank={props.sellerRankSummary?.sellerLevel ?? sellerOverviewStats.reputation?.level} locale={isAr ? "ar" : "en"} audience="seller" /> : null}
              <span className="inline-flex items-center gap-1.5 text-xs text-sky-200"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />{sellerOverviewStats.score.label} {sellerOverviewStats.score.value}</span>
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-200"><Star className="h-3.5 w-3.5" aria-hidden="true" />{sellerOverviewStats.rating.text}</span>
            </div>
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/25 p-4 text-xs text-[#D1D5DB]">
              <p className="text-[11px] uppercase tracking-[0.14em] text-[#9CA3AF]">{isAr ? "سوق اليوم" : "Today’s Market"}</p>
              <p className="mt-1 text-base font-semibold text-white">{currencyText("USDT / ILS")} {currencyText(marketPricePerUsdt > 0 ? `₪${marketPricePerUsdt.toFixed(5)}` : "—")}</p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                <p>{sellerOverviewStats.activeListings} {isAr ? "عروض نشطة" : "Active listings"}</p>
                <p>{sellerOverviewStats.pendingRequests} {isAr ? "طلبات شراء" : "Purchase requests"}</p>
                <p>{completedTradesText} {isAr ? "إجمالي الصفقات" : "Completed trades"}</p>
              </div>
            </div>
          </AccountWelcome>
          )}

          {accountTotalsNotice}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {isWorkspaceWidgetsLoading
              ? Array.from({ length: 6 }).map((_, index) => (
                  <Card key={`seller-stat-skeleton-${index}`} className="border-white/10 bg-[#0B0B0B]/90">
                    <CardContent className="space-y-2.5 p-5">
                      <div className="h-3 w-24 animate-pulse rounded bg-white/10" />
                      <div className="h-8 w-36 animate-pulse rounded bg-white/10" />
                    </CardContent>
                  </Card>
                ))
              : null}
            {!isWorkspaceWidgetsLoading
              ? [
              { label: isAr ? "العروض النشطة" : "Active Listings", value: sellerOverviewStats.activeListings.toLocaleString("en-IL"), icon: TrendingUp },
              { label: isAr ? "الصفقات المعلقة" : "Pending Trades", value: sellerOverviewStats.pendingRequests.toLocaleString("en-IL"), icon: MessageCircle },
              { label: isAr ? "مستوى البائع" : "Seller Level", value: sellerLevelLabel(props.sellerRankSummary?.sellerLevel ?? sellerOverviewStats.reputation?.level, isAr), icon: Trophy },
              { label: sellerOverviewStats.score.label, value: sellerOverviewStats.score.value, icon: ShieldCheck },
              { label: sellerOverviewStats.rating.label, value: sellerOverviewStats.rating.value, icon: Star },
              { label: isAr ? "حجم التداول الكلي" : "Lifetime Volume", value: lifetimeVolumeText, icon: WalletCards },
              { label: isAr ? "متوسط وقت الاستجابة" : "Average Response Time", value: sellerOverviewStats.averageResponseTime, icon: Clock3 },
              { label: isAr ? "مشاهدات الملف" : "Profile Views", value: isAr ? "غير متوفر" : "Not available", icon: Users },
            ].map((stat) => (
              <Card key={stat.label} className="border-white/10 bg-[#0B0B0B]/90">
                <CardHeader className="pb-1.5">
                  <CardDescription className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.15em]">
                    <stat.icon className="h-3.5 w-3.5 text-[#C9A227]" />
                    {currencyText(stat.label)}
                  </CardDescription>
                  <CardTitle className="text-xl tracking-tight">{currencyText(stat.value)}</CardTitle>
                </CardHeader>
              </Card>
            )) : null}
          </div>

          <Card id="commission-status" tabIndex={-1} hidden={commissionPayOpen || commissionCheckoutOpen} className={cn("scroll-mt-48 border-white/10 bg-[#0B0B0B]/90", sellerCommissionStatus?.status === "overdue" || sellerCommissionStatus?.status === "pending" ? "order-first" : "order-15", (commissionPayOpen || commissionCheckoutOpen) && "hidden")}>
            <CardContent className="space-y-3 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2 text-base font-semibold text-white"><span aria-hidden="true">💳</span>{sellerCommissionStatus?.status === "overdue" ? (isAr ? "العمولة متأخرة" : "Commission Overdue") : sellerCommissionStatus?.status === "pending" ? (isAr ? "عمولة مستحقة" : "Commission Due") : (isAr ? "العمولة" : "Commission")}</h3>
                  <p className="mt-1 text-xs leading-5 text-[#D1D5DB]">{sellerCommissionStatus?.status === "clear"
                    ? (isAr ? "لا توجد عمولة مستحقة حالياً. لا يلزمك دفع أي عمولة حالياً." : "No commission due. No commission payment is required now.")
                    : (isAr ? "افتح الدفع لاختيار الشبكة أو استرجاع عنوان المحفظة والمبلغ الدقيق." : "Open checkout to choose a network or see your saved address and exact amount.")}</p>
                </div>
                {sellerCommissionStatus?.status === "overdue" || sellerCommissionStatus?.status === "pending" ? <p className="shrink-0 text-lg font-bold text-emerald-300">{moneyText(formatUsdt(commissionTotalAmountDue))}</p> : null}
                {sellerCommissionStatus?.status === "clear" ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" /> : null}
              </div>
              {sellerCommissionStatus?.status === "overdue" || sellerCommissionStatus?.status === "pending" ? (
                <Button type="button" variant="exchange" onClick={props.reviewPayableCommissions} className="min-h-12 w-full gap-2 rounded-xl" data-testid="commission-checkout-action">
                  <WalletCards className="h-4 w-4" aria-hidden="true" />{isAr ? "دفع العمولة" : "Pay commission"}
                </Button>
              ) : sellerCommissionStatus?.status !== "clear" ? (
                <p role="status" className="flex items-center gap-2 text-sm text-[#D1D5DB]"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{isAr ? "جارٍ التحقق من حالة العمولة..." : "Checking commission status..."}</p>
              ) : null}
              {(selectedCommissionIsAdminIssued || selectedCommissionIsCarried) && selectedCommissionIssueReason ? (
                <HelpDetails title={isAr ? "تفاصيل الرصيد" : "Balance details"}>
                  <p>{selectedCommissionIsCarried ? (isAr ? "رصيد عمولة مرحّل" : "Carried commission balance") : (isAr ? "عمولة صادرة عن الإدارة" : "Admin-issued commission")}</p>
                  <p className="whitespace-pre-wrap break-words">{currencyText(selectedCommissionIssueReason)}</p>
                </HelpDetails>
              ) : null}
              {sellerCommissionStatus?.selectionError ? <p role="alert" className="text-xs text-amber-200">{currencyText(isAr && !containsArabicText(sellerCommissionStatus.selectionError) ? "تعذّر تحديد العمولة. أعد فتح الدفع وحاول مرة أخرى." : sellerCommissionStatus.selectionError)}</p> : null}
            </CardContent>
          </Card>
          {commissionPayOpen || commissionCheckoutOpen ? (
            <section id="commission-payment" tabIndex={-1} className="order-first scroll-mt-48">
              <CommissionCheckoutPanel isAr={isAr} embedded onSettled={onCommissionSettled} />
              {commissionPayOpen && showPreviousPaymentInstructions ? <details data-testid="commission-previous-payment-instructions" className="mt-4 rounded-2xl border border-white/15 p-4">
                <summary className="cursor-pointer text-sm text-amber-200">{isAr ? "أرسلت دفعة بالفعل؟ متابعة تعليمات الدفع السابقة" : "Already sent a payment? Check previous payment instructions"}</summary>
                <p className="my-3 text-sm text-amber-200">{isAr ? "هذه التعليمات للدفعات السابقة فقط. لا ترسل دفعة جديدة من هنا؛ استخدم الدفع التلقائي أعلاه." : "These instructions are for earlier payments only. For a new payment, use automatic checkout above."}</p>
                {(sellerCommissionStatus?.payableRecords?.length ?? 0) > 1 ? <div className="mb-4 space-y-2">
                  <label htmlFor="previous-commission-record" className="block text-sm text-[#D1D5DB]">{isAr ? "سجل الدفعة السابقة" : "Earlier payment record"}</label>
                  <select id="previous-commission-record" value={selectedCommissionId} onChange={event => openCommissionPayment(event.target.value)} className="min-h-11 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-sm">
                    {(sellerCommissionStatus?.payableRecords ?? []).map(record => <option key={record.commissionId} value={record.commissionId} title={formatExactCommissionUsdt(record.paymentAmountDue ?? record.amountDue)}>
                      {record.relatedTradeDisplayNumber ? (isAr ? "الصفقة #" : "Trade #") + record.relatedTradeDisplayNumber : record.source === "tolerance_carry_forward" ? (isAr ? "رصيد عمولة مرحّل" : "Carried commission balance") : record.source === "admin_manual" ? (isAr ? "عمولة صادرة عن الإدارة" : "Admin-issued commission") : (isAr ? "سجل العمولة" : "Commission record")} · {formatExactCommissionUsdt(record.paymentAmountDue ?? record.amountDue)}
                    </option>)}
                  </select>
                </div> : null}
            <Card className="border-[#C9A227]/30 bg-[#0B0B0B]/98">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="commission-notice flex items-center gap-2 text-base">
                    <AttentionSiren />
                    {isAr ? "دفع العمولة" : "Commission Payment"}
                  </CardTitle>
                  <Button type="button" variant="ghost" size="sm" className="h-7 w-7 p-0 text-[#6B7280] hover:text-white" aria-label={isAr ? "إغلاق دفع العمولة" : "Close commission payment"} onClick={() => setCommissionPayOpen(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                {selectedCommissionIsAdminIssued || selectedCommissionIsCarried ? (
                  <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
                    <p className="commission-notice font-semibold">{selectedCommissionIsCarried ? (isAr ? "رصيد عمولة مرحّل" : "Carried commission balance") : (isAr ? "عمولة صادرة عن الإدارة" : "Admin-issued commission")}</p>
                    {selectedCommissionIssueReason ? <p className="mt-1 whitespace-pre-wrap break-words">{currencyText(selectedCommissionIssueReason)}</p> : null}
                  </div>
                ) : null}
                {!isLegacyPendingCommissionPayment ? (
                <div className="flex items-center gap-3 rounded-xl border border-[#C9A227]/20 bg-[#C9A227]/5 px-4 py-3 mt-1">
                  <div className="flex-1">
                    <p className="commission-notice text-xs text-[#9CA3AF]">{isAr ? "يجب أن تستلم المنصة" : "Platform must receive"}</p>
                    <p data-testid="commission-exact-payment-amount" title={formatExactCommissionUsdt(commissionPayableAmountDue)} className="select-all text-2xl font-bold text-white">{/[1-9]/.test(commissionPayableAmountDue.toFixed(6).split(".")[1]?.slice(2) ?? "") ? "≈ " : ""}{moneyText(formatExactCommissionUsdt(commissionPayableAmountDue))}</p>
                    <p className="mt-1 break-all text-xs text-[#D1D5DB]">{isAr ? "مبلغ الاستلام الدقيق" : "Exact receive amount"}: <bdi data-testid="commission-exact-payment-detail" dir="ltr" className="select-all font-medium text-emerald-200">{formatExactCommissionUsdt(commissionPayableAmountDue)}</bdi></p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="exchange-secondary"
                    aria-label={isAr ? "نسخ مبلغ العمولة الدقيق" : "Copy exact commission amount"}
                    title={formatExactCommissionUsdt(commissionPayableAmountDue)}
                    className="h-9 shrink-0 px-3"
                    onClick={() => void copyExactCommissionAmount()}
                  >
                    {commissionAmountCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span className="ms-1.5">{currencyText(commissionAmountCopied ? (isAr ? "تم النسخ" : "Copied") : (isAr ? "نسخ المبلغ" : "Copy amount"))}</span>
                  </Button>
                  {sellerCommissionStatus?.relatedTradeDisplayNumber ? (
                    <div className="text-end">
                      <p className="text-xs text-[#9CA3AF]">{isAr ? "الصفقة" : "Trade"}</p>
                      <p className="text-sm font-medium text-[#C9A227]">#{sellerCommissionStatus.relatedTradeDisplayNumber}</p>
                    </div>
                  ) : null}
                </div>
                ) : null}
                {!isLegacyPendingCommissionPayment ? <CommissionNetworkFeeNotice isAr={isAr} /> : null}
                {sellerCommissionStatus && sellerCommissionStatus.pendingCount > 1 ? (
                  <p className="commission-notice text-xs text-[#D1D5DB]">
                    {moneyText(isAr ? `إجمالي المستحق ${formatUsdt(commissionTotalAmountDue)} موزع على ${sellerCommissionStatus.pendingCount} عمولات. هذه الدفعة تسدد العمولة المحددة أعلاه فقط.` : `Total outstanding: ${formatUsdt(commissionTotalAmountDue)} across ${sellerCommissionStatus.pendingCount} commissions. This payment settles only the selected commission above.`)}
                  </p>
                ) : null}
                <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-100">
                  {currencyText(isLegacyPendingCommissionPayment
                    ? (isAr
                      ? "هذه دفعة قديمة تم إرسالها بالفعل. لا ترسل المبلغ مرة أخرى؛ سيستمر التحقق من معرّف المعاملة الأصلي تلقائياً."
                      : "This pre-upgrade payment was already submitted. Do not send the amount again; automatic verification will continue for the original TxID.")
                    : (isAr
                      ? "هذا المبلغ يحتوي على لاحقة تحقق فريدة. استخدم زر نسخ المبلغ للاحتفاظ بكل الخانات العشرية الست، والصقه دون تقريبه."
                      : "This amount includes a unique verification suffix. Use Copy amount to preserve all 6 decimal places, then paste it without rounding."))}
                </p>
              </CardHeader>
              <CardContent className="space-y-5">
                <CommissionAutomationPanel
                  isAr={isAr}
                  lastCheckedAt={selectedCommissionPayment?.paymentLastCheckedAt}
                  verificationNotes={selectedCommissionPayment?.paymentVerificationNotes}
                  restrictionReason={sellerCommissionStatus?.status === "overdue" ? (isAr ? "سبب قيد العمولة: مستحقات متأخرة. تُزال قيود العمولة بعد تسديد جميع المستحقات." : "Commission restriction: overdue dues. Commission restrictions clear once all outstanding dues are paid.") : sellerCommissionStatus?.status === "pending" ? (isAr ? "سبب قيد قبول طلبات جديدة: عمولة مستحقة. يمكنك متابعة صفقاتك الحالية." : "Pay outstanding commission before accepting new requests. Buyers can still send requests and existing trades can continue.") : undefined}
                  state={selectedCommissionPayment?.paymentVerificationStatus === "verified"
                    ? "verified"
                    : selectedCommissionPayment?.paymentVerificationStatus === "failed"
                      ? "review"
                      : selectedCommissionPayment?.paymentVerificationStatus === "pending_verification"
                        ? "confirming"
                        : !selectedCommissionWalletAvailable
                          ? "unavailable"
                          : "awaiting"}
                />

                {selectedCommissionPayment?.paymentVerificationStatus === "pending_verification" ? (
                  <div data-testid="commission-payment-pending" role="status" className="flex items-start gap-3 rounded-2xl border border-blue-500/35 bg-blue-950/35 p-4 text-sm text-blue-100">
                    <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-blue-300" />
                    <div className="min-w-0 space-y-1.5">
                      <p className="font-semibold text-blue-200">{isAr ? "التحقق من الدفع قيد الانتظار" : "Payment verification pending"}</p>
                      <p className="text-xs leading-5">
                        {brandText(isAr
                          ? "تم حفظ معرّف المعاملة، وستواصل Alpha Traders التحقق من الاستلام تلقائيًا. قد يستغرق ظهور الدفعة وتأكيدها وقتًا. لا ترسل دفعة أخرى أثناء الانتظار."
                          : "Your TxID is saved. Alpha Traders will keep checking receipt automatically. Payment visibility and confirmation can take time. Do not send another payment while it is pending.")}
                      </p>
                      {selectedCommissionPayment.paymentVerificationNotes ? (
                        <p className="rounded-lg border border-blue-400/20 bg-blue-950/40 px-2.5 py-2 text-xs text-blue-100">
                          {currencyText(selectedCommissionPayment.paymentVerificationNotes)}
                        </p>
                      ) : null}
                      {selectedCommissionTxId || selectedCommissionSubmittedAtLabel ? (
                        <p className="break-words text-[11px] text-blue-300">
                          {selectedCommissionTxId ? <><span>{isAr ? "المعرّف المحفوظ" : "Saved TxID"}: </span><code dir="ltr" title={selectedCommissionTxId}>{currencyText(abbreviatedTronTxId(selectedCommissionTxId))}</code></> : null}
                          {selectedCommissionTxId && selectedCommissionSubmittedAtLabel ? <span> · </span> : null}
                          {selectedCommissionSubmittedAtLabel ? <span>{isAr ? "تم الإرسال" : "Submitted"}: {currencyText(selectedCommissionSubmittedAtLabel)}</span> : null}
                        </p>
                      ) : null}
                      <p className="text-xs font-medium text-blue-200">
                        {brandText(isLegacyPendingCommissionPayment
                          ? (isAr
                            ? "معرّف المعاملة الأصلي مرتبط بهذه الدفعة القديمة ولا يمكن استبداله أثناء التحقق. سيستمر التحقق تلقائياً؛ لا تدفع مرة أخرى. إذا كان المعرّف المحفوظ غير صحيح، فتواصل مع دعم Alpha Traders."
                            : "The original TxID is bound to this pre-upgrade payment and cannot be replaced while verification is pending. Automatic verification will continue; do not pay again. If the saved TxID is wrong, contact Alpha Traders support.")
                          : (isAr
                            ? "إذا كان المعرّف المحفوظ غير صحيح، الصق معرّف المعاملة البديل أدناه وأرسله للتحقق."
                            : "If the saved TxID is wrong, paste a replacement transaction ID below and submit it for verification."))}
                      </p>
                    </div>
                  </div>
                ) : null}

                {selectedCommissionPayment?.paymentVerificationStatus === "failed" ? (
                  <div data-testid="commission-payment-failed" role="alert" className="flex items-start gap-3 rounded-2xl border border-red-500/40 bg-red-950/35 p-4 text-sm text-red-100">
                    <AttentionSiren className="mt-0.5 text-xl" />
                    <div className="min-w-0 space-y-1.5">
                      <p className="font-semibold text-red-200">{isAr ? "فشل التحقق من الدفع" : "Payment verification failed"}</p>
                      <p className="commission-notice text-xs leading-5">
                        {currencyText(selectedCommissionPayment.paymentVerificationNotes
                          ?? (isAr ? "تعذّر مطابقة معرّف المعاملة المحفوظ مع دفعة العمولة المطلوبة." : "The saved TxID could not be matched to the required commission payment."))}
                      </p>
                      {selectedCommissionTxId || selectedCommissionSubmittedAtLabel ? (
                        <p className="break-words text-[11px] text-red-300">
                          {selectedCommissionTxId ? <><span>{isAr ? "المعرّف المرفوض" : "Rejected TxID"}: </span><code dir="ltr" title={selectedCommissionTxId}>{currencyText(abbreviatedTronTxId(selectedCommissionTxId))}</code></> : null}
                          {selectedCommissionTxId && selectedCommissionSubmittedAtLabel ? <span> · </span> : null}
                          {selectedCommissionSubmittedAtLabel ? <span>{isAr ? "تم الإرسال" : "Submitted"}: {currencyText(selectedCommissionSubmittedAtLabel)}</span> : null}
                        </p>
                      ) : null}
                      <p className="text-xs font-semibold text-amber-200">
                        {isAr ? "راجع السبب أعلاه، ثم الصق معرّف المعاملة الصحيح أدناه واضغط على التحقق من الدفع مرة أخرى." : "Review the reason above, then paste the correct transaction ID below and select Verify Payment again."}
                      </p>
                    </div>
                  </div>
                ) : null}

                {!isLegacyPendingCommissionPayment ? <>
                    {/* ── Network selector ── */}
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#9CA3AF] uppercase tracking-wider">{isAr ? "شبكة الدفع" : "Payment Network"}</p>
                      <div className="grid gap-2">
                        {COMMISSION_NETWORKS.map((net) => {
                          const selected = commissionNetwork === net.id;
                          const networkAvailable = Boolean(commissionWalletConfiguration?.[net.id]?.available && CLIENT_COMMISSION_WALLETS[net.id]);
                          return (
                            <button
                              key={net.id}
                              type="button"
                              disabled={!networkAvailable}
                              onClick={() => setCommissionNetwork(net.id)}
                              className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-start transition-all ${networkAvailable ? (selected ? "border-[#A9D8F3] bg-[#A9D8F3]/10 text-white" : "border-white/12 bg-black/20 text-[#9CA3AF] hover:border-white/25 hover:text-white") : "cursor-not-allowed border-red-500/30 bg-red-950/20 text-red-200 opacity-75"}`}
                            >
                              <div className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-[#A9D8F3]" : "border-white/30"}`}>
                                {selected ? <div className="h-2 w-2 rounded-full bg-[#A9D8F3]" /> : null}
                              </div>
                              <div className="flex-1 min-w-0">
                                <span className="text-sm font-medium">{currencyText(net.label)}</span>
                                {net.recommended ? <span className="ms-2 text-xs text-[#C9A227]">⭐ {isAr ? "موصى بها" : "Recommended"}</span> : null}
                                {!networkAvailable ? <span className="ms-2 text-xs text-red-200">{isAr ? "غير متاحة" : "Unavailable"}</span> : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* ── Recipient address + QR ── */}
                    {selectedCommissionWalletAvailable ? (
                      <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                        <p className="text-xs font-medium text-[#9CA3AF] uppercase tracking-wider">
                          {isAr ? "إرسال إلى" : "Send To"} · {currencyText(COMMISSION_NETWORKS.find((n) => n.id === commissionNetwork)?.sublabel ?? commissionNetwork)}
                        </p>
                        <div className="flex items-center gap-2">
                          <code dir="ltr" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-left text-xs font-mono text-white break-all select-all">
                            {currencyText(selectedCommissionWallet)}
                          </code>
                          <Button
                            type="button" size="sm" variant="exchange-secondary"
                            className="shrink-0 h-8 w-8 p-0"
                            onClick={() => { void navigator.clipboard.writeText(selectedCommissionWallet); setCommissionCopied(true); window.setTimeout(() => setCommissionCopied(false), 2000); }}
                          >
                            {commissionCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                          </Button>
                        </div>
                        {commissionQrDataUrl ? (
                          <div className="flex justify-center pt-1">
                            <div className="rounded-xl bg-white p-3 shadow-lg">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={commissionQrDataUrl} alt={isAr ? `رمز QR لعنوان USDT على شبكة ${commissionNetwork}` : `QR code for ${commissionNetwork} USDT address`} className="h-36 w-36" />
                            </div>
                          </div>
                        ) : (
                          <div className="flex justify-center">
                            <div className="flex h-[168px] w-[168px] items-center justify-center rounded-xl border border-white/10 bg-black/30">
                              <Loader2 className="h-6 w-6 animate-spin text-[#C9A227]" />
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-300">
                        {currencyText(selectedCommissionWalletError)}
                      </p>
                    )}

                </> : null}

                {/* ── Step 0: Payer type selection ── */}
                {isLegacyPendingCommissionPayment ? null : !commissionPayerType ? (
                  <div className="space-y-4">
                    <p className="commission-notice text-sm font-medium text-white">{isAr ? "كيف ستدفع العمولة؟" : "How are you paying your commission?"}</p>
                    <div className="grid gap-3">
                      {/* Personal Wallet */}
                      <button
                        type="button"
                        onClick={() => { setCommissionPayerType("personal"); setCommissionAdvancedOpen(true); }}
                        className="group flex w-full items-start gap-4 rounded-2xl border border-white/12 bg-white/[0.03] px-4 py-4 text-start transition-all hover:border-[#A9D8F3]/50 hover:bg-[#A9D8F3]/5"
                      >
                        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-950/40 group-hover:border-emerald-400/60">
                          <Wallet className="h-5 w-5 text-emerald-400" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-white text-sm">{isAr ? "محفظة شخصية" : "Personal Wallet"}</p>
                          <p className="text-xs text-[#6B7280] mt-0.5">TronLink · Trust Wallet · SafePal · Ledger</p>
                          <p className="commission-notice text-xs text-[#9CA3AF] mt-2 leading-relaxed">{currencyText(isAr ? "أرسل المبلغ الدقيق من محفظتك. نتحقق من الاستلام ونحدّث العمولة تلقائيًا." : "Send the exact amount from your wallet. We verify receipt and update your commission automatically.")}</p>
                        </div>
                        <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-[#6B7280] group-hover:text-[#A9D8F3]" />
                      </button>
                      {/* Exchange / Broker */}
                      <button
                        type="button"
                        onClick={() => { setCommissionPayerType("exchange"); setCommissionAdvancedOpen(false); }}
                        className="group flex w-full items-start gap-4 rounded-2xl border border-white/12 bg-white/[0.03] px-4 py-4 text-start transition-all hover:border-[#A9D8F3]/50 hover:bg-[#A9D8F3]/5"
                      >
                        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-500/30 bg-blue-950/40 group-hover:border-blue-400/60">
                          <Building2 className="h-5 w-5 text-blue-400" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-white text-sm">{isAr ? "منصة تداول أو وسيط" : "Crypto Exchange or Broker"}</p>
                          <p className="text-xs text-[#6B7280] mt-0.5">Binance · Bybit · OKX · Coinbase · Kraken · Bitget · MEXC</p>
                          <p className="text-xs text-[#9CA3AF] mt-2 leading-relaxed">{isAr ? "تُفحص دفعتك تلقائيًا بعد السحب. استخدم معرّف المعاملة فقط إذا تأخر اكتشافها." : "Your withdrawal is checked automatically. Use the TxID only if detection is delayed."}</p>
                        </div>
                        <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-[#6B7280] group-hover:text-[#A9D8F3]" />
                      </button>
                    </div>
                    <Button type="button" variant="ghost" className="w-full text-[#6B7280] hover:text-white text-xs" onClick={() => setCommissionPayOpen(false)}>
                      {isAr ? "إلغاء" : "Cancel"}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* ── Back + payer type badge ── */}
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => { setCommissionPayerType(null); setCommissionPayMessage(null); }} className="flex items-center gap-1 text-xs text-[#6B7280] hover:text-white transition-colors">
                        <ChevronRight className="h-3.5 w-3.5 rotate-180" />
                        {isAr ? "رجوع" : "Back"}
                      </button>
                      <span className="text-[#6B7280]">·</span>
                      <span className="flex items-center gap-1.5 text-xs text-[#9CA3AF]">
                        {commissionPayerType === "personal" ? <><Wallet className="h-3.5 w-3.5 text-emerald-400" />{isAr ? "محفظة شخصية" : "Personal Wallet"}</> : <><Building2 className="h-3.5 w-3.5 text-blue-400" />{isAr ? "منصة / وسيط" : "Exchange / Broker"}</>}
                      </span>
                    </div>

                    {/* ── Instructions panel ── */}
                    {commissionPayerType === "personal" ? (
                      <div className="rounded-2xl border border-emerald-500/20 bg-emerald-950/20 p-4 space-y-3">
                        <p className="flex items-center gap-2 text-xs font-semibold text-emerald-300 uppercase tracking-wider">
                          <Wallet className="h-3.5 w-3.5" />
                          {isAr ? "الإرسال من محفظة شخصية" : "Sending from a Personal Wallet"}
                        </p>
                        <ol className="space-y-2">
                          {[
                            isAr ? "افتح محفظتك واضغط على إرسال أو تحويل." : "Open your wallet and tap Send or Transfer.",
                            isAr ? `اختر شبكة ${COMMISSION_NETWORKS.find((n) => n.id === commissionNetwork)?.sublabel ?? commissionNetwork}.` : `Select the ${COMMISSION_NETWORKS.find((n) => n.id === commissionNetwork)?.sublabel ?? commissionNetwork} network.`,
                            isAr ? "اختر USDT كعملة الإرسال." : "Select USDT as the token.",
                            isAr ? "الصق عنوان عمولة Alpha Traders الظاهر أعلاه." : "Paste the Alpha Traders commission address above.",
                            isAr ? "استخدم مبلغ الدفع الدقيق الذي نسخته." : "Use the copied exact payment amount.",
                            isAr ? "أكد الإرسال وانتظر تأكيد المعاملة." : "Confirm and send. Wait for the transaction to be confirmed.",
                          ].map((step, i) => (
                            <li key={i} className="flex items-start gap-2.5 text-xs text-[#D1D5DB]">
                              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-950/60 text-emerald-400 text-[10px] font-bold">
                                {i + 1}
                              </span>
                              {currencyText(step)}
                            </li>
                          ))}
                        </ol>
                        <p className="text-xs text-[#6B7280] pt-1">
                          {currencyText(isAr ? "⚠️ تأكد أن المعاملة إرسال USDT وليست مبادلة أو إيداعاً أو تفاعلاً آخر مع عقد." : "⚠️ Make sure the transaction is a USDT send — not a swap, deposit, or any other contract interaction.")}
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-blue-500/20 bg-blue-950/20 p-4 space-y-3">
                        <p className="flex items-center gap-2 text-xs font-semibold text-blue-300 uppercase tracking-wider">
                          <Building2 className="h-3.5 w-3.5" />
                          {isAr ? "الإرسال من منصة تداول أو وسيط" : "Sending from an Exchange or Broker"}
                        </p>
                        <ol className="space-y-2">
                          {[
                            isAr ? `انتقل إلى صفحة السحب أو الإرسال في المنصة واختر USDT على شبكة ${COMMISSION_NETWORKS.find((n) => n.id === commissionNetwork)?.sublabel ?? commissionNetwork}.` : `Go to your exchange's Withdraw or Send page and select USDT on ${COMMISSION_NETWORKS.find((n) => n.id === commissionNetwork)?.sublabel ?? commissionNetwork}.`,
                            isAr ? "الصق عنوان عمولة Alpha Traders كمستلم." : "Paste the Alpha Traders commission address as the recipient.",
                            isAr ? "اضبط مبلغ الاستلام على مبلغ الدفع المنسوخ. أضف الرسوم فقط إذا كانت تُخصم من التحويل." : "Set the receive amount to the copied payment amount. Add the fee only if it is deducted from the transfer.",
                            isAr ? "أكد السحب وانتظر تأكيد شبكة البلوك تشين." : "Confirm the withdrawal and wait for blockchain confirmation.",
                            isAr ? "تُفحص الدفعات كل دقيقة، وتُحدّث حالة العمولة تلقائيًا بعد التحقق." : "Payments are checked every minute. Your commission updates automatically after verification.",
                            isAr ? "إذا تأخر اكتشاف الدفعة، انسخ معرّف المعاملة من سجل السحب والصقه أدناه للتحقق. لا تدفع مرة أخرى." : "If detection is delayed, copy the TxID from withdrawal history and verify it below. Do not pay again.",
                          ].map((step, i) => (
                            <li key={i} className="flex items-start gap-2.5 text-xs text-[#D1D5DB]">
                              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-blue-500/40 bg-blue-950/60 text-blue-400 text-[10px] font-bold">
                                {i + 1}
                              </span>
                              {currencyText(step)}
                            </li>
                          ))}
                        </ol>
                        <p className="text-xs text-[#93C5FD] pt-1">
                          {currencyText(isAr
                            ? "إذا رفضت Binance المبلغ بسبب الحد الأدنى للسحب، استخدم محفظة على الشبكة المختارة أو منصة أخرى. لا تغيّر أو تقرّب المبلغ المطلوب."
                            : "If Binance rejects the amount because of its withdrawal minimum, use a wallet on the selected network or another exchange. Never change or round the required amount.")}
                        </p>
                      </div>
                    )}

                    {/* ── Transaction hash ── */}
                    {commissionPayerType === "personal" ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => setCommissionAdvancedOpen((v) => !v)}
                          className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 text-xs text-[#9CA3AF] hover:text-white transition-colors"
                        >
                          <span className="font-medium">{isAr ? "اختياري: إذا تأخر الاكتشاف، تحقق بمعرّف المعاملة" : "Optional: detection delayed? Verify with transaction ID"}</span>
                          {commissionAdvancedOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        {commissionAdvancedOpen ? (
                          <div className="mt-2 space-y-1 rounded-xl border border-white/8 bg-black/20 px-4 py-3">
                            <Input
                              dir="ltr"
                              placeholder={isAr ? "معرّف TRC20 أو BEP20 يبدأ بـ 0x" : "TRC20 TxID or BEP20 0x hash"}
                              value={commissionTxSignature}
                              onChange={(event) => setCommissionTxSignature(event.target.value)}
                             onPaste={(event) => {
                               event.preventDefault();
                               setCommissionTxSignature(normalizeTransactionHash(event.clipboardData.getData("text")));
                             }}
                             className="text-left font-mono text-xs"
                           />
                           <p className="text-xs text-[#6B7280]">
                             {currencyText(isAr ? "ستجده في نشاط المحفظة أو سجل المعاملات. يجب أن يكون معاملة إرسال USDT، وليس مبادلة أو صفقة أو تفاعلاً آخر." : "Find this in your wallet’s Activity or Transaction History. It must be the USDT send transaction — not a swap, trade, or other interaction.")}
                           </p>
                         </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-[#9CA3AF] uppercase tracking-wider">{isAr ? "اختياري: معرّف المعاملة إذا تأخر الاكتشاف" : "Optional: Transaction ID if detection is delayed"}</p>
                        <Input
                         dir="ltr"
                         placeholder={isAr ? "معرّف TRC20 أو BEP20 يبدأ بـ 0x" : "TRC20 TxID or BEP20 0x hash"}
                         value={commissionTxSignature}
                         onChange={(event) => setCommissionTxSignature(event.target.value)}
                         onPaste={(event) => {
                           event.preventDefault();
                           setCommissionTxSignature(normalizeTransactionHash(event.clipboardData.getData("text")));
                         }}
                         className="text-left font-mono text-xs"
                        />
                        <p className="text-xs leading-5 text-[#9CA3AF]">{isAr ? "التحقق التلقائي يعمل دون إرسال معرّف. إذا تأخر اكتشاف الدفعة، انسخ معرّفها الأصلي من سجل السحب؛ لا تدفع مرة أخرى." : "Automatic checks work without submitting an ID. If detection is delayed, copy the original payment ID from withdrawal history; do not pay again."}</p>
                      </div>
                    )}

                    {/* ── Error / success message ── */}
                    {commissionPayMessage ? (
                      <ActionFeedback revealKey={commissionPayMessageFeedbackKey} role={commissionPayMessage.startsWith("✅") || commissionPayMessage.startsWith("⏳") ? "status" : "alert"}>
                      {(() => {
                        const msg = commissionPayMessage;
                        if (msg.startsWith("✅")) {
                          return (
                            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3 text-xs text-emerald-200">
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                              <span className="commission-notice">{currencyText(isAr && !containsArabicText(msg) ? "تم التحقق من دفع العمولة بنجاح." : msg.replace("✅ ", ""))}</span>
                            </div>
                          );
                        }
                        if (msg.startsWith("⏳")) {
                          return (
                            <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/30 bg-blue-950/30 p-3 text-xs text-blue-100">
                              <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
                              <span>{currencyText(msg.replace("⏳ ", ""))}</span>
                            </div>
                          );
                        }
                        const wrongNetwork = msg.match(/found on (\w+), not (\w+)/i);
                        if (wrongNetwork) {
                          return (
                            <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-3 text-xs space-y-1 text-amber-100">
                              <p className="flex items-center gap-1.5 font-semibold text-amber-300">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                {currencyText(isAr ? `تم العثور على المعاملة على شبكة ${wrongNetwork[1]}` : `Transaction found on ${wrongNetwork[1]}`)}
                              </p>
                              <p>{isAr ? <>اختر <strong>{currencyText(wrongNetwork[1])}</strong> كشبكة الدفع ثم أرسل المعاملة مرة أخرى.</> : <>Please select <strong>{currencyText(wrongNetwork[1])}</strong> as your payment network and submit the transaction again.</>}</p>
                            </div>
                          );
                        }
                        if (msg.includes("but not the supported USDT contract") || msg.includes("not official USDT") || msg.includes("send USDT (not USDC")) {
                          return (
                            <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-3 text-xs space-y-1 text-amber-100">
                              <p className="flex items-center gap-1.5 font-semibold text-amber-300">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                {isAr ? "تم اكتشاف عملة غير صحيحة" : "Wrong token detected"}
                              </p>
                              <p className="commission-notice">{currencyText(isAr ? "نقلت هذه المعاملة عملة مختلفة. يجب دفع العمولة بعملة USDT." : "This transaction transferred a different token. Commission must be paid in USDT.")}</p>
                            </div>
                          );
                        }
                        if (msg.includes("does not include any transfer to or from the Alpha Traders commission wallet") || msg.includes("Please verify you submitted the correct transaction hash")) {
                          return (
                            <div className="rounded-xl border border-red-500/30 bg-red-950/30 p-3 text-xs space-y-1 text-red-100">
                              <p className="commission-notice flex items-center gap-1.5 font-semibold text-red-300">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                {isAr ? "هذه المعاملة ليست دفعة العمولة" : "Transaction is not your commission payment"}
                              </p>
                              <p className="commission-notice">{currencyText(isAr ? "تم العثور على المعاملة، لكنها لا تتضمن تحويلاً إلى محفظة عمولات Alpha Traders. أرسل رمز المعاملة الدقيق لدفعة USDT الموضحة أعلاه." : "We found this transaction, but it does not include a transfer to the Alpha Traders commission wallet. Please submit the exact transaction hash from when you sent the USDT payment above.")}</p>
                            </div>
                          );
                        }
                        return (
                          <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-950/30 p-3 text-xs text-red-200">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                            <span>{currencyText(isAr && !containsArabicText(msg) ? "تعذّر التحقق من الدفعة. تأكد من التفاصيل وحاول مرة أخرى." : msg)}</span>
                          </div>
                        );
                      })()}
                      </ActionFeedback>
                    ) : null}

                    {/* ── Actions ── */}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button variant="exchange"
                        type="button"
                        disabled={commissionPayBusy || !commissionTxSignature.trim() || !selectedCommissionWalletAvailable}
                        onClick={() => void handleCommissionPayNow()}
                        className="font-semibold"
                      >
                        {commissionPayBusy ? <><Loader2 className="me-2 h-3.5 w-3.5 animate-spin" />{isAr ? "جارٍ التحقق…" : "Verifying…"}</> : (isAr ? "التحقق من الدفع" : "Verify Payment")}
                      </Button>
                      <Button type="button" variant="exchange-secondary" onClick={() => setCommissionPayOpen(false)}>
                        {isAr ? "إلغاء" : "Cancel"}
                      </Button>
                    </div>
                  </div>
                )}

              </CardContent>
            </Card>
              </details> : null}
            </section>
          ) : null}

          {!isSuspendedSeller ? <Card id="create-listing" tabIndex={-1} className="order-30 scroll-mt-24 border-white/10 bg-[#0B0B0B]/90">
            <CardHeader className="p-4 sm:p-6">
              <CardTitle>{isAr ? "إنشاء عرض جديد" : "Create Listing"}</CardTitle>
              <CardDescription>
                {isAr ? "الكمية، طريقة الدفع، ثم المراجعة." : "Amount, payment method, then review."}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
              {listingCreationBlocked && listingCreateResult?.tone !== "success" ? (
                <div className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
                  <p className={listingBlockedByCommission ? "commission-notice font-semibold" : "font-semibold"}>{listingBlockedByCommission ? (isAr ? "🔒 العرض جاهز بعد تسوية العمولة" : "🔒 Listing unlocks after payment") : listingBlockedByActiveLimit ? (isAr ? "وصلت إلى الحد الأقصى للعروض المفتوحة" : "Open listing limit reached") : (isAr ? "إنشاء العروض متوقف حالياً" : "Listing creation is currently blocked")}</p>
                  <p className="commission-notice mt-1 text-sm text-[#FDE68A]">{currencyText(isAr && !containsArabicText(listingCreationBlockedReason) ? "راجع العروض النشطة أو العمولات أو حالة الامتثال لمعرفة الإجراء المطلوب." : listingCreationBlockedReason)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {listingBlockedByActiveLimit ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="exchange-secondary"
                        onClick={() => {
                          void scrollToMyListingsSection();
                        }}
                      >
                        {isAr ? "إدارة العروض" : "Manage Listings"}
                      </Button>
                    ) : null}
                    {listingBlockedByCommission ? (
                      <Button type="button" size="sm" variant="exchange-secondary" onClick={props.reviewPayableCommissions} className="min-h-11 gap-2">
                        <span aria-hidden="true">💳</span>{isAr ? "دفع العمولة" : "Pay commission"}
                      </Button>
                    ) : null}
                    {listingBlockedByMarketplaceEnforcement ? (
                      <Button type="button" size="sm" variant="exchange-secondary" onClick={openMarketplaceCompliancePayment}>
                        {isAr ? "فتح امتثال السوق" : "Open Marketplace Compliance"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <form className="mx-auto grid min-w-0 max-w-3xl gap-4" onSubmit={(event) => {
                if (listingStep !== 3) {
                  event.preventDefault();
                  if (canAdvanceListing && !listingCreationBlocked) changeListingStep(listingStep === 1 ? 2 : 3);
                  return;
                }
                if (rangeIssue) { event.preventDefault(); return; }
                void handleSellerListingCreateSubmit(event);
              }}>
                <ol hidden={listingCreateResult?.tone === "success"} aria-label={isAr ? "خطوات إنشاء العرض" : "Create listing steps"} className={cn("grid grid-cols-3 gap-2", listingCreateResult?.tone === "success" && "hidden")}>
                  {(isAr ? ["الكمية", "الدفع", "المراجعة"] : ["Amount", "Payment", "Review"]).map((label, index) => (
                    <li key={index}>
                      <button type="button" aria-current={listingStep === index + 1 ? "step" : undefined}
                        disabled={index + 1 > listingStep}
                        onClick={() => changeListingStep((index + 1) as 1 | 2 | 3)}
                        className={cn("alpha-step-tab flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-2 py-2 text-sm disabled:opacity-45", listingStep === index + 1 ? "border-[#A9D8F3]/60 bg-[#A9D8F3]/10 text-[#A9D8F3]" : index + 1 < listingStep ? "border-emerald-400/25 bg-emerald-400/5 text-emerald-200" : "border-white/10 text-[#D1D5DB]")}>
                        <span aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center">{index + 1 < listingStep ? <Check className="h-4 w-4" /> : index === 0 ? <Wallet className="h-4 w-4" /> : index === 1 ? <WalletCards className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}</span>{currencyText(label)}
                      </button>
                    </li>
                  ))}
                </ol>
                {listingCreateResult?.tone !== "success" ? <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-white/10"><div className="alpha-step-progress h-full rounded-full bg-[#D4AF37]" style={{ width: `${listingStep / 3 * 100}%` }} /></div> : null}
                <div className={cn("min-w-0 space-y-4", listingStep === 3 && "hidden")}>
                  <ListingCreateSection hidden={listingStep !== 1} id="create-amount-heading" number={1} icon={<Wallet className="h-4 w-4" />} title={isAr ? "الكمية والسعر" : "Amount & price"}>
                    {props.wiseEnabled || isWiseListing ? <div className="space-y-2"><label htmlFor="create-bank-provider" className="block text-sm font-medium">{isAr ? "مسار الدفع والعملة" : "Payment route and currency"}</label><select id="create-bank-provider" value={listingCreateForm.bankTransferProvider ?? "israeli_bank"} onChange={event => setListingCreateForm(previous => ({ ...previous, bankTransferProvider: event.target.value as "israeli_bank" | "wise", currency: event.target.value === "wise" ? "USD" : "ILS", price: "", paymentMethods: ["Bank Transfer"], wiseAccountId: "", bankAccountId: "", bankName: "" }))} className="min-h-11 w-full rounded-lg border border-white/20 bg-[#111] px-3"><option className="currency-money" value="israeli_bank">{isAr ? "الطرق المحلية · ILS" : "Local payment methods · ILS"}</option><option className="currency-money" value="wise" disabled={!props.wiseEnabled}>{isAr ? "تحويل بنكي ← Wise · USD" : "Bank transfer → Wise · USD"}</option></select>{isWiseListing ? <p className="text-xs text-amber-200">{currencyText(isAr ? "الأسعار بالدولار؛ لا يوجد تحويل تلقائي من الشيكل ولا ضمان أن USDT يساوي دولارًا واحدًا." : "Prices are in USD; there is no automatic ILS conversion or assumption that 1 USDT equals 1 USD.")}</p> : null}</div> : null}
                    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-2">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-available" required>{currencyText(isAr ? "USDT المتاح" : "Available USDT")}</FieldLabel>
                  <GroupedDecimalInput
                    id="create-available"
                    aria-invalid={rangeIssue?.field === "availableAmount" || undefined}
                    aria-describedby={rangeIssue?.field === "availableAmount" ? "create-range-issue" : undefined}
                    placeholder={isAr ? "مثال: 25,000" : "e.g. 25,000"}
                    value={listingCreateForm.availableAmount}
                    onValueChange={(nextAmount) => {
                      setListingCreateForm((prev) => {
                        // Keep an explicit cap even if an intermediate keystroke matches it.
                        const followsAmount = !prev.maximumTrade || (prev.maximumTradeFollowsAmount ?? listingMaximumTracksAvailableAmount(prev));
                        return { ...prev, availableAmount: nextAmount, maximumTradeFollowsAmount: followsAmount,
                          maximumTrade: followsAmount ? nextAmount : prev.maximumTrade };
                      });
                    }}
                    inputMode="decimal"
                    aria-required
                    className={`currency-money ${cn("h-12 text-base md:h-11 md:text-base", requiredFieldClasses({ value: listingCreateForm.availableAmount, required: true }))}`}
                  />
                  <p className="text-sm text-[#9CA3AF]">{isAr ? "حتى 6 منازل عشرية." : "Up to 6 decimal places."}</p>
                </div>
                <div className="min-w-0 space-y-2">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-price" required>{currencyText(isWiseListing ? (isAr ? "سعر كل USDT بالدولار USD" : "Price per USDT (USD)") : (isAr ? "سعر USDT بالشيكل" : "Price per USDT (ILS)"))}</FieldLabel>
                  <GroupedDecimalInput
                    id="create-price"
                    inputMode="decimal"
                    placeholder={isAr ? "السعر لكل USDT" : "Price per USDT"}
                    value={listingCreateForm.price}
                    normalize={normalizeDecimalInput}
                    onValueChange={(price) => setListingCreateForm((prev) => ({ ...prev, price }))}
                    aria-required
                    aria-invalid={listingCreatePriceInvalid || undefined}
                    className={`currency-money ${cn("h-12 text-base transition-all duration-200 md:h-11 md:text-base", requiredFieldClasses({ value: listingCreateForm.price, required: true, invalid: listingCreatePriceInvalid }))}`}
                  />
                  <p className={`text-sm transition-colors duration-200 ${
                    listingCreatePriceInvalid ? "text-red-300" : listingCreatePriceValid ? "text-emerald-300" : "text-[#9CA3AF]"
                  }`}>
                    {currencyText(isWiseListing ? (isAr ? "أدخل السعر المتفق عليه لكل USDT بالدولار USD." : "Enter the agreed USD price per USDT.") : !marketReferenceAvailable ? (isAr ? "بانتظار سعر USD/ILS محدّث" : "Waiting for a fresh USD/ILS quote") : listingCreatePriceInvalid
                      ? (isAr ? `السعر يتجاوز الحد الأقصى المسموح (${formatIls(maxAllowedListingPrice)}).` : `Price exceeds maximum allowed (${formatIls(maxAllowedListingPrice)}).`)
                      : listingCreatePriceValid
                        ? (isAr ? `السعر صالح. الحد الأقصى المسموح هو ${formatIls(maxAllowedListingPrice)}.` : `Valid price. Maximum allowed is ${formatIls(maxAllowedListingPrice)}.`)
                        : (isAr ? `أدخل سعراً لا يتجاوز ${formatIls(maxAllowedListingPrice)}.` : `Enter a price up to ${formatIls(maxAllowedListingPrice)}.`))}
                  </p>
                </div>
                <div className="min-w-0 space-y-2">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-network" required>{isAr ? "الشبكة" : "Network"}</FieldLabel>
                  <select id="create-network" className="flex h-12 w-full rounded-xl border border-white/15 bg-[#101010] px-3 py-2 text-base text-white md:h-11 md:text-base transition focus:border-[#C9A227]/60 focus:outline-none focus:ring-2 focus:ring-[#C9A227]/30" value={listingCreateForm.network} onChange={(event) => setListingCreateForm((prev) => ({ ...prev, network: event.target.value as SupportedNetwork }))}>
                    <option value="TRC20">TRC20</option>
                    <option value="ERC20">ERC20</option>
                    <option value="BEP20">BEP20</option>
                    <option value="SOL">SOL</option>
                  </select>
                </div>
                    </div>
              {!isWiseListing ? <HelpDetails title={isAr ? "سعر السوق وحدود السعر" : "Market price details"} className={listingCreateGuardCardTone}>
                <p className="text-sm font-semibold text-[#D4AF37]">{currencyText(isAr ? "حماية سعر السوق المباشر" : "Live Market Price Guard")}</p>
                <p className={`mt-1 text-sm ${marketReferenceAvailable ? "text-emerald-300" : "text-amber-200"}`}>
                  {currencyText(marketReferenceAvailable ? (marketSnapshot?.pairs.usdtIls.quoteStatus === "closed" ? (isAr ? "آخر إغلاق" : "LAST CLOSE") : (isAr ? "مباشر" : "LIVE")) : (isAr ? "بانتظار سعر USD/ILS محدّث. النشر متوقف مؤقتاً." : "Waiting for a fresh USD/ILS quote. Publishing is paused."))}
                </p>
                <div className="mt-2 grid gap-1 sm:grid-cols-2">
                  <p>{currencyText("USD / ILS")} = <span className="font-semibold text-white">{currencyText(marketPricePerUsdt > 0 ? `₪${marketPricePerUsdt.toFixed(5)}` : "—")}</span></p>
                  <p>{currencyText(isAr ? "أقصى سعر للعرض" : "Maximum listing price")}: <span className="font-semibold text-white">{moneyText(marketReferenceAvailable ? formatIls(maxAllowedListingPrice) : "—")}</span></p>
                  {listingCreateAmount > 0 ? <p className="sm:col-span-2">{moneyText(listingCreateForm.availableAmount)} {currencyText("USDT")} ≈ <span className="font-semibold text-white">{moneyText(formatIls(listingCreateAmount * marketPricePerUsdt))}</span></p> : null}
                </div>
              </HelpDetails> : null}
                  <h5 className="border-t border-white/10 pt-4 text-sm font-semibold text-white">{currencyText(isAr ? "حدود الطلب (USDT)" : "Order limits (USDT)")}</h5>
                    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-2">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-min-trade">{currencyText(isAr ? "أدنى صفقة (USDT)" : "Minimum Trade (USDT)")}</FieldLabel>
                  <GroupedDecimalInput
                    id="create-min-trade"
                    placeholder={DEFAULT_LISTING_MINIMUM}
                    value={listingCreateForm.minimumTrade}
                    onValueChange={(minimumTrade) => setListingCreateForm((prev) => ({ ...prev, minimumTrade }))}
                    inputMode="decimal"
                    aria-invalid={rangeIssue?.field === "minimumTrade" || undefined}
                    aria-describedby={rangeIssue?.field === "minimumTrade" ? "create-minimum-help create-range-issue" : "create-minimum-help"}
                    className="currency-money h-12 text-base md:h-11 md:text-base"
                  />
                  <p id="create-minimum-help" className="text-sm text-[#9CA3AF]">{currencyText(isAr
                    ? `الحد الأدنى ${DEFAULT_LISTING_MINIMUM} USDT. اترك الحقل فارغًا لاعتماده أو أدخل مبلغًا أعلى.`
                    : `Leave blank for the ${DEFAULT_LISTING_MINIMUM} USDT minimum or enter a higher amount.`, { preserveMoneyPrecision: true })}</p>
                </div>
                <div className="min-w-0 space-y-2">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-max-trade" required>{currencyText(isAr ? "أقصى صفقة (USDT)" : "Maximum Trade (USDT)")}</FieldLabel>
                  <GroupedDecimalInput
                    id="create-max-trade"
                    placeholder={isAr ? "أكبر مبلغ" : "Largest amount"}
                    value={listingCreateForm.maximumTrade}
                    onValueChange={(normalizedMax) => setListingCreateForm((prev) => {
                      const listedAmount = toNumber(prev.availableAmount);
                      if (listedAmount <= 0) {
                        return { ...prev, maximumTrade: "", maximumTradeFollowsAmount: true };
                      }
                      const requestedMax = toNumber(normalizedMax);
                      if (!normalizedMax || normalizedMax.endsWith(".") || requestedMax <= listedAmount) {
                        return { ...prev, maximumTrade: normalizedMax,
                          maximumTradeFollowsAmount: listingMaximumTracksAvailableAmount({ availableAmount: prev.availableAmount, maximumTrade: normalizedMax }) };
                      }
                      return { ...prev, maximumTrade: normalizeTradeAmountInput(listedAmount), maximumTradeFollowsAmount: true };
                    })}
                    inputMode="decimal"
                    aria-required
                    aria-invalid={rangeIssue?.field === "maximumTrade" || undefined}
                    aria-describedby={rangeIssue?.field === "maximumTrade" ? "create-range-issue" : undefined}
                    className={`currency-money ${cn("h-12 text-base md:h-11 md:text-base", requiredFieldClasses({ value: listingCreateForm.maximumTrade, required: true, invalid: rangeIssue?.field === "maximumTrade" }))}`}
                  />
                  <p className="text-sm text-[#9CA3AF]">{currencyText(isAr ? "لا يتجاوز كمية USDT المتاحة." : "Cannot exceed available USDT.")}</p>
                </div>
                    </div>
                    {rangeIssue ? <p id="create-range-issue" role="alert" className="mt-2 text-sm text-amber-200">{currencyText(rangeIssue.message, { preserveMoneyPrecision: true })}</p> : null}
                  </ListingCreateSection>
                  <ListingCreateSection hidden={listingStep !== 2} id="create-payment-heading" number={2} icon={<WalletCards className="h-4 w-4" />} title={isAr ? "طرق الدفع" : "Payment methods"}>
                <div className="min-w-0 space-y-3">
                  <FieldLabel className="text-sm normal-case tracking-normal" required>{isAr ? "طريقة الدفع" : "Payment Method"}</FieldLabel>
                  {atmNotice ? <p role="status" className="mt-2 text-sm text-amber-200">{currencyText(atmNotice)}</p> : null}
                  <div className="mt-3 grid gap-2 2xl:grid-cols-3">
                    {MARKETPLACE_PAYMENT_METHODS.map((method) => {
                      const selected = listingCreateSelectedMethods.includes(method);
                      return (
                        <button
                          key={`create-method-${method}`}
                          type="button"
                          disabled={isWiseListing && method !== "Bank Transfer"}
                          aria-pressed={selected}
                          onClick={() => setListingCreateForm((prev) => {
                            if (prev.bankTransferProvider === "wise") return { ...prev, paymentMethods: ["Bank Transfer"] };
                            const nextMethods = toggleSelection(prev.paymentMethods, method, MAX_LISTING_PAYMENT_METHODS, true);
                            return syncListingBankSelection({
                              ...prev,
                              paymentMethods: nextMethods,
                              bankName: requiresBankSelection(nextMethods) ? prev.bankName : "",
                            }, sellerBankAccounts);
                          })}
                          className={`min-h-12 min-w-0 rounded-xl p-3 text-start ${
                            selected
                              ? "exchange-action-primary"
                              : "exchange-action-secondary"
                          }`}
                        >
                          <span className="flex items-center justify-between gap-3">
                            <span className="min-w-0 break-words text-sm font-medium text-white">{currencyText(paymentMethodEmoji(method))} {currencyText(paymentMethodLabel(method, isAr))}</span>
                            <span aria-hidden="true" className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-md border", selected ? "border-[#6CAEFF] bg-[#6CAEFF]/20 text-[#93C5FD]" : "border-white/25")}>
                              {selected ? <Check className="h-3.5 w-3.5" /> : null}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-sm text-[#9CA3AF]">{currencyText(isWiseListing ? (isAr ? "التحويل البنكي عبر Wise بالدولار USD فقط." : "Bank transfer via Wise in USD only.") : (isAr ? `اختر حتى ${MAX_LISTING_PAYMENT_METHODS} طرق. يختار المشتري طريقة واحدة عند فتح الصفقة.` : `Select up to ${MAX_LISTING_PAYMENT_METHODS} methods. Buyers choose one method when they open the trade.`))}</p>
                  {listingCreateRequiresBankAccount ? <p className="mt-2 text-sm text-[#D1D5DB]">{isAr ? "التحويل البنكي يتطلب حسابًا بنكيًا محفوظًا." : "Bank Transfer requires a saved bank account."}</p> : null}
                </div>
                {listingCreateRequiresBank ? (
                <div className="min-w-0 border-t border-white/10 pt-4">
                  <FieldLabel className="text-sm normal-case tracking-normal" required>{listingCreateRequiresBankAccount ? (isAr ? "البنوك المدعومة" : "Supported banks") : (isAr ? "بنوك السحب بلا بطاقة" : "Cardless withdrawal banks")}</FieldLabel>
                  <p className="mt-1 text-sm text-[#D1D5DB]">{listingCreateRequiresBankAccount
                    ? (isAr ? `اختر حتى ${bankSelectionLimit} بنوك تقبل التحويل منها.` : `Choose up to ${bankSelectionLimit} banks you accept transfers from.`)
                    : (isAr ? `اختر حتى ${bankSelectionLimit} بنوك يمكنك استلام السحب بلا بطاقة منها. لا تحتاج إلى إدخال تفاصيل حسابك البنكي.` : `Choose up to ${bankSelectionLimit} banks where you can collect cardless withdrawals. No personal bank account details are needed.`)}</p>
                  <div className="mt-3 grid gap-2" data-testid="create-bank-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 7rem), 1fr))" }}>
                    {ISRAELI_BANKS.map((bank) => {
                      const selected = listingCreateSelectedBanks.includes(bank.name);
                      return (
                        <button
                          key={bank.id}
                          type="button"
                          aria-pressed={selected}
                          disabled={!selected && listingCreateSelectedBanks.length >= bankSelectionLimit}
                          onClick={() => setListingCreateForm((prev) => {
                            const nextBanks = toggleSelection(parseIsraeliBankSelection(prev.bankName), bank.name, bankSelectionLimit);
                            return { ...prev, bankName: serializeIsraeliBankSelection(nextBanks) };
                          })}
                          className={`min-h-12 min-w-0 rounded-xl border p-2.5 disabled:opacity-50 text-start transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A227] ${
                            selected
                              ? "exchange-action-primary"
                              : "exchange-action-secondary"
                          }`}
                        >
                          <div className="relative flex min-w-0 flex-col items-start gap-2 pe-4">
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-black/35">
                              {renderBankLogo(bank)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-sm font-medium text-white">{currencyText(getIsraeliBankDisplayName(bank.name, locale))}</p>
                            </div>
                            {selected ? <Check aria-hidden="true" className="absolute end-0 top-0 h-4 w-4 text-[#93C5FD]" /> : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {listingCreateSelectedBanks.length ? <p className="mt-2 text-sm text-[#93C5FD]">{isAr ? "المحدد" : "Selected"}: {currencyText(listingCreateSelectedBanks.map((bankName) => getIsraeliBankDisplayName(bankName, locale)).join(isAr ? "، " : ", "))}</p> : null}
                </div>
                ) : null}
                {listingCreateRequiresBankAccount ? (
                <div className="min-w-0 border-t border-white/10 pt-4">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-bank-account" required>{isAr ? "حساب البنك لاستلام الدفع" : "Payout bank account"}</FieldLabel>
                  {sellerBankAccountsLoading ? (
                    <p className="mt-2 text-sm text-[#D1D5DB]">{isAr ? "جارٍ تحميل الحسابات البنكية..." : "Loading saved bank accounts..."}</p>
                  ) : sellerBankAccounts.length === 0 ? (
                    <p className="mt-2 text-sm text-amber-300">
                      {isAr ? "لا توجد حسابات بنكية محفوظة. أضف حسابًا في" : "No saved bank accounts found. Add one in"} <a href={`/${locale}/settings?tab=profile#seller-bank-accounts`} className="text-[#93C5FD] underline underline-offset-2">{isAr ? "الإعدادات" : "Settings"}</a>.
                    </p>
                  ) : (
                    <>
                      <select
                        id="create-bank-account"
                        className="exchange-select mt-2 flex h-12 w-full min-w-0 rounded-xl border border-white/15 bg-[#101010] px-3 py-2 text-base text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A227] md:h-11 md:text-base"
                        value={listingCreateForm.bankAccountId}
                        onChange={(event) => setListingCreateForm((prev) => {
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
                        <option value="">{isAr ? "اختر الحساب البنكي" : "Select bank account"}</option>
                        {sellerBankAccounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {`${getIsraeliBankDisplayName(account.bankName, locale)} • ${account.maskedAccountNumber ?? `****${account.accountLast4}`}${account.isDefault ? (isAr ? " (افتراضي)" : " (Default)") : ""}`}
                          </option>
                        ))}
                      </select>
                      <p className="mt-2 text-sm text-[#9CA3AF]">{isAr ? "تظهر التفاصيل البنكية بعد قبولك للصفقة فقط." : "Bank details appear only after you accept the trade."}</p>
                    </>
                  )}
                </div>
                ) : null}
                {isWiseListing ? <WiseAccountSelect id="create-wise-account" locale={locale} purpose="receiving" accounts={props.wiseAccounts ?? []} loading={props.wiseAccountsLoading} value={listingCreateForm.wiseAccountId ?? ""} onChange={wiseAccountId => setListingCreateForm(previous => ({ ...previous, wiseAccountId }))} /> : null}
                  </ListingCreateSection>
                </div>
                <ListingCreateSection hidden={listingStep !== 3} id="create-review-heading" number={3} icon={<CheckCircle2 className="h-4 w-4" />} title={isAr ? "المراجعة والنشر" : "Review & publish"}>
                {listingCreateResult?.tone !== "success" ? <>
                <HelpDetails title={isAr ? "إضافة ملاحظة للمشترين (اختياري)" : "Add a note for buyers (optional)"}>
                <div className="min-w-0 space-y-2">
                  <FieldLabel className="text-sm normal-case tracking-normal" htmlFor="create-description" optional optionalLabel={isAr ? "اختياري" : "optional"}>{isAr ? "وصف البائع" : "Seller Description"}</FieldLabel>
                  <Textarea id="create-description" className="min-h-[96px] text-base md:text-base" placeholder={isAr ? "أخبر المشترين عن شروطك" : "Tell buyers about your terms"} value={listingCreateForm.sellerDescription} onChange={(event) => setListingCreateForm((prev) => ({ ...prev, sellerDescription: event.target.value }))} />
                </div>
                </HelpDetails>
                <div className="min-w-0 rounded-xl border border-white/10 bg-black/20 p-3">
                  <p className="text-sm font-semibold text-white">{isAr ? "ملخص عرضك" : "Your listing"}</p>
                  <dl className="mt-3 space-y-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <dt className="text-[#9CA3AF]">{currencyText(isAr ? "الكمية المتاحة" : "Available")}</dt>
                      <dd data-testid="create-summary-amount" dir="ltr" className="min-w-0 break-words font-medium">{moneyText(listingCreateForm.availableAmount || "0", { preserveMoneyPrecision: true })} {currencyText("USDT")}</dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <dt className="text-[#9CA3AF]">{currencyText(isAr ? "السعر لكل USDT" : "Price per USDT")}</dt>
                      <dd dir="ltr" className="min-w-0 break-words font-medium">{moneyText(formatListingFiat(listingCreatePrice || 0))}</dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <dt className="text-[#9CA3AF]">{isAr ? "حدود الصفقة" : "Trade range"}</dt>
                      <dd data-testid="create-summary-range" dir="ltr" className="min-w-0 break-words font-medium">{moneyText(listingCreateForm.minimumTrade || DEFAULT_LISTING_MINIMUM, { preserveMoneyPrecision: true })} – {moneyText(listingCreateForm.maximumTrade || listingCreateForm.availableAmount || "0", { preserveMoneyPrecision: true })} {currencyText("USDT")}</dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <dt className="text-[#9CA3AF]">{isAr ? "الشبكة" : "Network"}</dt>
                      <dd dir="ltr" className="text-white">{listingCreateForm.network}</dd>
                    </div>
                    <div className="space-y-1">
                      <dt className="text-[#9CA3AF]">{isAr ? "طرق الدفع" : "Payment methods"}</dt>
                      <dd className="break-words text-white">{currencyText(listingCreateSelectedMethods.length
                        ? listingCreateSelectedMethods.map((method) => `${paymentMethodLabel(method, isAr)}${isWiseListing && method === "Bank Transfer" ? " · Wise · USD" : ""}`).join(isAr ? "، " : ", ")
                        : (isAr ? "اختر طريقة دفع" : "Choose a payment method"))}</dd>
                    </div>
                    {listingCreateRequiresBank && listingCreateSelectedBanks.length ? (
                      <div className="space-y-1">
                        <dt className="text-[#9CA3AF]">{isAr ? "البنوك المحددة" : "Selected banks"}</dt>
                        <dd className="break-words text-white">{listingCreateSelectedBanks.map((bank) => getIsraeliBankDisplayName(bank, locale)).join(isAr ? "، " : ", ")}</dd>
                      </div>
                    ) : null}
                    {isWiseListing ? <div className="space-y-1"><dt className="text-[#9CA3AF]">{currencyText(isAr ? "حساب استلام USD" : "USD receiving account")}</dt><dd><bdi>{props.wiseAccounts?.find(account => account.id === listingCreateForm.wiseAccountId)?.accountHolderName}</bdi> · <bdi dir="ltr">****{props.wiseAccounts?.find(account => account.id === listingCreateForm.wiseAccountId)?.accountLast4}</bdi></dd></div> : null}
                  </dl>
                  <div className="mt-4 space-y-1 border-t border-white/10 pt-4">
                    <p className="text-sm text-[#9CA3AF]">{isAr ? "القيمة الإجمالية للعرض" : "Total listing value"}</p>
                    <p data-testid="create-summary-total" dir="ltr" className="break-words text-2xl font-semibold">{moneyText(formatListingFiat(listingCreateTotalIls))}</p>
                    <p className="commission-notice text-sm text-[#9CA3AF]">{isAr ? "قبل عمولة المنصة على الصفقات المكتملة." : "Before platform commission on completed trades."}</p>
                  </div>
                </div>
                <div className="commission-notice-panel rounded-xl border p-3 text-sm">
                  <p className="commission-notice text-sm font-semibold text-[#F4D87A]">{isAr ? "عمولة المنصة" : "Platform Commission"}</p>
                  <p className="commission-notice mt-2 text-sm leading-6">{brandText(isAr ? "1% على المشتري + 1% على البائع. بعد كل صفقة مكتملة، تدفع لألفا كامل 2% بعملة USDT." : "1% buyer + 1% seller. After each completed trade, you pay Alpha the full 2% in USDT.")}</p>
                  <label className="mt-3 flex min-h-12 cursor-pointer items-start gap-3 py-2 text-sm text-[#E5E7EB]">
                    <input
                      type="checkbox"
                      checked={listingCommissionAgreement}
                      onChange={(event) => setListingCommissionAgreement(event.target.checked)}
                      className="mt-0.5 h-5 w-5 shrink-0 rounded border-white/25 bg-black/40 text-[#C9A227] focus:ring-[#C9A227]"
                    />
                    <span className="commission-notice">{brandText(isAr ? "أوافق على دفع الحصتين (2%) وتحمّل أي نقص في حصة المشتري." : "I agree to pay both shares (2%) and cover any missing buyer fee.")}</span>
                  </label>
                  <p className="mt-2 text-sm text-[#D1D5DB]">{isAr ? <>اقرأ السياسة كاملة في <Link href="/safety-trust" locale={locale} className="text-[#93C5FD] underline underline-offset-2">مركز الأمان والثقة</Link>.</> : <>Read full policy in the <Link href="/safety-trust" locale={locale} className="text-[#93C5FD] underline underline-offset-2">Safety & Trust Center</Link>.</>}</p>
                </div>
                {!marketReferenceAvailable || listingCreatePriceInvalid || listingCreateTradeRangeInvalid || !listingCreateSelectedMethods.length || (listingCreateRequiresBank && !listingCreateSelectedBanks.length) || (listingCreateRequiresBankAccount && !listingCreateForm.bankAccountId) || listingCreateBankAccountMismatch || !listingCommissionAgreement ? (
                <div className={`rounded-xl border p-3 transition-colors ${listingCreateGuardTone}`}>
                  <div className="flex items-start gap-2">
                    <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0 space-y-2 text-sm">
                      <p className="font-medium">
                        {moneyText(!isWiseListing && !marketReferenceAvailable ? (isAr ? "بانتظار سعر USD/ILS محدّث" : "Waiting for a fresh USD/ILS quote") : listingCreatePriceInvalid ? (isAr ? `السعر يتجاوز الحد الأقصى المسموح (${formatIls(maxAllowedListingPrice)})` : `Price exceeds maximum allowed (${formatIls(maxAllowedListingPrice)})`) : (isAr ? "راجع التفاصيل أدناه قبل الإرسال" : "Check the details below before submitting"))}
                      </p>
                      {!listingCreateSelectedMethods.length ? <p className="text-amber-200">{isAr ? "اختر طريقة دفع واحدة على الأقل." : "Choose at least one payment method."}</p> : null}
                      {listingCreateTradeRangeInvalid ? <p className="text-amber-200">{currencyText(isAr ? "يجب ألّا يقلّ الحد الأقصى عن الحد الأدنى وألّا يتجاوز كمية USDT المتاحة." : "The maximum must be at least the minimum and cannot exceed available USDT.")}</p> : null}
                      {listingCreateRequiresBank && !listingCreateSelectedBanks.length ? <p className="text-amber-200">{isAr ? "اختر بنكاً مدعوماً واحداً على الأقل قبل الإرسال." : "Select at least one supported bank before submitting."}</p> : null}
                      {listingCreateRequiresBankAccount && !listingCreateForm.bankAccountId ? <p className="text-amber-200">{isAr ? "اختر حساباً بنكياً واحداً لاستلام الدفعات قبل الإرسال." : "Select one payout bank account before submitting."}</p> : null}
                      {listingCreateBankAccountMismatch ? (
                        <p className="text-red-200">
                          {currencyText(listingCreateSelectedBankAccount
                            ? (isAr ? `يجب أن تشمل البنوك المدعومة بنك استلام الدفعات (${getIsraeliBankDisplayName(listingCreateSelectedBankAccount.bankName, "ar")}).` : `Supported banks must include your payout bank (${getIsraeliBankDisplayName(listingCreateSelectedBankAccount.bankName, "en")}).`)
                            : (isAr ? "حساب استلام الدفعات المحدد لم يعد متاحاً. اختر حساباً بنكياً محفوظاً مرة أخرى." : "Your selected payout bank account is no longer available. Choose a saved bank account again."))}
                        </p>
                      ) : null}
                      {!listingCommissionAgreement ? <p className="commission-notice text-amber-200">{isAr ? "يجب الموافقة على سياسة العمولة للطرفين قبل النشر." : "Accept the two-sided commission policy before publishing."}</p> : null}
                    </div>
                  </div>
                </div>
                ) : null}
                </> : null}
                {listingCreateResult ? (
                  <ActionFeedback revealKey={listingCreateResult}
                    id="listing-publish-result"
                    data-feedback-scroll={listingCreateResult.tone === "success" ? "instant" : undefined}
                    tabIndex={-1}
                    role={listingCreateResult.tone === "error" ? "alert" : "status"}
                    aria-live={listingCreateResult.tone === "error" ? "assertive" : "polite"}
                    className={cn(
                      "flex min-w-0 items-start justify-between gap-3 rounded-xl border p-4 text-sm shadow-[0_0_0_1px_rgba(255,255,255,0.03)] animate-in fade-in-0 slide-in-from-top-1 duration-300",
                      listingCreateResult.tone === "error"
                        ? "border-red-500/45 bg-red-950/35 text-red-100"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-100",
                    )}
                  >
                    <span className="flex min-w-0 items-start gap-2 break-words">
                      {listingCreateResult.tone === "error" ? (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
                      ) : (
                        <span aria-hidden="true" className="alpha-success-badge inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-300/25 bg-emerald-300/10 text-[#F4D87A]"><PartyPopper className="h-6 w-6" /></span>
                      )}
                      <span>{currencyText(isAr && !containsArabicText(listingCreateResult.message) ? (listingCreateResult.tone === "error" ? "تعذّر نشر العرض. راجع الحقول وحاول مرة أخرى." : "تم نشر عرضك في السوق.") : listingCreateResult.message)}</span>
                    </span>
                    <button
                      type="button"
                      aria-label={isAr ? "إغلاق نتيجة نشر العرض" : "Dismiss listing result"}
                      onClick={() => { setListingCreateResult(null); if (listingCreateResult.tone === "success") changeListingStep(1); }}
                      className={cn(
                        "shrink-0 rounded-full p-0.5 transition hover:text-white",
                        listingCreateResult.tone === "error" ? "text-red-300" : "text-emerald-300",
                      )}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </ActionFeedback>
                ) : null}
                {listingCreateResult?.tone === "success" ? (
                  <div className="space-y-3">
                    <Button variant="exchange" type="button" className="min-h-12 w-full" onClick={() => { void scrollToMyListingsSection(); }}>{isAr ? "إدارة العروض" : "Manage Listings"}</Button>
                    {!listingCreationBlocked ? <Button type="button" variant="exchange-secondary" className="min-h-12 w-full seller-cta" onClick={() => { setListingCreateResult(null); changeListingStep(1); }}><CreateListingLabel>{isAr ? "إنشاء عرض آخر" : "Create another listing"}</CreateListingLabel></Button> : null}
                  </div>
                ) : <div className="space-y-2">
                  <Button variant="exchange" type="submit" className="min-h-12 w-full whitespace-normal px-4 py-3 seller-cta" disabled={Boolean(rangeIssue) || isListingCreateSubmitDisabled || listingActionKey === "create:new"}>
                    {listingActionKey === "create:new" ? (isAr ? "جارٍ النشر..." : "Publishing...") : <CreateListingLabel>{isAr ? "نشر العرض" : "Publish listing"}</CreateListingLabel>}
                  </Button>
                  <p className="text-center text-sm leading-5 text-[#9CA3AF]">{isAr ? "سيظهر عرضك للمشترين فور نشره." : "Buyers can see your listing as soon as you publish."}</p>
                </div>}
                </ListingCreateSection>
                <div className="flex flex-wrap items-center gap-3">
                  {listingStep > 1 && listingCreateResult?.tone !== "success" ? <Button type="button" variant="exchange-secondary" className="min-h-12" onClick={() => changeListingStep(listingStep === 3 ? 2 : 1)}>{isAr ? "رجوع" : "Back"}</Button> : null}
                  {listingStep < 3 ? <Button variant="exchange" type="button" className="min-h-12 flex-1" disabled={!canAdvanceListing || listingCreationBlocked} onClick={() => changeListingStep(listingStep === 1 ? 2 : 3)}>{listingStep === 1 ? (isAr ? "متابعة إلى الدفع" : "Continue to payment") : (isAr ? "مراجعة العرض" : "Review listing")}</Button> : null}
                </div>
              </form>
            </CardContent>
          </Card> : null}

          {sellerWorkspaceMessage ? (
            <ActionFeedback revealKey={sellerWorkspaceMessageFeedbackKey} id="listing-publish-result" tabIndex={-1} role="status" aria-live="polite" className="order-25 flex items-start justify-between gap-3 rounded-xl border border-white/20 bg-white/5 p-4 text-sm text-white animate-in fade-in-0 slide-in-from-top-1 duration-300">
              <span>{currencyText(sellerWorkspaceMessage)}</span>
              <button
                type="button"
                aria-label={isAr ? "إغلاق" : "Dismiss"}
                onClick={() => setSellerWorkspaceMessage(null)}
                className="shrink-0 rounded-full p-0.5 text-emerald-300 transition hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </ActionFeedback>
          ) : null}

          <Card id="purchase-requests-section" tabIndex={-1} className="order-5 scroll-mt-2 border-white/10 lg:scroll-mt-24 bg-[#0B0B0B]/90">
            <CardHeader>
              <CardTitle>{isAr ? "طلبات الشراء" : "Purchase Requests"}</CardTitle>
              <CardDescription>{isAr ? "إدارة طلبات المشترين الواردة لك." : "Manage incoming buyer purchase requests."}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 md:grid-cols-2">
                <Input placeholder={isAr ? "ابحث بمعرّف الصفقة أو المشتري أو العرض..." : "Search by trade ID, buyer, listing..."} value={sellerTradeQuery} onChange={(event) => setSellerTradeQuery(event.target.value)} />
                <select aria-label={desktopNavigation ? (isAr ? "تصفية طلبات الشراء" : "Filter purchase requests") : undefined} className="flex h-11 w-full rounded-xl border border-white/15 bg-[#101010] px-3 py-2 text-sm text-white" value={sellerTradeStatus} onChange={(event) => setSellerTradeStatus(event.target.value as typeof sellerTradeStatus)}>
                  <option value="all">{isAr ? "الحالة: الكل" : "Status: All"}</option>
                  {desktopNavigation ? <option value="active">{isAr ? "الصفقات النشطة" : "Active trades"}</option> : null}
                  <option value="pending">{tradeStatusLabel("pending", isAr)}</option>
                  <option value="accepted">{tradeStatusLabel("accepted", isAr)}</option>
                  <option value="payment_sent">{tradeStatusLabel("payment_sent", isAr)}</option>
                  <option value="funds_received">{tradeStatusLabel("funds_received", isAr)}</option>
                  <option value="usdt_release_pending">{tradeStatusLabel("usdt_release_pending", isAr)}</option>
                  <option value="usdt_sent">{tradeStatusLabel("usdt_sent", isAr)}</option>
                  <option value="review_open">{tradeStatusLabel("review_open", isAr)}</option>
                  <option value="declined">{tradeStatusLabel("declined", isAr)}</option>
                  <option value="cancelled">{tradeStatusLabel("cancelled", isAr)}</option>
                </select>
              </div>
              {isWorkspaceWidgetsLoading || (desktopNavigation && purchaseRequestsState === "loading") ? (
                Array.from({ length: 2 }).map((_, index) => (
                  <div key={`seller-requests-skeleton-${index}`} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="h-3 w-28 animate-pulse rounded bg-white/10" />
                    <div className="mt-3 h-4 w-full animate-pulse rounded bg-white/10" />
                    <div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-white/10" />
                  </div>
                ))
              ) : null}
              {desktopNavigation && purchaseRequestsState === "error" ? (
                <div role="alert" className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">
                  <p>{isAr ? "تعذر تحميل أحدث صفقاتك. حاول مرة أخرى." : "We couldn't load your latest trades. Please try again."}</p>
                  <Button type="button" size="sm" variant="exchange-secondary" className="mt-3" onClick={onRetryPurchaseRequests}>
                    {isAr ? "إعادة المحاولة" : "Retry"}
                  </Button>
                </div>
              ) : null}
              {desktopNavigation && !isWorkspaceWidgetsLoading && purchaseRequestsState === "ready" && sortedSellerRequests.length === 0 ? (
                <div role="status" className="rounded-2xl border border-white/10 bg-black/20 p-5 text-center">
                  <MessageCircle className="mx-auto h-5 w-5 text-[#C9A227]" />
                  <p className="mt-2 text-sm font-medium text-white">{sellerTradeStatus === "active" && !sellerTradeQuery.trim()
                    ? (isAr ? "لا توجد صفقات نشطة حالياً." : "There are no active trades currently.")
                    : sellerRequests.length === 0
                      ? (isAr ? "لا توجد طلبات شراء حتى الآن." : "No purchase requests yet.")
                      : (isAr ? "لا توجد طلبات تطابق البحث." : "No requests match your filters.")}</p>
                  <p className="mt-1 text-xs text-[#9CA3AF]">{isAr ? "ستظهر طلبات المشترين الجديدة هنا." : "New buyer requests will appear here."}</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button type="button" size="sm" variant="exchange-secondary" onClick={() => scrollToMyListingsSection()}>
                      {isAr ? "عرض عروضي" : "View My Listings"}
                    </Button>
                    {sellerRequests.length > 0 ? (
                      <Button type="button" size="sm" variant="exchange-secondary" onClick={() => { setSellerTradeQuery(""); setSellerTradeStatus("all"); }}>
                        {isAr ? "عرض جميع الطلبات" : "View All Requests"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {!desktopNavigation && !isWorkspaceWidgetsLoading && sellerRequests.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-black/20 p-5 text-center">
                  <MessageCircle className="mx-auto h-5 w-5 text-[#C9A227]" />
                  <p className="mt-2 text-sm font-medium text-white">{isAr ? "لا توجد طلبات شراء قيد الانتظار" : "No purchase requests yet."}</p>
                  <p className="mt-1 text-xs text-[#9CA3AF]">{isAr ? "ستظهر طلبات المشترين الجديدة هنا." : "New buyer requests will appear here."}</p>
                </div>
              ) : null}
              {(sellerRequestSections.action.length || sellerRequestSections.active.length || sellerRequestSections.waiting.length) ? (
                <div className="space-y-3">
                  {sellerRequestSections.action.length ? (
                    <div className="rounded-xl border border-[#C9A227]/35 bg-[#C9A227]/10 px-3 py-2 text-xs font-medium text-[#FDE68A]">
                      {isAr ? "تحتاج إلى إجراء منك" : "Requires Your Action"} · {formatMoneyNumber(sellerRequestSections.action.length)}
                    </div>
                  ) : null}
                  {sellerRequestSections.active.length ? (
                    <div className="rounded-xl border border-white/15 bg-black/25 px-3 py-2 text-xs font-medium text-white">
                      {isAr ? "صفقات نشطة" : "Active Trades"} · {formatMoneyNumber(sellerRequestSections.active.length)}
                    </div>
                  ) : null}
                  {sellerRequestSections.waiting.length ? (
                    <div className="rounded-xl border border-[#6CAEFF]/35 bg-[#6CAEFF]/10 px-3 py-2 text-xs font-medium text-[#BFDBFE]">
                      {isAr ? "قيد الانتظار" : "Waiting"} · {formatMoneyNumber(sellerRequestSections.waiting.length)}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {(sellerPrimaryRequestsExpanded
                ? sortedSellerRequests
                : sortedSellerRequests.slice(0, isMobileViewport ? 1 : 2)
              ).map((request) => (
                <SellerTradeRequestCard key={request.id} request={request} workspace={props} />
              ))}
              {sortedSellerRequests.length > (isMobileViewport ? 1 : 2) ? (
                <div className="flex justify-start">
                  <Button
                    type="button"
                    size="sm"
                    variant="exchange-secondary"
                    onClick={() => setSellerPrimaryRequestsExpanded((prev) => !prev)}
                  >
                    {currencyText(sellerPrimaryRequestsExpanded
                      ? (isAr ? "عرض أقل" : "Show less")
                      : (isAr ? `عرض الكل (${sortedSellerRequests.length - (isMobileViewport ? 1 : 2)})` : `View All (${sortedSellerRequests.length - (isMobileViewport ? 1 : 2)})`))}
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
          <div ref={setSellerDashboardListingsTarget} className="order-5" />

          <div className="order-6">
            {renderNotificationCenterCard("notification-center-section")}
          </div>

          <div className="order-39 h-px w-full" aria-hidden />
          {deferredSellerPanelsReady ? (
            <div className="order-40 grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
              <Card className="order-50 border-white/10 bg-[#0B0B0B]/90">
                <CardHeader>
                  <CardTitle>{isAr ? "ملف البائع" : "Seller Profile"}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-[#D1D5DB]">
                  {accountTotalsNotice}
                  <div className="flex items-center gap-3">
                    {sessionUser?.profilePhotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={sessionUser.profilePhotoUrl} alt={isAr ? `صورة ${sessionUser.fullName}` : `${sessionUser.fullName} profile`} className="h-13 w-13 rounded-full border border-white/15 object-cover" />
                    ) : (
                      <div className="inline-flex h-13 w-13 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] text-sm font-semibold text-[#D1D5DB]">
                        {currencyText(privateAccountName
                          .split(" ")
                          .map((part) => part[0])
                          .join("")
                          .slice(0, 2))}
                      </div>
                    )}
                    <div className="min-w-0 break-words">
                      <p className="text-base font-semibold text-white"><bdi dir="auto">{currencyText(privateAccountName)}</bdi></p>
                      {!isPublicOwnerIdentity(sessionUser) ? <p className="text-xs text-[#9CA3AF]">{isAr ? "معرّف AT العام" : "Public AT ID"}: {sessionUser ? <PublicAccountId value={publicAccountId(sessionUser)} audience="seller" rank={sellerOverviewStats.reputation?.level} /> : "—"}</p> : null}
                      <RoleBadge variant={welcomeRole} locale={isAr ? "ar" : "en"} />
                    </div>
                  </div>
                  <p>{isAr ? "عضو منذ" : "Member Since"}: <span className="text-white"><bdi dir="ltr">{sessionUser?.createdAt ? new Date(sessionUser.createdAt).toLocaleDateString(isAr ? "ar-IL-u-nu-latn" : "en-IL") : "—"}</bdi></span></p>
                  <p>{isAr ? "اللغات" : "Languages"}: <span className="text-white"><bdi dir="auto">{currencyText(sessionUser?.languages?.length ? sessionUser.languages.map((language) => spokenLanguageLabel(language, isAr)).join(isAr ? "، " : ", ") : (isAr ? "العربية" : "English"))}</bdi></span></p>
                  <p>{isAr ? "الشبكات المفضلة" : "Preferred Networks"}: <span className="text-white"><bdi dir="ltr">{currencyText(sessionUser?.preferredNetworks?.join(", ") || "TRC20")}</bdi></span></p>
                  <p>{isAr ? "التقييم" : "Rating"}: <span className="text-white"><bdi dir="auto">{sellerOverviewStats.rating.text}</bdi></span></p>
                  <p>{isAr ? "نسبة النجاح" : "Success Rate"}: <span className="text-white"><bdi dir="ltr">{sellerOverviewStats.successRate.toFixed(1)}{isAr ? "٪" : "%"}</bdi></span></p>
                  <p>{isAr ? "الصفقات المكتملة" : "Completed Trades"}: <span className="text-white"><bdi dir="ltr">{completedTradesText}</bdi></span></p>
                  <p>{currencyText(isAr ? "إجمالي حجم USDT" : "Total USDT Volume")}: <span className="text-white"><bdi dir="ltr">{currencyText(lifetimeVolumeText)}</bdi></span></p>
                  <p>{isAr ? "العروض الحالية" : "Current Listings"}: <span className="text-white"><bdi dir="ltr">{sellerOverviewStats.activeListings}</bdi></span></p>
                  <p>{isAr ? "متوسط وقت الاستجابة" : "Average Response Time"}: <span className="text-white">{currencyText(sellerOverviewStats.averageResponseTime)}</span></p>
                  <p>{isAr ? "الحالة" : "Status"}: <span className="text-white">{sessionUser && <UserPresence userId={sessionUser.id} initial={sessionUser} isAr={isAr} compact />}</span></p>
                  <p>{isAr ? "آخر نشاط" : "Last Active"}: <span className="text-white">{sessionUser && <UserPresence userId={sessionUser.id} initial={sessionUser} isAr={isAr} />}</span></p>
                  <p>{isAr ? "نبذة" : "Bio"}: <span className="text-white"><bdi dir="auto">{currencyText(safeText(sessionUser?.bio, isAr ? "بائع USDT محترف على Alpha Exchange." : "Professional USDT seller on Alpha Exchange."))}</bdi></span></p>
                  <p>{isAr ? "خبرة التداول" : "Trading Experience"}: <span className="text-white"><bdi dir="auto">{currencyText(safeText(sessionUser?.tradingExperience, isAr ? "خبرة احترافية في التداول" : "Professional trading experience"))}</bdi></span></p>
                  <p>{isAr ? "ساعات العمل" : "Working Hours"}: <span className="text-white"><bdi dir="auto">{currencyText(safeText(sessionUser?.workingHours, isAr ? "الأحد-الخميس، 09:00-21:00" : "Sun-Thu, 09:00-21:00"))}</bdi></span></p>
                  <p>{isAr ? "حالة الحساب" : "Account Status"}: <span className="text-white">{currencyText(sellerAccountStatusLabel(sessionUser?.sellerStatus, isAr))}</span></p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(sellerOverviewStats.reputation?.badges ?? []).map((badge) => (
                      <span key={badge} className="rounded-full border border-[#6CAEFF]/30 bg-[#6CAEFF]/10 px-2 py-1 text-[11px] text-[#93C5FD]">
                        {sellerBadgeLabel(badge, isAr)}
                      </span>
                    ))}
                  </div>
                  {sellerOverviewStats.completedTrades === 0 ? (
                    <div className="mt-2 rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-[#9CA3AF]">
                      {isAr ? "لا توجد صفقات مكتملة بعد. أكمل أول صفقة لبناء سجل ثقة قوي." : "No Trades Yet. Complete your first trade to start building trust history."}
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              {marketInsightsCard}

              <Card className="border-white/10 bg-[#0B0B0B]/90">
                <CardHeader>
                  <CardTitle>{isAr ? "لوحة البائع" : "Seller Command Center"}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {accountTotalsNotice}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-[#D1D5DB]">
                      <p className="uppercase tracking-[0.12em] text-[#9CA3AF]">{isAr ? "حجم التداول الكلي" : "Lifetime Trade Volume"}</p>
                      <p className="mt-1 text-lg font-semibold text-white">{currencyText(lifetimeVolumeText)}</p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-[#D1D5DB]">
                      <p className="uppercase tracking-[0.12em] text-[#9CA3AF]">{isAr ? "متوسط التقييم" : "Average Rating"}</p>
                      <p className="mt-1 text-lg font-semibold text-white">{sellerOverviewStats.rating.text}</p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-[#D1D5DB]">
                      <p className="uppercase tracking-[0.12em] text-[#9CA3AF]">{isAr ? "الصفقات المكتملة" : "Completed Trades"}</p>
                      <p className="mt-1 text-lg font-semibold text-white">{completedTradesText}</p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-[#D1D5DB]">
                      <p className="uppercase tracking-[0.12em] text-[#9CA3AF]">{isAr ? "مستوى البائع" : "Seller Level"}</p>
                      <div className="mt-2"><RankBadge rank={props.sellerRankSummary?.sellerLevel ?? sellerOverviewStats.reputation?.level} locale={isAr ? "ar" : "en"} audience="seller" /></div>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card className="border-white/10 bg-[#0B0B0B]/90 xl:col-span-2">
                <CardHeader>
                  <CardTitle>{isAr ? "الخط الزمني للنشاط" : "Activity Timeline"}</CardTitle>
                  <CardDescription>{isAr ? "الأحدث أولاً، مجمّع حسب التاريخ، في بطاقات نشاط مختصرة." : "Newest first, grouped by date, with compact activity cards."}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {!activityHistory.length ? (
                    <p className="text-xs text-[#9CA3AF]">{isAr ? "يتم تحديث الخط الزمني تلقائياً عند التداول والتقييم وإدارة العروض." : "Your timeline updates automatically as you trade, review, and manage listings."}</p>
                  ) : (
                    groupedActivityHistory.map((group) => (
                      <div key={group.dayKey} className="rounded-2xl border border-white/10 bg-black/20 p-3">
                        <p className="text-[11px] uppercase tracking-[0.14em] text-[#9CA3AF]">{currencyText(group.label)}</p>
                        <div className="mt-3 grid gap-2 lg:grid-cols-2 xl:grid-cols-3">
                          {group.items.slice(0, 3).map((entry) => {
                            const copy = localizeActivityCopy(entry, locale);
                            return (
                              <div key={entry.id} className="rounded-xl border border-white/10 bg-black/25 p-3 text-xs text-[#D1D5DB]">
                                <div className="flex items-start justify-between gap-3">
                                  <p className="font-medium text-white"><bdi dir="auto">{currencyText(copy.title)}</bdi></p>
                                  <p className="shrink-0 text-[#9CA3AF]">{new Date(entry.createdAt).toLocaleTimeString(isAr ? "ar-IL-u-nu-latn" : "en-IL", { hour: "2-digit", minute: "2-digit" })}</p>
                                </div>
                                <p className="mt-1 line-clamp-2 text-[#9CA3AF]"><bdi dir="auto">{currencyText(copy.details)}</bdi></p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          ) : (
            <Card ref={sellerDeferredPanelsRef} className="order-40 border-white/10 bg-[#0B0B0B]/90">
              <CardHeader>
                <CardTitle>{isAr ? "جاري تحميل الرؤى المتقدمة" : "Advanced insights load on demand"}</CardTitle>
                <CardDescription>
                  {isAr
                    ? "تظهر الإشعارات، التحليلات، والملفات الثانوية عند فتح هذا الجزء لتسريع التفاعل الأولي."
                    : "Notifications, analytics, and secondary reputation widgets hydrate when this section comes into view so the shell stays fast."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={`deferred-seller-panel-${index}`} className="rounded-xl border border-white/10 bg-black/20 p-4">
                    <div className="h-3 w-44 animate-pulse rounded bg-white/10" />
                    <div className="mt-3 h-4 w-full animate-pulse rounded bg-white/10" />
                    <div className="mt-2 h-4 w-4/5 animate-pulse rounded bg-white/10" />
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
  );
}
