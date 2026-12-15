"use client";

import { tradeAmountLimitIssue, tradeListingMaximum } from "@/lib/listing-trade-limits";
import { isDemandReservedTrade, MAX_SELLER_ACTIVE_TRADES } from "@/lib/requestable-listing";
import { canonicalizeTradeAmount } from "@alpha-traders/contracts";
import { ActualDeliveryFields } from "./actual-delivery-fields";
import { buyerCounterofferTimelineLabel } from "@/lib/trade-proposal-notice";

import { isTradeRoomLocale, roomText, type TradeRoomLocale } from "@/lib/trade-room-copy";
import { TradeRoomLanguageSelect, TradeRoomLocaleProvider, useTradeRoomLocale } from "./trade-room-locale";
import { isCardlessAcceptanceRelease, confirmsTradeRoomStatus, getSmartTradeGuidance, isKnownTradeRoomStatus } from "@/lib/smart-trade-guidance";
import { SmartTradeGuide, tradeGuideBlockMessage, tradeGuideNextActor, tradeRecordedPaymentNotice } from "./smart-trade-guide";
import { TradeRoomParticipants } from "./trade-room-participants";
import { TradeRoomMobileNavigation } from "./trade-room-mobile-navigation";
import { getTradeRoomNextStep } from "@/lib/trade-room-next-step";
import { CopyTradeField, ProtectedWithdrawalDetails } from "./trade-private-details";
import { useTradeRoomAnalytics } from "./use-trade-room-analytics";
import { useTradeRoomClock } from "./use-trade-room-clock";
import { useTradeWalletQr } from "./use-trade-wallet-qr";

import { TradeLocationComposer } from "./trade-location-composer";
import { readChatWallet, TradeChatWalletCard } from "./trade-chat-wallet-card";
import { TradeLocationCard } from "./trade-location-card";
import { canShareTradeLocation, TRADE_LOCATION_UNAVAILABLE } from "@/lib/trade-location-policy";
import { TRADE_LOCATION_MESSAGE, type TradeChatLocation } from "@alpha-traders/contracts";
import { formatMoneyNumber } from "@/lib/accent-text";
import { hasOwnerCorrectedReceipt, receiptEventLabel, sellerFeeResponsibilityNotice, tradePaymentReceiptConfirmation, isTradeChatOpen, chatWalletNetwork, CHAT_WALLET_NETWORKS, tradeWalletShareError, TRADE_CHAT_MESSAGE_MAX_LENGTH, OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH } from "@alpha-traders/contracts";

import { AttentionSiren } from "@/components/ui/attention-siren";
import { publicAccountName } from "@/lib/public-account-identity";

import { currencyText, moneyText } from "@/components/ui/currency-text";
import { ACTION_FEEDBACK_REVEALED, ActionFeedback, useActionFeedbackState } from "@/components/ui/action-feedback";
import { useActionDialog } from "@/components/ui/use-action-dialog";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, BellRing, CheckCircle2, ChevronDown, Clock3, Copy, LoaderCircle, MessageCircle, Paperclip, SendHorizontal, ShieldCheck, Upload, Wallet, X } from "lucide-react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { Link, useRouter } from "@/i18n/navigation";
import { navigateOrRevealResult } from "@/lib/client-success-navigation";
import { PAGE_SECTION_NAVIGATION_EVENT } from "@/lib/page-section-navigation";
import { publishTradeHeaderActivity, toTradeHeaderActivity } from "@/lib/trade-header-activity";
import { commissionPaymentDestination } from "@/lib/commission-payment-destination";
import { TradeTermsPanel, type TradeTermsDraftPreview } from "./trade-terms-panel";
import { TradeFinancialBreakdown } from "./trade-financial-breakdown";
import { TradeChatMessageLabel, TradeChatMessageStatus } from "./trade-chat-message-label";
import { tradeChatPublicId } from "@/lib/trade-chat-presentation";
import { useTradeChatReadReceipts, type TradeChatReceipt } from "./use-trade-chat-read-receipts";
import { OwnerTradeHistoryPage } from "./owner-trade-history";
import { CompletedTradeCorrection } from "@/components/admin/completed-trade-correction";
import { TradeReceiptPanel } from "./trade-receipt-panel";
import { CompletedTradeHistory } from "./completed-trade-history";
import { TradeEvidenceViewer } from "./trade-evidence-viewer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MarketplaceListing, PurchaseRequest, TradeChatMessage, TradeTimelineEntry, UserRole } from "@/types/alpha-exchange";
import { formatTradeId } from "@/lib/format-id";
import {
  acquireTradeRoomMutation,
  canBuyerCancelTrade,
  canSellerCancelTrade,
  canSellerDeclineTrade,
  confirmsTradeRoomEvidence,
  releaseTradeRoomMutation,
  tradeRoomEvidenceId,
  tradeActionConfirmationKey,
} from "@/lib/trade-room-actions";
import { clearTradeRoomCache, readTradeRoomCache, writeTradeRoomCache } from "@/lib/trade-room-client";
import { hasIrreversibleRequestProgress } from "@/lib/trade-cancellation";
import { matchesTradeRoomRoute } from "@/lib/trade-room-route-match";
import { postTradeReview, TradeReviewTimeoutError } from "@/lib/trade-review-client";
import { fetchClientJson, runClientRequest } from "@/lib/client-request-deadline";
import { isBankDetailsDisclosureStage, isBankTransferPaymentMethod, isCardlessAtmPaymentMethod, isCashTradePaymentMethod, isCashTradeUsdtSentConfirmationAvailable, isFaceToFacePaymentMethod, isSellerTradeCompletionAvailable, isSellerEvidenceRequiredForPaymentMethod, normalizeMarketplacePaymentMethod } from "@/lib/marketplace-payment-methods";
import { getIsraeliBankDisplayName, parseIsraeliBankSelection } from "@/lib/israeli-banks";
import { useOptionalCanonicalSession } from "@/components/auth/canonical-session-provider";
import { localizeTradeRoomSystemMessage } from "@/lib/trade-room-system-message-localization";
import { UserSafetyActions } from "@/components/account/user-safety-actions";
import { CardlessWithdrawalFields } from "./cardless-withdrawal-fields";
import { localizeCardlessWithdrawalMessage, parseCardlessWithdrawalDetails, validateCardlessIlsAmount, type CardlessVerificationKind } from "@alpha-traders/contracts";

type Locale = "ar" | "en";

type TradeRoomData = {
  request: PurchaseRequest;
  listing: MarketplaceListing | null;
  counterpart: { buyerName: string; sellerName: string; buyerPublicId?: string; sellerPublicId?: string };
  canViewPrivateIdentity?: boolean;
  ownerIdentityLabels?: Record<string, string>;
  messages: TradeChatMessage[];
  poke: {
    available: boolean;
    canPoke: boolean;
    cooldownUntil: string | null;
    cooldownRemainingSeconds: number;
    counterpartRole: "buyer" | "seller" | null;
  };
  deadlineAt: string | null;
  timeRemainingSeconds: number | null;
  releaseDeadlineActive: boolean;
  releaseDeadlineOverdue: boolean;
  isOverdue: boolean;
  hasOpenDispute: boolean;
  canOpenDispute: boolean;
  sellerCommissionDueAmount: number;
  sellerCommissionDueCount: number;
  sellerPayableCommissionId?: string;
  sellerPayableCommissionAmount?: number;
  _timing?: {
    trigger?: string;
    publishedAtEpochMs?: number | null;
    snapshotMs?: number;
    sentAtEpochMs?: number;
    publishToSentMs?: number | null;
  };
};

type TradeRoomBankDetails = {
  requestId: string;
  tradeId: string;
  bankAccountId: string;
  accountHolderName: string;
  bankName: string;
  branchNumber: string;
  accountNumber: string;
  accountLast4: string;
  bankTransferProvider?: "israeli_bank" | "wise";
  currency?: "USD";
  routingNumber?: string;
  accountType?: "checking" | "savings";
  bankAddress?: string;
  buyerSender?: { accountHolderName: string; routingNumber: string; accountNumber: string; accountType: "checking" | "savings"; currency: "USD" };
};

type TradeRoomChatPostPayload = {
  code?: string;
  error?: string;
  message?: TradeChatMessage;
};

function confirmsChatMessage(value: unknown, requestId: string, actorId: string, clientMessageId: string): value is TradeChatMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const message = value as TradeChatMessage;
  return typeof message.id === "string" && Boolean(message.id) && !message.id.startsWith("optimistic-msg-")
    && message.kind === "user" && message.purchaseRequestId === requestId
    && message.senderUserId === actorId && message.clientMessageId === clientMessageId
    && typeof message.message === "string" && typeof message.createdAt === "string"
    && Number.isFinite(Date.parse(message.createdAt))
    && Array.isArray(message.readByUserIds) && message.readByUserIds.every(id => typeof id === "string");
}

type ActorSession = {
  id: string;
  role: UserRole;
  fullName: string;
};

type TradeRoomPageProps = {
  locale: Locale;
  requestId: string;
  actor: ActorSession;
};

type StepId = "request" | "accepted" | "payment" | "verifying" | "release" | "completed";

type PrimaryStatus = "accepted" | "declined" | "payment_sent" | "funds_received" | "usdt_release_pending" | "usdt_sent" | "completed";

type StatusPrimaryAction = {
  label: string;
  successLabel: string;
  mode: "status";
  nextStatus: PrimaryStatus;
  command?: "complete_cash_trade" | "complete_trade";
  confirmationMessage?: string;
  requiresEvidenceSide?: "buyer" | "seller";
};

type UploadPrimaryAction = {
  label: string;
  successLabel: string;
  mode: "upload";
  uploadSide: "buyer" | "seller";
};

type PrimaryAction = StatusPrimaryAction | UploadPrimaryAction;

type TradeRoomDeepLinkTarget = "status-banner" | "action-required" | "evidence" | "chat";

const ALLOWED_EVIDENCE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);
const ALLOWED_CHAT_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_EVIDENCE_SIZE_BYTES = 8 * 1024 * 1024;
const CHAT_SEND_TIMEOUT_MS = 12_000;
const TRADE_ROOM_RECONNECT_BASE_MS = 1_000;
const TRADE_ROOM_RECONNECT_MAX_MS = 15_000;
const TRADE_ROOM_DEBUG = process.env.NEXT_PUBLIC_ALPHA_EXCHANGE_DEBUG_TRADE_ROOM === "1";
const COMPLETED_TRADE_STATUSES = new Set<PurchaseRequest["status"]>(["review_open", "completed", "locked"]);
const PERF_LOG = process.env.NEXT_PUBLIC_ALPHA_EXCHANGE_DEBUG_TRADE_ROOM === "1";

type TradeStep = { id: StepId; icon: string; label: { en: string; ar: string } };

const STEP_ORDER: TradeStep[] = [
  { id: "request", icon: "📝", label: { en: "Request Submitted", ar: "تم إرسال الطلب" } },
  { id: "accepted", icon: "🤝", label: { en: "Seller Accepted", ar: "وافق البائع" } },
  { id: "payment", icon: "💳", label: { en: "Buyer Sent Payment", ar: "أرسل المشتري الدفع" } },
  { id: "verifying", icon: "🔍", label: { en: "Seller Confirmed Payment", ar: "أكد البائع استلام الدفع" } },
  { id: "release", icon: "₮", label: { en: "USDT Sent", ar: "تم إرسال USDT" } },
  { id: "completed", icon: "⭐", label: { en: "Trade Completed", ar: "اكتملت الصفقة" } },
];

const CASH_TRADE_STEP_ORDER: TradeStep[] = [
  { id: "request", icon: "📝", label: { en: "Request Submitted", ar: "تم إرسال الطلب" } },
  { id: "accepted", icon: "🤝", label: { en: "Seller Accepted", ar: "وافق البائع" } },
  { id: "payment", icon: "💵", label: { en: "Buyer Confirmed Cash", ar: "أكد المشتري تسليم النقد" } },
  { id: "verifying", icon: "✅", label: { en: "Cash Receipt Confirmed", ar: "تم تأكيد استلام النقد" } },
  { id: "release", icon: "₮", label: { en: "USDT Sent", ar: "تم إرسال USDT" } },
  { id: "completed", icon: "⭐", label: { en: "Trade Completed", ar: "اكتملت الصفقة" } },
];

const CARDLESS_ATM_TRADE_STEP_ORDER: TradeStep[] = CASH_TRADE_STEP_ORDER.map((step) => (
  step.id === "payment"
    ? { ...step, label: { en: "Withdrawal details shared", ar: "تمت مشاركة بيانات السحب" } }
    : step
));

function tradeStepLabel(step: TradeStep | undefined, isAr: boolean, isPriceOffer: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (!step) return "";
  if (step.id === "request" && isPriceOffer) return roomText(roomLocale, isAr ? "تم إرسال عرض السعر" : "Price Offer Submitted", "Price Offer Submitted");
  const hebrewSteps: Record<StepId, string> = { request: "הבקשה נשלחה", accepted: "העסקה אושרה", payment: "התשלום דווח", verifying: "נרשם אישור קבלת תשלום", release: "USDT סומן כנשלח", completed: "העסקה הושלמה" };
  return roomLocale === "he" ? hebrewSteps[step.id] : isAr ? step.label.ar : step.label.en;
}

function toNumber(value: string | number | null | undefined) {
  const normalized = String(value ?? "");
  return Number(normalized.replace(/[^\d.]/g, "")) || 0;
}

function formatUsdtAmount(value: string | number | null | undefined) {
  return `${toNumber(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  })} USDT`;
}

function formatDuration(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
}

function readApiErrorFallback(payload: unknown, fallback: string, isAr = false, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (payload && typeof payload === "object") {
    const candidate = payload as { error?: unknown; message?: unknown };
    if (typeof candidate.error === "string" && candidate.error.trim()) {
      return roomLocale === "en" || (roomLocale === "he" ? /[\u0590-\u05ff]/ : /[\u0600-\u06ff]/).test(candidate.error) ? candidate.error : fallback;
    }
    if (typeof candidate.message === "string" && candidate.message.trim()) {
      return roomLocale === "en" || (roomLocale === "he" ? /[\u0590-\u05ff]/ : /[\u0600-\u06ff]/).test(candidate.message) ? candidate.message : fallback;
    }
  }
  return fallback;
}

function localizedCaughtError(error: unknown, fallback: string, isAr: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (!(error instanceof Error) || !error.message.trim()) return fallback;
  if (roomLocale === "en" || (roomLocale === "he" ? /[\u0590-\u05ff]/ : /[\u0600-\u06ff]/).test(error.message)) return error.message;
  return fallback;
}

function createTradeRoomClientMessageId() {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function tradeRoomChatAttemptSignature(
  message: string,
  image: Pick<File, "name" | "size" | "type" | "lastModified"> | null,
) {
  return JSON.stringify([
    message.trim(),
    image ? [image.name, image.size, image.type, image.lastModified] : null,
  ]);
}

export function resolveTradeRoomChatAttempt(
  previous: { signature: string; clientMessageId: string } | null,
  signature: string,
  createId: () => string = createTradeRoomClientMessageId,
) {
  return previous?.signature === signature
    ? previous
    : { signature, clientMessageId: createId() };
}

function readTradeRoomChatError(
  payload: { code?: string; error?: string } | null,
  isAr: boolean,
  roomLocale: TradeRoomLocale = isAr ? "ar" : "en",
) {
  if (payload?.error === TRADE_LOCATION_UNAVAILABLE) {
    if (roomLocale === "he") return "שיתוף מיקום זמין רק לצדדי עסקת מפגש שאושרה וטרם הסתיימה. רעננו את חדר העסקה.";
    return isAr ? "إرسال الموقع متاح لطرفَي صفقة وجهًا لوجه فقط، بعد قبولها وقبل انتهائها. حدّث غرفة الصفقة." : TRADE_LOCATION_UNAVAILABLE;
  }
  if (payload?.error === "Please wait a minute before sharing another meeting location.") {
    if (roomLocale === "he") return "נשלחו כמה מיקומים במהירות. המתינו דקה לפני שליחת מיקום נוסף; הצ׳אט הרגיל עדיין זמין.";
    return isAr ? "أرسلت عدة مواقع بسرعة. انتظر دقيقة قبل إرسال موقع آخر؛ المحادثة العادية ما زالت متاحة." : payload.error;
  }
  if (payload?.code === "DIRECT_CONTACT_BLOCKED") {
    return roomText(roomLocale, isAr
      ? "حافظ على خصوصية بيانات التواصل. استخدم دردشة الصفقة."
      : "Keep contact details private. Chat inside this trade.", "Keep contact details private. Chat inside this trade.");
  }
  return readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر إرسال الرسالة. حاول مرة أخرى." : "Message was not sent. Please try again.", "Message was not sent. Please try again."), isAr, roomLocale);
}

function isRetryableChatResponse(status: number) {
  return status === 408 || status === 425 || status === 502 || status === 503 || status === 504;
}

function paymentMethodDisplayLabel(method: string, isAr: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  const normalized = normalizeMarketplacePaymentMethod(method) ?? method;
  if (roomLocale === "he") {
    if (normalized === "Bank Transfer") return "העברה בנקאית";
    if (normalized === "Face-to-Face (Meet in Person)") return "מפגש פנים אל פנים";
    if (normalized === "Cardless ATM Withdrawal") return "משיכה מכספומט ללא כרטיס";
  }
  if (!isAr) return normalized;
  if (normalized === "Bank Transfer") return "تحويل بنكي";
  if (normalized === "Face-to-Face (Meet in Person)") return "لقاء شخصي";
  if (normalized === "Cardless ATM Withdrawal") return "سحب من الصراف دون بطاقة";
  return normalized;
}

function bankSelectionDisplayLabel(rawValue: string, locale: Locale) {
  const banks = parseIsraeliBankSelection(rawValue);
  if (!banks.length) return getIsraeliBankDisplayName(rawValue, locale);
  return banks.map((bank) => getIsraeliBankDisplayName(bank, locale)).join(locale === "ar" ? "، " : ", ");
}

function tradeStatusLabel(status: PurchaseRequest["status"], isAr: boolean, isOverdue = false, isCashTrade = false, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (isCashTrade) {
    if (status === "accepted") return roomText(roomLocale, isAr ? "بانتظار تأكيد المشتري" : "Waiting for buyer confirmation", "Waiting for buyer confirmation");
    if (status === "payment_sent") return roomText(roomLocale, isAr ? "بانتظار تأكيد استلام النقد" : "Waiting for cash receipt confirmation", "Waiting for cash receipt confirmation");
    if (status === "funds_received" || status === "usdt_release_pending") return roomText(roomLocale, isAr ? "تم فتح المحفظة — بانتظار تأكيد إرسال USDT" : "Wallet revealed — waiting for USDT sent confirmation", "Wallet revealed — waiting for USDT sent confirmation");
    if (status === "usdt_sent") return roomText(roomLocale, isAr ? "تم إرسال USDT — بانتظار إكمال البائع" : "USDT sent — waiting for seller completion", "USDT sent — waiting for seller completion");
  }
  if (status === "pending") return roomText(roomLocale, isAr ? "في انتظار القبول" : "Waiting for acceptance", "Waiting for acceptance");
  if (status === "accepted") return roomText(roomLocale, isAr ? "في انتظار دفع المشتري" : "Waiting for buyer payment", "Waiting for buyer payment");
  if (status === "payment_sent") return roomText(roomLocale, isAr ? "في انتظار تأكيد البائع" : "Waiting for seller confirmation", "Waiting for seller confirmation");
  if (status === "funds_received") return roomText(roomLocale, isAr ? "البائع أكّد استلام الأموال" : "Seller confirmed funds received", "Seller confirmed funds received");
  if (status === "usdt_release_pending" && isOverdue) return roomText(roomLocale, isAr ? "متأخرة — مهلة إصدار USDT انتهت" : "Overdue — USDT release deadline exceeded", "Overdue — USDT release deadline exceeded");
  if (status === "usdt_release_pending") return roomText(roomLocale, isAr ? "جاري إرسال USDT" : "USDT release in progress", "USDT release in progress");
  if (status === "usdt_sent") return roomText(roomLocale, isAr ? "تم إرسال USDT — أكمل الصفقة" : "USDT sent — complete the trade", "USDT sent — complete the trade");
  if (status === "review_open" || status === "completed" || status === "locked") return roomText(roomLocale, isAr ? "الصفقة مكتملة" : "Trade completed", "Trade completed");
  if (status === "declined") return roomText(roomLocale, isAr ? "تم رفض الطلب" : "Request declined", "Request declined");
  if (status === "cancelled") return roomText(roomLocale, isAr ? "تم إلغاء الطلب" : "Request cancelled", "Request cancelled");
  return status;
}

function getStepId(status: PurchaseRequest["status"]): StepId {
  return STEP_ORDER[getTradeProgressIndex(status)].id;
}

export function getTradeProgressIndex(status: PurchaseRequest["status"]) {
  // Progress describes completed milestones, not the action still being requested.
  if (status === "accepted") return 1;
  if (status === "payment_sent") return 2;
  if (status === "funds_received" || status === "usdt_release_pending") return 3;
  if (status === "usdt_sent") return 4;
  if (COMPLETED_TRADE_STATUSES.has(status)) return 5;
  return 0;
}

export function getPrimaryAction(request: PurchaseRequest, actorUserId: string, isAr: boolean, sellerEvidenceRequired: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en"): PrimaryAction | null {
  const isSeller = request.sellerId === actorUserId;
  const isBuyer = request.buyerId === actorUserId;
  const isCashTrade = isCashTradePaymentMethod(request.paymentMethod);
  const isAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
  if (!isSeller && !isBuyer) return null;
  if (request.termsProposal?.status === "pending") return null;

  if (request.status === "pending" && isSeller) {
    return {
      label: request.priceMode === "buyer_offer" ? (roomText(roomLocale, isAr ? "قبول عرض السعر" : "Accept Price Offer", "Accept Price Offer")) : (roomText(roomLocale, isAr ? "قبول الطلب" : "Accept Trade", "Accept Trade")),
      successLabel: request.priceMode === "buyer_offer" ? (roomText(roomLocale, isAr ? "تم قبول عرض السعر" : "Price Offer Accepted", "Price Offer Accepted")) : (roomText(roomLocale, isAr ? "تم قبول الطلب" : "Trade Accepted", "Trade Accepted")),
      mode: "status",
      nextStatus: "accepted",
      confirmationMessage: roomLocale === "he"
        ? `יש לשלוח ${request.usdtAmount} USDT ברשת ${request.network}. ${isAtm ? "לאחר האישור, בדקו את פרטי המשיכה המוגנים. אשרו קבלה רק לאחר משיכת מלוא המזומן." : "לאשר את התנאים האלה?"}`
        : roomText(roomLocale, isAr ? `سترسل ${request.usdtAmount} USDT على شبكة ${request.network}. ${isAtm ? "بعد القبول، راجع بيانات السحب المحمية. لا تؤكد الاستلام إلا بعد سحب المبلغ كاملًا." : "هل توافق؟"}` : `You will send ${request.usdtAmount} USDT on ${request.network}. ${isAtm ? "After accepting, check the protected withdrawal panel. Confirm receipt only after collecting the full cash amount." : "Accept these terms?"}`, "You will send {0} USDT on {1}. {2}", [request.usdtAmount, request.network, isAtm ? "After accepting, check the protected withdrawal panel. Confirm receipt only after collecting the full cash amount." : "Accept these terms?"]),
    };
  }

  if (isCashTrade && isBuyer && (request.status === "accepted" || (!isAtm && request.status === "payment_sent"))) {
    return {
      label: isAtm
        ? (roomText(roomLocale, isAr ? "إرسال بيانات السحب وتأكيدها" : "Send & Confirm Withdrawal Details", "Send & Confirm Withdrawal Details"))
        : (roomText(roomLocale, isAr ? "سلّمت النقد للبائع" : "I Handed Over the Cash", "I Handed Over the Cash")),
      successLabel: isAtm
        ? (roomText(roomLocale, isAr ? "تم إرسال بيانات السحب" : "Withdrawal Details Sent", "Withdrawal Details Sent"))
        : (roomText(roomLocale, isAr ? "تم تأكيد تسليم النقد" : "Cash Handover Confirmed", "Cash Handover Confirmed")),
      mode: "status",
      nextStatus: isAtm ? "payment_sent" : "funds_received",
      confirmationMessage: isAtm
        ? (roomText(roomLocale, isAr
            ? "هل راجعت رمز السحب ورقم الهوية أو تاريخ الميلاد؟ سيتم إرسال البيانات للبائع الآن. بعد الإرسال لا يمكن الإلغاء العادي."
            : "Have you checked the withdrawal code and ID number or date of birth? Both details will be sent to the seller now. Normal cancellation is locked after submission.", "Have you checked the withdrawal code and ID number or date of birth? Both details will be sent to the seller now. Normal cancellation is locked after submission."))
        : (roomText(roomLocale, isAr
            ? "أكد فقط بعد استلام البائع كامل النقد المتفق عليه. ستظهر محفظتك لإرسال USDT. بعد التأكيد يُمنع الإلغاء العادي."
            : "Confirm only after the seller has received the full agreed cash. Your wallet will become visible for USDT delivery. Normal cancellation is locked after confirmation.", "Confirm only after the seller has received the full agreed cash. Your wallet will become visible for USDT delivery. Normal cancellation is locked after confirmation.")),
    };
  }

  if (isCashTrade && isSeller && (request.status === "payment_sent" || (!isAtm && request.status === "accepted"))) {
    return {
      label: isAtm
        ? (roomText(roomLocale, isAr ? "استلمت النقد من الصراف" : "I Collected the ATM Cash", "I Collected the ATM Cash"))
        : (roomText(roomLocale, isAr ? "استلمت النقد" : "I Received the Cash", "I Received the Cash")),
      successLabel: roomText(roomLocale, isAr ? "تم تأكيد استلام النقد" : "Cash Receipt Confirmed", "Cash Receipt Confirmed"),
      mode: "status",
      nextStatus: "funds_received",
      confirmationMessage: isAtm
        ? (roomText(roomLocale, isAr
            ? "أكد فقط بعد سحب النقد فعليًا من الصراف. بعد التأكيد سيظهر عنوان محفظة المشتري لإرسال USDT."
            : "Confirm only after you physically collect the cash from the ATM. The buyer wallet will be revealed after confirmation.", "Confirm only after you physically collect the cash from the ATM. The buyer wallet will be revealed after confirmation."))
        : (roomText(roomLocale, isAr
            ? "أكد فقط بعد استلام النقد فعليًا من المشتري. بعد التأكيد سيظهر عنوان محفظة المشتري لإرسال USDT."
            : "Confirm only after you physically receive the cash from the buyer. The buyer wallet will be revealed after confirmation.", "Confirm only after you physically receive the cash from the buyer. The buyer wallet will be revealed after confirmation.")),
    };
  }

  if (isSeller && isSellerTradeCompletionAvailable(request.paymentMethod, request.status)) {
    return {
      label: roomText(roomLocale, isAr ? "تحديد الصفقة كمكتملة" : "Mark Trade as Completed", "Mark Trade as Completed"),
      successLabel: roomText(roomLocale, isAr ? "تم إكمال الصفقة" : "Trade Completed", "Trade Completed"),
      mode: "status",
      nextStatus: "completed",
      command: "complete_trade",
      confirmationMessage: request.feePolicyVersion === "buyer_seller_1pct_v1"
        ? `${roomText(roomLocale, isAr ? "أؤكد استلام الدفع وإرسال كامل USDT إلى محفظة المشتري الصحيحة. الإكمال نهائي." : "I confirm payment was received and the full USDT amount was sent to the correct buyer wallet. Completion is final.", "I confirm payment was received and the full USDT amount was sent to the correct buyer wallet. Completion is final.")} ${sellerFeeResponsibilityNotice(roomLocale)}`
        : request.status !== "usdt_sent"
        ? (roomText(roomLocale, isAr ? "أؤكد استلام النقد وإرسال كامل USDT للمحفظة والشبكة الصحيحتين. الإكمال يسجّل العمولة ولا يمكن التراجع. إكمال؟" : "Confirm cash received and all USDT sent to the correct wallet and network. Completion records the commission and cannot be undone. Complete?", "Confirm cash received and all USDT sent to the correct wallet and network. Completion records the commission and cannot be undone. Complete?"))
        : roomText(roomLocale, isAr
        ? "إكمال الصفقة وتسجيل عمولتها؟ تم تأكيد إرسال USDT. لا يمكن التراجع."
        : "Complete this trade and record its commission? USDT is marked sent. This cannot be undone.", "Complete this trade and record its commission? USDT is marked sent. This cannot be undone."),
    };
  }

  if (isCashTrade && isSeller && isCashTradeUsdtSentConfirmationAvailable(request.paymentMethod, request.status)) {
    return {
      label: roomText(roomLocale, isAr ? "تأكيد إرسال USDT" : "Confirm USDT Sent", "Confirm USDT Sent"),
      successLabel: roomText(roomLocale, isAr ? "تم تأكيد إرسال USDT" : "USDT Sent Confirmed", "USDT Sent Confirmed"),
      mode: "status",
      nextStatus: "usdt_sent",
      confirmationMessage: roomText(roomLocale, isAr
        ? "راجع المحفظة والشبكة والمبلغ. أكّد بعد إرسال كامل USDT فقط. يُقفل الإلغاء."
        : "Check the wallet, network, and amount. Confirm only after sending all USDT. This locks cancellation.", "Check the wallet, network, and amount. Confirm only after sending all USDT. This locks cancellation."),
    };
  }

  // Cash trades never use evidence uploaders.
  if (isCashTrade) return null;

  if (request.status === "accepted" && isBuyer) {
    if (!request.buyerEvidence) {
      return {
        label: roomText(roomLocale, isAr ? "رفع إيصال الدفع" : "Upload Payment Receipt", "Upload Payment Receipt"),
        successLabel: roomText(roomLocale, isAr ? "تم إرسال الدفع" : "Payment Submitted", "Payment Submitted"),
        mode: "upload",
        uploadSide: "buyer",
      };
    }
    return {
      label: roomText(roomLocale, isAr ? "إرسال الدفع" : "Submit Payment", "Submit Payment"),
      successLabel: roomText(roomLocale, isAr ? "تم إرسال الدفع" : "Payment Submitted", "Payment Submitted"),
      mode: "status",
      nextStatus: "payment_sent",
      requiresEvidenceSide: "buyer",
    };
  }
  if (request.status === "payment_sent" && isSeller) {
    return {
      label: roomText(roomLocale, isAr ? "تأكيد استلام الأموال" : "Confirm Money Received", "Confirm Money Received"),
      successLabel: roomText(roomLocale, isAr ? "تم تأكيد استلام الأموال" : "Money Received", "Money Received"),
      mode: "status",
      nextStatus: "funds_received",
      confirmationMessage: tradePaymentReceiptConfirmation(roomLocale, request.currency, request.fiatAmount, request.feePolicyVersion === "buyer_seller_1pct_v1"),
    };
  }
  if (request.status === "funds_received" && isSeller) {
    return {
      label: roomText(roomLocale, isAr ? "إصدار USDT" : "Release USDT", "Release USDT"),
      successLabel: roomText(roomLocale, isAr ? "بدأ إصدار USDT" : "USDT Release Started", "USDT Release Started"),
      mode: "status",
      nextStatus: "usdt_release_pending",
    };
  }
  if (request.status === "usdt_release_pending" && isSeller) {
    if (sellerEvidenceRequired && !request.sellerEvidence) {
      return {
        label: roomText(roomLocale, isAr ? "إصدار USDT" : "Release USDT", "Release USDT"),
        successLabel: roomText(roomLocale, isAr ? "تم إصدار USDT" : "USDT Released", "USDT Released"),
        mode: "upload",
        uploadSide: "seller",
      };
    }
    return {
      label: roomText(roomLocale, isAr ? "تأكيد إرسال USDT" : "Mark USDT Sent", "Mark USDT Sent"),
      successLabel: roomText(roomLocale, isAr ? "تم إصدار USDT" : "USDT Released", "USDT Released"),
      mode: "status",
      nextStatus: "usdt_sent",
      requiresEvidenceSide: sellerEvidenceRequired ? "seller" : undefined,
      confirmationMessage: roomText(roomLocale, isAr
        ? "أكد فقط بعد إرسال كامل USDT فعليًا إلى المحفظة والشبكة الصحيحتين. يسجل هذا الزر تأكيدك ولا ينفذ تحويلًا."
        : "Confirm only after actually sending all USDT to the correct wallet and network. This button records your confirmation; it does not execute a transfer.",
      "Confirm only after actually sending all USDT to the correct wallet and network. This button records your confirmation; it does not execute a transfer."),
    };
  }
  return null;
}

function getWaitingEstimate(request: PurchaseRequest, isSeller: boolean, isAr: boolean, isOverdue: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (isSeller && isFaceToFacePaymentMethod(request.paymentMethod) && request.status === "accepted") return roomText(roomLocale, isAr ? "استلم إجمالي النقد ثم أكد الاستلام" : "Receive the full cash total, then confirm receipt", "Receive the full cash total, then confirm receipt");
  const isCashTrade = isCashTradePaymentMethod(request.paymentMethod);
  const isAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
  if (isCashTrade && request.status === "accepted") {
    return isSeller
      ? (roomText(roomLocale, isAr ? "حتى يؤكد المشتري تسليم النقد أو الرمز" : "Until the buyer confirms the cash or code", "Until the buyer confirms the cash or code"))
      : isAtm
        ? (roomText(roomLocale, isAr ? "أرسل الرمز ثم أكد فورًا" : "Send the code, then confirm now", "Send the code, then confirm now"))
        : (roomText(roomLocale, isAr ? "سلّم النقد ثم أكد فورًا" : "Hand over cash, then confirm now", "Hand over cash, then confirm now"));
  }
  if (isCashTrade && request.status === "payment_sent") {
    return isSeller
      ? (roomText(roomLocale, isAr ? "تحقق من النقد ثم أكد فورًا" : "Verify the cash, then confirm now", "Verify the cash, then confirm now"))
      : (roomText(roomLocale, isAr ? "حتى يؤكد البائع استلام النقد" : "Until the seller confirms cash receipt", "Until the seller confirms cash receipt"));
  }
  if (isCashTrade && isCashTradeUsdtSentConfirmationAvailable(request.paymentMethod, request.status)) {
    return isSeller
      ? isFaceToFacePaymentMethod(request.paymentMethod)
        ? (roomText(roomLocale, isAr ? "أرسل USDT ثم أكمل الصفقة" : "Send USDT, then complete the trade", "Send USDT, then complete the trade"))
        : (roomText(roomLocale, isAr ? "أرسل USDT ثم أكد الإرسال" : "Send USDT, then confirm it was sent", "Send USDT, then confirm it was sent"))
      : (roomText(roomLocale, isAr ? "حتى يرسل البائع USDT ويؤكد الإرسال" : "Until the seller sends USDT and confirms it", "Until the seller sends USDT and confirms it"));
  }
  if (request.status === "usdt_sent") {
    return isSeller
      ? (roomText(roomLocale, isAr ? "أكمل الصفقة الآن" : "Complete the trade now", "Complete the trade now"))
      : (roomText(roomLocale, isAr ? "حتى يكمل البائع الصفقة" : "Until the seller completes the trade", "Until the seller completes the trade"));
  }
  if (request.status === "pending") return roomText(roomLocale, isAr ? "حتى يراجع البائع الطلب" : "Until the seller reviews the request", "Until the seller reviews the request");
  if (request.status === "accepted") return isSeller
    ? (roomText(roomLocale, isAr ? "حتى يرسل المشتري إثبات الدفع" : "Until the buyer submits payment proof", "Until the buyer submits payment proof"))
    : (roomText(roomLocale, isAr ? "نفّذ الدفع وارفع الإيصال الآن" : "Pay and upload the receipt now", "Pay and upload the receipt now"));
  if (request.status === "payment_sent") return isSeller
    ? (roomText(roomLocale, isAr ? "تحقق من حسابك الآن" : "Verify your account now", "Verify your account now"))
    : (roomText(roomLocale, isAr ? "عادةً بضع دقائق للتحقق" : "Usually a few minutes for verification", "Usually a few minutes for verification"));
  if (request.status === "funds_received") return isSeller
    ? (roomText(roomLocale, isAr ? "ابدأ إصدار USDT الآن" : "Start the USDT release now", "Start the USDT release now"))
    : (roomText(roomLocale, isAr ? "حتى يبدأ البائع الإصدار" : "Until the seller starts the release", "Until the seller starts the release"));
  if (request.status === "usdt_release_pending") {
    if (isOverdue) return roomText(roomLocale, isAr ? "المهلة منتهية — يلزم الإجراء فورًا" : "Deadline exceeded — action is required now", "Deadline exceeded — action is required now");
    return roomText(roomLocale, isAr ? "ضمن مهلة إصدار مدتها 45 دقيقة" : "Within the 45-minute release window", "Within the 45-minute release window");
  }
  return roomText(roomLocale, isAr ? "لا يوجد وقت انتظار" : "No waiting time", "No waiting time");
}

function getDeliveryConfirmation(request: PurchaseRequest, isAr: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (request.status === "pending") {
    return roomText(roomLocale, isAr ? "تم إرسال إشعار للبائع. تتم معالجة البريد الإلكتروني في الخلفية." : "Seller notification sent. Email delivery is processed in the background.", "Seller notification sent. Email delivery is processed in the background.");
  }
  if (request.status === "accepted" || request.status === "declined" || isCardlessAcceptanceRelease(request)) {
    return roomText(roomLocale, isAr ? "تم إرسال إشعار للمشتري. تتم معالجة البريد الإلكتروني في الخلفية." : "Buyer notification sent. Email delivery is processed in the background.", "Buyer notification sent. Email delivery is processed in the background.");
  }
  if (request.status === "payment_sent") {
    return roomText(roomLocale, isAr ? "تم إرسال إشعار للبائع. تتم معالجة البريد الإلكتروني في الخلفية." : "Seller notification sent. Email delivery is processed in the background.", "Seller notification sent. Email delivery is processed in the background.");
  }
  if (request.status === "usdt_sent") {
    return roomText(roomLocale, isAr ? "تم إرسال إشعار للمشتري. تتم معالجة البريد الإلكتروني في الخلفية." : "Buyer notification sent. Email delivery is processed in the background.", "Buyer notification sent. Email delivery is processed in the background.");
  }
  if (request.status === "review_open" || request.status === "completed" || request.status === "locked" || request.status === "cancelled") {
    return roomText(roomLocale, isAr ? "تم إرسال إشعار للطرفين. تتم معالجة البريد الإلكتروني في الخلفية." : "Both parties notified. Email delivery is processed in the background.", "Both parties notified. Email delivery is processed in the background.");
  }
  return roomText(roomLocale, isAr ? "تتم مزامنة التحديثات مباشرة داخل غرفة الصفقة." : "Updates are synchronized live in the Trade Room.", "Updates are synchronized live in the Trade Room.");
}

function getStatusBannerContent(request: PurchaseRequest, isSeller: boolean, isAr: boolean, primaryAction: PrimaryAction | null, isOverdue: boolean, hasPendingTradeTerms: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (hasPendingTradeTerms) return {
    icon: "↔", title: roomText(roomLocale, isAr ? "اقتراح تعديل الصفقة" : "Proposed trade terms", "Proposed trade terms"),
    headline: isSeller ? (roomText(roomLocale, isAr ? "بانتظار رد المشتري" : "Waiting for buyer response", "Waiting for buyer response")) : (roomText(roomLocale, isAr ? "راجع اقتراح البائع" : "Review the seller's proposal", "Review the seller's proposal")),
    detail: roomText(roomLocale, isAr ? "راجع الكمية والسعر والإجمالي أدناه قبل المتابعة." : "Review the exact amount, price and total below before continuing.", "Review the exact amount, price and total below before continuing."),
    yourAction: isSeller ? (roomText(roomLocale, isAr ? "انتظر الرد أو اسحب الاقتراح" : "Wait for a response or withdraw", "Wait for a response or withdraw")) : (roomText(roomLocale, isAr ? "وافق أو ارفض الاقتراح" : "Accept or decline the proposal", "Accept or decline the proposal")),
    counterpartyAction: isSeller ? (roomText(roomLocale, isAr ? "المشتري يراجع الاقتراح" : "Buyer reviews the proposal", "Buyer reviews the proposal")) : (roomText(roomLocale, isAr ? "البائع ينتظر ردك" : "Seller waits for your response", "Seller waits for your response")),
    tradeStatus: roomText(roomLocale, isAr ? "بانتظار الموافقة" : "Awaiting agreement", "Awaiting agreement"),
  };

  const isCashTrade = isCashTradePaymentMethod(request.paymentMethod);
  const isAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
  const currentStatus = tradeStatusLabel(request.status, isAr, isOverdue, isCashTrade, roomLocale);
  if (isSeller && !isAtm && isCashTrade && request.status === "accepted") return {
    icon: "💵", title: roomText(roomLocale, isAr ? "الإجراء المطلوب الآن" : "Action Required Now", "Action Required Now"),
    headline: roomText(roomLocale, isAr ? "استلم النقد ثم أكد" : "Receive the Cash, Then Confirm", "Receive the Cash, Then Confirm"),
    detail: roomText(roomLocale, isAr ? "يمكنك تأكيد استلام كامل النقد دون انتظار زر المشتري. بعد التأكيد تظهر محفظته لإرسال USDT." : "You can confirm full cash receipt without waiting for the buyer's button. Confirmation reveals their wallet for USDT delivery.", "You can confirm full cash receipt without waiting for the buyer's button. Confirmation reveals their wallet for USDT delivery."),
    yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "استلمت النقد" : "I Received the Cash", "I Received the Cash")),
    counterpartyAction: roomText(roomLocale, isAr ? "المشتري يسلّم إجمالي النقد" : "Buyer hands over the full cash total", "Buyer hands over the full cash total"), tradeStatus: currentStatus,
  };
  if (isCashTrade && request.status === "accepted") {
    return isSeller
      ? {
          icon: isAtm ? "🏧" : "💵",
          title: isAtm ? (roomText(roomLocale, isAr ? "صفقة سحب دون بطاقة" : "Cardless ATM Trade", "Cardless ATM Trade")) : (roomText(roomLocale, isAr ? "صفقة لقاء شخصي" : "Face-to-Face Trade", "Face-to-Face Trade")),
          headline: roomText(roomLocale, isAr ? "بانتظار تأكيد المشتري" : "Waiting for Buyer Confirmation", "Waiting for Buyer Confirmation"),
          detail: isAtm
            ? (roomText(roomLocale, isAr ? "على المشتري إرسال رمز السحب ثم الضغط على زر التأكيد. لا يلزم رفع صورة." : "The buyer must send the withdrawal code, then tap confirmation. No photo is required.", "The buyer must send the withdrawal code, then tap confirmation. No photo is required."))
            : (roomText(roomLocale, isAr ? "على المشتري تسليم النقد ثم الضغط على زر التأكيد. لا يلزم رفع صورة." : "The buyer must hand over the cash, then tap confirmation. No photo is required.", "The buyer must hand over the cash, then tap confirmation. No photo is required.")),
          yourAction: roomText(roomLocale, isAr ? "انتظر تأكيد المشتري" : "Wait for buyer confirmation", "Wait for buyer confirmation"),
          counterpartyAction: isAtm ? (roomText(roomLocale, isAr ? "إرسال رمز السحب وتأكيده" : "Send and confirm the withdrawal code", "Send and confirm the withdrawal code")) : (roomText(roomLocale, isAr ? "تسليم النقد وتأكيده" : "Hand over and confirm the cash", "Hand over and confirm the cash")),
          tradeStatus: currentStatus,
        }
      : {
          icon: isAtm ? "🏧" : "💵",
          title: isAtm ? (roomText(roomLocale, isAr ? "صفقة سحب دون بطاقة" : "Cardless ATM Trade", "Cardless ATM Trade")) : (roomText(roomLocale, isAr ? "صفقة لقاء شخصي" : "Face-to-Face Trade", "Face-to-Face Trade")),
          headline: isAtm ? (roomText(roomLocale, isAr ? "أرسل رمز السحب ثم أكد" : "Send the Withdrawal Code, Then Confirm", "Send the Withdrawal Code, Then Confirm")) : (roomText(roomLocale, isAr ? "سلّم النقد ثم أكد" : "Hand Over the Cash, Then Confirm", "Hand Over the Cash, Then Confirm")),
          detail: isAtm
            ? (roomText(roomLocale, isAr ? "بعد إرسال الرمز الصحيح للبائع اضغط الزر أدناه. لا يلزم رفع صورة." : "After sending the correct code to the seller, tap the button below. No photo is required.", "After sending the correct code to the seller, tap the button below. No photo is required."))
            : (roomText(roomLocale, isAr ? "بعد تسليم النقد للبائع وجهًا لوجه اضغط الزر أدناه. لا يلزم رفع صورة." : "After handing the cash to the seller in person, tap the button below. No photo is required.", "After handing the cash to the seller in person, tap the button below. No photo is required.")),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "تأكيد التسليم" : "Confirm handover", "Confirm handover")),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع ينتظر تأكيدك" : "Seller is waiting for your confirmation", "Seller is waiting for your confirmation"),
          tradeStatus: currentStatus,
        };
  }
  if (isCashTrade && request.status === "payment_sent") {
    return isSeller
      ? {
          icon: "✅",
          title: roomText(roomLocale, isAr ? "الإجراء المطلوب الآن" : "Action Required Now", "Action Required Now"),
          headline: isAtm ? (roomText(roomLocale, isAr ? "اسحب النقد ثم أكد الاستلام" : "Collect the ATM Cash, Then Confirm", "Collect the ATM Cash, Then Confirm")) : (roomText(roomLocale, isAr ? "استلم النقد ثم أكد" : "Receive the Cash, Then Confirm", "Receive the Cash, Then Confirm")),
          detail: isAtm
            ? (roomText(roomLocale, isAr ? "لا تؤكد قبل خروج كامل المبلغ من الصراف. بعد التأكيد سيظهر عنوان محفظة المشتري." : "Do not confirm until the full amount is collected from the ATM. The buyer wallet appears after confirmation.", "Do not confirm until the full amount is collected from the ATM. The buyer wallet appears after confirmation."))
            : (roomText(roomLocale, isAr ? "لا تؤكد قبل استلام كامل المبلغ فعليًا. بعد التأكيد سيظهر عنوان محفظة المشتري." : "Do not confirm until you physically receive the full amount. The buyer wallet appears after confirmation.", "Do not confirm until you physically receive the full amount. The buyer wallet appears after confirmation.")),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "تأكيد استلام النقد" : "Confirm cash received", "Confirm cash received")),
          counterpartyAction: isAtm ? roomText(roomLocale, isAr ? "تمت مشاركة بيانات السحب" : "Withdrawal details shared", "Withdrawal details shared")
            : roomText(roomLocale, isAr ? "المشتري أكّد التسليم" : "Buyer confirmed the handover", "Buyer confirmed the handover"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار البائع لتأكيد استلام النقد" : "Waiting for Seller to Confirm the Cash", "Waiting for Seller to Confirm the Cash"),
          detail: isAtm ? roomText(roomLocale, isAr ? "بيانات السحب متاحة للبائع. لا ترسل رمزًا آخر." : "The seller has the withdrawal details. Do not send another code.", "The seller has the withdrawal details. Do not send another code.")
            : roomText(roomLocale, isAr ? "تم حفظ تأكيدك وإبلاغ البائع. لا يلزم رفع أي صورة." : "Your confirmation is saved and the seller was notified. No photo is required.", "Your confirmation is saved and the seller was notified. No photo is required."),
          yourAction: roomText(roomLocale, isAr ? "لا يوجد إجراء الآن" : "No action now", "No action now"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع يتحقق من النقد" : "Seller is verifying the cash", "Seller is verifying the cash"),
          tradeStatus: currentStatus,
        };
  }
  if (isCashTrade && isCashTradeUsdtSentConfirmationAvailable(request.paymentMethod, request.status)) {
    return isSeller
      ? {
          icon: "₮",
          title: roomText(roomLocale, isAr ? "الإجراء المطلوب الآن" : "Action Required Now", "Action Required Now"),
          headline: roomText(roomLocale, isAr ? "المحفظة ظاهرة — أرسل USDT ثم أكد" : "Wallet Revealed — Send USDT, Then Confirm", "Wallet Revealed — Send USDT, Then Confirm"),
          detail: isFaceToFacePaymentMethod(request.paymentMethod)
            ? (roomText(roomLocale, isAr ? "أرسل كامل USDT إلى المحفظة أدناه، ثم أكمل الصفقة. لا يلزم انتظار المشتري أو رفع صورة." : "Send the full USDT amount to the wallet below, then complete the trade. No buyer wait or photo is required.", "Send the full USDT amount to the wallet below, then complete the trade. No buyer wait or photo is required."))
            : (roomText(roomLocale, isAr ? "أرسل كامل USDT إلى المحفظة أدناه، ثم أكد الإرسال." : "Send the full USDT amount to the wallet below, then confirm it was sent.", "Send the full USDT amount to the wallet below, then confirm it was sent.")),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "تأكيد إرسال USDT" : "Confirm USDT Sent", "Confirm USDT Sent")),
          counterpartyAction: roomText(roomLocale, isAr ? "المشتري ينتظر USDT" : "Buyer is waiting for USDT", "Buyer is waiting for USDT"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار البائع لإرسال USDT" : "Waiting for Seller to Send USDT", "Waiting for Seller to Send USDT"),
          detail: roomText(roomLocale, isAr ? "تم تأكيد استلام النقد وظهر عنوان محفظتك للبائع. سيرسل USDT ثم يؤكد الإرسال." : "Cash receipt is confirmed and your wallet is visible to the seller. The seller will send USDT and confirm it was sent.", "Cash receipt is confirmed and your wallet is visible to the seller. The seller will send USDT and confirm it was sent."),
          yourAction: roomText(roomLocale, isAr ? "تحقق من محفظتك" : "Watch your wallet", "Watch your wallet"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع يرسل USDT ثم يؤكد" : "Seller sends USDT, then confirms", "Seller sends USDT, then confirms"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "usdt_sent") {
    return isSeller
      ? {
          icon: "✅",
          title: roomText(roomLocale, isAr ? "الإجراء النهائي" : "Final Seller Action", "Final Seller Action"),
          headline: roomText(roomLocale, isAr ? "تم تأكيد إرسال USDT — أكمل الصفقة" : "USDT Sent Confirmed — Complete the Trade", "USDT Sent Confirmed — Complete the Trade"),
          detail: roomText(roomLocale, isAr ? "تم تأكيد إرسال USDT. أكمل الصفقة للإنهاء." : "USDT is marked sent. Complete the trade to finish.", "USDT is marked sent. Complete the trade to finish."),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "تحديد الصفقة كمكتملة" : "Mark Trade as Completed", "Mark Trade as Completed")),
          counterpartyAction: roomText(roomLocale, isAr ? "لا يلزم تأكيد المشتري" : "No buyer confirmation required", "No buyer confirmation required"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "أكد البائع إرسال USDT" : "Seller Confirmed USDT Sent", "Seller Confirmed USDT Sent"),
          detail: roomText(roomLocale, isAr ? "تحقق من محفظتك. يكمل البائع الصفقة بعد إرسال كامل USDT. تواصل عبر غرفة الصفقة إذا كانت هناك مشكلة." : "Check your wallet. The seller completes the trade after sending the full USDT amount. Use the trade chat if there is a problem.", "Check your wallet. The seller completes the trade after sending the full USDT amount. Use the trade chat if there is a problem."),
          yourAction: roomText(roomLocale, isAr ? "بانتظار إكمال البائع" : "Waiting for seller completion", "Waiting for seller completion"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع يكمل الصفقة" : "Seller completes the trade", "Seller completes the trade"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "pending") {
    return isSeller
      ? {
          icon: "🤝",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار قبولك للطلب" : "Waiting for You to Accept the Trade", "Waiting for You to Accept the Trade"),
          detail: roomText(roomLocale, isAr ? "بمجرد القبول سيُفتح مسار الصفقة للمشتري." : "Once you accept, the buyer can begin the guided trade flow.", "Once you accept, the buyer can begin the guided trade flow."),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "قبول الطلب" : "Accept Trade", "Accept Trade")),
          counterpartyAction: roomText(roomLocale, isAr ? "المشتري بانتظار موافقتك" : "Buyer is waiting for your approval", "Buyer is waiting for your approval"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار البائع لمراجعة الطلب" : "Waiting for Seller to Review the Request", "Waiting for Seller to Review the Request"),
          detail: roomText(roomLocale, isAr ? "سوف تتلقى تحديثًا فور قبول البائع." : "You will be updated as soon as the seller accepts.", "You will be updated as soon as the seller accepts."),
          yourAction: roomText(roomLocale, isAr ? "لا يوجد إجراء الآن" : "No action yet", "No action yet"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع يراجع الطلب" : "Seller is reviewing the request", "Seller is reviewing the request"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "accepted") {
    return isSeller
      ? {
          icon: "💳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار المشتري لرفع الإيصال" : "Waiting for Buyer to Upload Receipt", "Waiting for Buyer to Upload Receipt"),
          detail: roomText(roomLocale, isAr ? "بعد رفع الإيصال سيتم إبلاغك لتأكيد استلام الأموال." : "Once the receipt is uploaded, you’ll be prompted to confirm the money was received.", "Once the receipt is uploaded, you’ll be prompted to confirm the money was received."),
          yourAction: roomText(roomLocale, isAr ? "انتظر تحديث المشتري" : "Wait for buyer update", "Wait for buyer update"),
          counterpartyAction: request.buyerEvidence
            ? (roomText(roomLocale, isAr ? "المشتري أرسل الإيصال" : "Buyer has uploaded the payment receipt", "Buyer has uploaded the payment receipt"))
            : (roomText(roomLocale, isAr ? "المشتري يجب أن يرفع الإيصال" : "Buyer needs to upload the payment receipt", "Buyer needs to upload the payment receipt")),
          tradeStatus: currentStatus,
        }
      : {
          icon: "🧾",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "ارفع إيصال الدفع للمتابعة" : "Upload Your Payment Receipt to Continue", "Upload Your Payment Receipt to Continue"),
          detail: roomText(roomLocale, isAr ? "أرسل الدفع باستخدام تفاصيل دفع البائع، ثم ارفع الإيصال." : "Send payment using the seller's payment details, then upload the receipt.", "Send payment using the seller's payment details, then upload the receipt."),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "رفع إيصال الدفع" : "Upload Payment Receipt", "Upload Payment Receipt")),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع بانتظار إثبات الدفع" : "Seller is waiting for your payment proof", "Seller is waiting for your payment proof"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "payment_sent") {
    return isSeller
      ? {
          icon: "✅",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "أكد استلام الأموال" : "Confirm Money Received", "Confirm Money Received"),
          detail: roomText(roomLocale, isAr ? "تحقق من وصول الدفع إلى حسابك البنكي. لا ترسل USDT قبل التأكد." : "Verify payment has arrived in your bank account. Do not release USDT until it is confirmed.", "Verify payment has arrived in your bank account. Do not release USDT until it is confirmed."),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "تأكيد استلام الأموال" : "Confirm Money Received", "Confirm Money Received")),
          counterpartyAction: roomText(roomLocale, isAr ? "المشتري أرسل الدفع" : "Buyer has already submitted payment", "Buyer has already submitted payment"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار البائع لتأكيد الدفع" : "Waiting for Seller to Confirm Payment", "Waiting for Seller to Confirm Payment"),
          detail: roomText(roomLocale, isAr ? "إثباتك محفوظ وتم إبلاغ البائع." : "Your proof is saved and the seller has been notified.", "Your proof is saved and the seller has been notified."),
          yourAction: roomText(roomLocale, isAr ? "لا يوجد إجراء الآن" : "No action now", "No action now"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع يجب أن يؤكد استلام الأموال" : "Seller needs to confirm the money was received", "Seller needs to confirm the money was received"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "funds_received") {
    return isSeller
      ? {
          icon: "₮",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "إصدار USDT هو الإجراء التالي" : "Release USDT is the Next Step", "Release USDT is the Next Step"),
          detail: roomText(roomLocale, isAr ? "أرسل USDT المشتراة فقط إلى محفظة المشتري المعروضة أدناه." : "Send the purchased USDT ONLY to the buyer wallet shown below.", "Send the purchased USDT ONLY to the buyer wallet shown below."),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "إصدار USDT" : "Release USDT", "Release USDT")),
          counterpartyAction: roomText(roomLocale, isAr ? "المشتري بانتظار تحويل USDT" : "Buyer is waiting for USDT release", "Buyer is waiting for USDT release"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار البائع لإصدار USDT" : "Waiting for Seller to Release USDT", "Waiting for Seller to Release USDT"),
          detail: roomText(roomLocale, isAr ? "تم تأكيد استلام الأموال. سيبدأ عدّاد الإصدار عند تحرك البائع." : "Funds were confirmed. The release timer starts when the seller begins the release step.", "Funds were confirmed. The release timer starts when the seller begins the release step."),
          yourAction: roomText(roomLocale, isAr ? "لا يوجد إجراء الآن" : "No action now", "No action now"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع سيبدأ إصدار USDT" : "Seller will begin USDT release", "Seller will begin USDT release"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "usdt_release_pending") {
    return isSeller
      ? {
          icon: "🚀",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "أكمل إصدار USDT الآن" : "Finish Releasing USDT Now", "Finish Releasing USDT Now"),
          detail: roomText(roomLocale, isAr ? "أرسل USDT فقط إلى المحفظة أدناه، ثم ارفع الإثبات وأكمل المرحلة." : "Send USDT ONLY to the wallet shown below, then upload proof and complete the release.", "Send USDT ONLY to the wallet shown below, then upload proof and complete the release."),
          yourAction: primaryAction?.label ?? (roomText(roomLocale, isAr ? "إصدار USDT" : "Release USDT", "Release USDT")),
          counterpartyAction: roomText(roomLocale, isAr ? "المشتري بانتظار التأكيد النهائي" : "Buyer is waiting for your final confirmation", "Buyer is waiting for your final confirmation"),
          tradeStatus: currentStatus,
        }
      : {
          icon: "⏳",
          title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
          headline: roomText(roomLocale, isAr ? "بانتظار البائع لإنهاء إصدار USDT" : "Waiting for Seller to Finish Releasing USDT", "Waiting for Seller to Finish Releasing USDT"),
          detail: roomText(roomLocale, isAr ? "البائع في مرحلة الإصدار الآن." : "The seller is currently completing the release step.", "The seller is currently completing the release step."),
          yourAction: roomText(roomLocale, isAr ? "لا يوجد إجراء الآن" : "No action now", "No action now"),
          counterpartyAction: roomText(roomLocale, isAr ? "البائع ينهي إصدار USDT" : "Seller is finishing the USDT release", "Seller is finishing the USDT release"),
          tradeStatus: currentStatus,
        };
  }
  if (request.status === "declined") {
    return {
      icon: "✕",
      title: roomText(roomLocale, isAr ? "الحالة النهائية" : "Final Status", "Final Status"),
      headline: currentStatus,
      detail: roomText(roomLocale, isAr ? "تم إغلاق الطلب ولم تعد هناك أي دفعة مطلوبة." : "The request is closed and no payment is required.", "The request is closed and no payment is required."),
      yourAction: roomText(roomLocale, isAr ? "ارجع إلى السوق لاختيار عرض آخر" : "Return to the marketplace to choose another listing", "Return to the marketplace to choose another listing"),
      counterpartyAction: roomText(roomLocale, isAr ? "لا يوجد إجراء مطلوب" : "No further action is required", "No further action is required"),
      tradeStatus: currentStatus,
    };
  }
  if (request.status === "cancelled") {
    return {
      icon: "✕",
      title: roomText(roomLocale, isAr ? "الحالة النهائية" : "Final Status", "Final Status"),
      headline: roomText(roomLocale, isAr ? "تم إلغاء الصفقة" : "Trade Cancelled", "Trade Cancelled"),
      detail: roomText(roomLocale, isAr ? "تم إغلاق الصفقة وإيقاف جميع الخطوات التالية." : "The trade is closed and all remaining steps have stopped.", "The trade is closed and all remaining steps have stopped."),
      yourAction: roomText(roomLocale, isAr ? "ارجع إلى السوق عندما تكون مستعدًا" : "Return to the marketplace when you are ready", "Return to the marketplace when you are ready"),
      counterpartyAction: roomText(roomLocale, isAr ? "لا يوجد إجراء مطلوب" : "No further action is required", "No further action is required"),
      tradeStatus: currentStatus,
    };
  }
  return {
    icon: "⭐",
    title: roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status"),
    headline: roomText(roomLocale, isAr ? "اكتملت الصفقة" : "Trade Completed", "Trade Completed"),
    detail: roomText(roomLocale, isAr ? "يمكنك الآن مراجعة السجل أو تقييم الطرف الآخر." : "You can now review the trade history or leave feedback.", "You can now review the trade history or leave feedback."),
    yourAction: roomText(roomLocale, isAr ? "لا يوجد إجراء الآن" : "No action now", "No action now"),
    counterpartyAction: roomText(roomLocale, isAr ? "تم إكمال جميع الخطوات" : "All steps are complete", "All steps are complete"),
    tradeStatus: currentStatus,
  };
}

function getTurnPanel(request: PurchaseRequest, isSeller: boolean, isAr: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  if (isSeller && isFaceToFacePaymentMethod(request.paymentMethod) && request.status === "accepted") return {
    isYourTurn: true, title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
    detail: roomText(roomLocale, isAr ? "استلم كامل النقد ثم أكد الاستلام. لا يلزم انتظار تأكيد المشتري." : "Receive the full cash total, then confirm receipt. No need to wait for buyer confirmation.", "Receive the full cash total, then confirm receipt. No need to wait for buyer confirmation."),
  };
  if (request.status === "declined" || request.status === "cancelled") {
    return {
      isYourTurn: false,
      title: roomText(roomLocale, isAr ? "تم إغلاق الصفقة" : "TRADE CLOSED", "TRADE CLOSED"),
      detail: roomText(roomLocale, isAr ? "لا يوجد إجراء مطلوب لهذه الصفقة." : "No further action is available for this trade.", "No further action is available for this trade."),
    };
  }
  if (request.status === "review_open" || request.status === "completed" || request.status === "locked") {
    return {
      isYourTurn: false,
      title: roomText(roomLocale, isAr ? "اكتملت الصفقة" : "TRADE COMPLETE", "TRADE COMPLETE"),
      detail: roomText(roomLocale, isAr ? "تمت العملية بنجاح ويمكنك مراجعة السجل." : "The trade finished successfully and is now in history/review state.", "The trade finished successfully and is now in history/review state."),
    };
  }

  const isCashTrade = isCashTradePaymentMethod(request.paymentMethod);
  const isAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
  if (isCashTrade && request.status === "accepted") {
    return isSeller
      ? {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار المشتري" : "WAITING FOR BUYER", "WAITING FOR BUYER"),
          detail: isAtm ? (roomText(roomLocale, isAr ? "المشتري سيرسل رمز السحب ثم يؤكده." : "Buyer will send and confirm the withdrawal code.", "Buyer will send and confirm the withdrawal code.")) : (roomText(roomLocale, isAr ? "المشتري سيسلّم النقد ثم يؤكده." : "Buyer will hand over and confirm the cash.", "Buyer will hand over and confirm the cash.")),
        }
      : {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: isAtm ? (roomText(roomLocale, isAr ? "أرسل رمز السحب ثم أكد بالزر. لا صورة مطلوبة." : "Send the withdrawal code, then confirm with the button. No photo is needed.", "Send the withdrawal code, then confirm with the button. No photo is needed.")) : (roomText(roomLocale, isAr ? "سلّم النقد ثم أكد بالزر. لا صورة مطلوبة." : "Hand over the cash, then confirm with the button. No photo is needed.", "Hand over the cash, then confirm with the button. No photo is needed.")),
        };
  }
  if (isCashTrade && request.status === "payment_sent") {
    return isSeller
      ? {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: isAtm ? (roomText(roomLocale, isAr ? "اسحب النقد من الصراف ثم أكد الاستلام." : "Collect the ATM cash, then confirm receipt.", "Collect the ATM cash, then confirm receipt.")) : (roomText(roomLocale, isAr ? "استلم النقد ثم أكد الاستلام." : "Receive the cash, then confirm receipt.", "Receive the cash, then confirm receipt.")),
        }
      : {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار البائع" : "WAITING FOR SELLER", "WAITING FOR SELLER"),
          detail: roomText(roomLocale, isAr ? "البائع يتحقق من استلام النقد." : "Seller is verifying the cash receipt.", "Seller is verifying the cash receipt."),
        };
  }
  if (isCashTrade && isCashTradeUsdtSentConfirmationAvailable(request.paymentMethod, request.status)) {
    return isSeller
      ? {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: isFaceToFacePaymentMethod(request.paymentMethod)
            ? (roomText(roomLocale, isAr ? "ظهر عنوان المحفظة. أرسل كامل USDT ثم حدّد الصفقة كمكتملة؛ لا صورة مطلوبة." : "The wallet is revealed. Send the full USDT amount, then mark the trade completed; no photo is needed.", "The wallet is revealed. Send the full USDT amount, then mark the trade completed; no photo is needed."))
            : (roomText(roomLocale, isAr ? "ظهر عنوان المحفظة. أرسل USDT ثم أكد الإرسال؛ لا صورة مطلوبة." : "The wallet is revealed. Send USDT, then confirm it was sent; no photo is needed.", "The wallet is revealed. Send USDT, then confirm it was sent; no photo is needed.")),
        }
      : {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار البائع" : "WAITING FOR SELLER", "WAITING FOR SELLER"),
          detail: roomText(roomLocale, isAr ? "البائع يرسل USDT وسيؤكد الإرسال بعد ذلك." : "Seller is sending USDT and will confirm it afterward.", "Seller is sending USDT and will confirm it afterward."),
        };
  }
  if (request.status === "usdt_sent") {
    return isSeller
      ? {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: roomText(roomLocale, isAr ? "تم تأكيد إرسال USDT. أكمل الصفقة الآن؛ لا تنتظر المشتري." : "USDT sent is confirmed. Complete the trade now; do not wait for the buyer.", "USDT sent is confirmed. Complete the trade now; do not wait for the buyer."),
        }
      : {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار البائع" : "WAITING FOR SELLER", "WAITING FOR SELLER"),
          detail: roomText(roomLocale, isAr ? "تحقق من محفظتك. سيُكمل البائع الصفقة؛ تواصل معه في المحادثة إذا ظهرت مشكلة." : "Check your wallet. The seller will complete the trade; use chat if there is a problem.", "Check your wallet. The seller will complete the trade; use chat if there is a problem."),
        };
  }

  if (request.status === "pending") {
    return isSeller
      ? {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: roomText(roomLocale, isAr ? "راجع الطلب ثم اقبله لبدء الصفقة." : "Review the request and accept it to start the trade.", "Review the request and accept it to start the trade."),
        }
      : {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار البائع" : "WAITING FOR SELLER", "WAITING FOR SELLER"),
          detail: roomText(roomLocale, isAr ? "البائع يراجع طلبك الآن." : "Seller is reviewing your request.", "Seller is reviewing your request."),
        };
  }

  if (request.status === "accepted") {
    return isSeller
      ? {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار المشتري" : "WAITING FOR BUYER", "WAITING FOR BUYER"),
          detail: roomLocale === "he" ? "תתקבל התראה לאחר שהקונה יעלה את אסמכתת התשלום." : isAr ? "سيصلك إشعار عندما يرفع المشتري إيصال الدفع." : "You’ll be notified when the buyer uploads the payment receipt.",
        }
      : {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: roomLocale === "he" ? "העלאת אסמכתת ההעברה תעדכן את המוכר שהתשלום נשלח." : isAr ? "ارفع إيصال التحويل لإبلاغ البائع بإرسال الدفعة." : "Upload the transfer receipt to notify the seller that payment was sent.",
        };
  }

  if (request.status === "payment_sent") {
    return isSeller
      ? {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: roomText(roomLocale, isAr ? "تحقق من الدفعة ثم أكد الاستلام." : "Verify payment and confirm funds received.", "Verify payment and confirm funds received."),
        }
      : {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار البائع" : "WAITING FOR SELLER", "WAITING FOR SELLER"),
          detail: roomText(roomLocale, isAr ? "البائع يتحقق من الدفعة الآن." : "Seller is verifying your payment.", "Seller is verifying your payment."),
        };
  }

  if (request.status === "funds_received" || request.status === "usdt_release_pending") {
    return isSeller
      ? {
          isYourTurn: true,
          title: roomText(roomLocale, isAr ? "دورك الآن" : "YOUR TURN", "YOUR TURN"),
          detail: roomText(roomLocale, isAr ? "أكمل إرسال USDT ثم أكد الإرسال." : "Complete USDT release and mark it sent.", "Complete USDT release and mark it sent."),
        }
      : {
          isYourTurn: false,
          title: roomText(roomLocale, isAr ? "بانتظار البائع" : "WAITING FOR SELLER", "WAITING FOR SELLER"),
          detail: roomText(roomLocale, isAr ? "البائع ينفذ إرسال USDT." : "Seller is processing USDT release.", "Seller is processing USDT release."),
        };
  }

  return { isYourTurn: false, title: roomText(roomLocale, isAr ? "حالة الصفقة" : "TRADE STATUS", "TRADE STATUS"),
    detail: roomText(roomLocale, isAr ? "راجع حالة الصفقة الحالية وتواصل عبر المحادثة إذا احتجت للمساعدة." : "Check the current trade status and use chat if you need help.", "Check the current trade status and use chat if you need help.") };

}

function timelineStepForEvent(event: TradeTimelineEntry): StepId {
  if (event.type === "request_submitted" || event.type === "price_offer_submitted") return "request";
  if (event.type === "request_accepted" || event.type === "price_offer_accepted") return "accepted";
  if (event.type === "payment_sent" || event.type === "buyer_evidence_uploaded") return "payment";
  if (event.type === "bank_details_revealed" || event.type === "trade_inactivity_warning_sent") return "payment";
  if (event.type === "seller_confirmed_funds" || event.type === "buyer_confirmed_funds") return "verifying";
  if (event.type === "usdt_release_started" || event.type === "usdt_sent" || event.type === "seller_evidence_uploaded") return "release";
  if (event.type === "trade_closed_manually") return "completed";
  return "completed";
}

function timelineEventLabel(event: TradeTimelineEntry, isAr: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  const counteroffer = buyerCounterofferTimelineLabel(event, roomLocale);
  if (counteroffer) return counteroffer;
  if (roomLocale === "he") return receiptEventLabel(event.type, roomLocale);
  if (isAr) {
    const labels: Record<TradeTimelineEntry["type"], string> = {
      request_submitted: "تم إرسال طلب الشراء",
      price_offer_submitted: "تم إرسال عرض السعر",
      request_accepted: "وافق البائع على الطلب",
      price_offer_accepted: "وافق البائع على عرض السعر",
      payment_sent: "أكد المشتري إرسال الدفعة",
      buyer_confirmed_funds: "أكد المشتري استلام البائع للنقد",
      seller_confirmed_funds: "أكد البائع استلام الدفعة",
      usdt_release_started: "بدأ البائع إرسال USDT",
      usdt_sent: "أكد البائع إرسال USDT",
      trade_completed: "اكتملت الصفقة بنجاح",
      completed_trade_corrected: "صحّح مالك المنصة الصفقة المكتملة",
      trade_timed_out: "انتهت مهلة الصفقة",
      trade_locked: "تم إغلاق الصفقة",
      review_unlocked: "أصبح بإمكانك إضافة تقييم",
      dispute_opened: "تم فتح نزاع لهذه الصفقة",
      dispute_resolved: "تم حل النزاع ويمكن متابعة الصفقة",
      commission_recorded: "تم تسجيل عمولة الصفقة",
      commission_paid: "تم دفع عمولة الصفقة",
      buyer_evidence_uploaded: "رفع المشتري إثبات الدفع",
      seller_evidence_uploaded: "رفع البائع إثبات إرسال USDT",
      request_declined: receiptEventLabel("request_declined", roomLocale),
      price_offer_declined: receiptEventLabel("price_offer_declined", roomLocale),
      request_cancelled: "تم إلغاء الطلب",
      buyer_confirmed_receipt: "أكد المشتري استلام USDT",
      buyer_confirmation_overdue: "تأخر تأكيد المشتري",
      trade_closed_manually: "تم إغلاق الصفقة يدويًا",
      trade_inactivity_warning_sent: "تم إرسال تحذير بسبب عدم النشاط في الصفقة",
      bank_details_revealed: "تم فتح تفاصيل الحساب البنكي داخل غرفة الصفقة",
    };
    return labels[event.type];
  }
  if (event.type === "bank_details_revealed") {
    return "Trade bank details viewed in the trade room";
  }
  if (event.type === "trade_inactivity_warning_sent") {
    return "Inactivity warning was sent for this trade";
  }
  if (event.type === "trade_closed_manually") {
    return "Trade closed manually";
  }
  return event.message;
}

export function groupTradeTimelineEntries(entries: TradeTimelineEntry[], isAr: boolean, roomLocale: TradeRoomLocale = isAr ? "ar" : "en") {
  const groups: Array<{ event: TradeTimelineEntry; count: number }> = [];
  const newestFirst = [...entries].sort(
    (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
  );

  for (const event of newestFirst) {
    const previous = groups.at(-1);
    if (
      previous
      && previous.event.type === event.type
      && timelineEventLabel(previous.event, isAr, roomLocale) === timelineEventLabel(event, isAr, roomLocale)
    ) {
      previous.count += 1;
      continue;
    }
    groups.push({ event, count: 1 });
  }

  return groups;
}

function encodeFileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to read file."));
    };
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

function applyRequestToRoom(room: TradeRoomData, nextRequest: PurchaseRequest): TradeRoomData {
  const deadlineAt = nextRequest.usdtReleaseDeadlineAt ?? null;
  const timeRemainingSeconds = deadlineAt ? Math.max(0, Math.floor((new Date(deadlineAt).getTime() - Date.now()) / 1000)) : null;
  const releaseDeadlineActive = nextRequest.status === "usdt_release_pending";
  const releaseDeadlineOverdue = Boolean(releaseDeadlineActive && timeRemainingSeconds !== null && timeRemainingSeconds <= 0);
  const isOverdue = releaseDeadlineOverdue || nextRequest.timeoutReason === "USDT release SLA expired.";
  return {
    ...room,
    request: nextRequest,
    // Apply the server's participant-specific credential immediately, and
    // remove it on cash collection without waiting for a stream refresh.
    messages: isCardlessAtmPaymentMethod(nextRequest.paymentMethod)
      ? [...room.messages.filter(entry => entry.credentialKind !== "cardless_code"),
        ...(nextRequest.status === "payment_sent"
          ? (nextRequest.messages ?? []).filter(entry => entry.credentialKind === "cardless_code") : [])]
      : room.messages,
    deadlineAt,
    timeRemainingSeconds,
    releaseDeadlineActive,
    releaseDeadlineOverdue,
    isOverdue,
  };
}

export function tradeRoomSellerCapacityIssue(
  request: PurchaseRequest | null,
  sellerActiveTradeCount: number | undefined,
  locale: TradeRoomLocale,
) {
  if (request?.status !== "pending" || sellerActiveTradeCount === undefined) return null;
  // A matched Buy Request already owns a slot, just as it does at server acceptance.
  const otherTrades = sellerActiveTradeCount - (isDemandReservedTrade(request) ? 1 : 0);
  if (otherTrades < MAX_SELLER_ACTIVE_TRADES) return null;
  if (locale === "he") return "המוכר הגיע למספר העסקאות הפעילות המרבי. המתינו לסיום עסקה לפני האישור.";
  if (locale === "ar") return "بلغ البائع الحد الأقصى للصفقات النشطة. انتظر انتهاء إحدى الصفقات قبل القبول.";
  return "The seller has reached the active trade limit. Wait for a trade to finish before accepting.";
}

export function tradeRoomSnapshotSignature(room: TradeRoomData) {
  const messages = room.messages ?? [];
  const messageSignature = messages
    .map((message) => [
      message.id,
      message.createdAt,
      message.sentAt ?? "",
      message.deliveredAt ?? "",
      message.seenAt ?? "",
      message.deletedAt ?? "",
      message.imageUrl ?? "",
      message.readByUserIds.join(","),
    ].join("~"))
    .join("^");
  const timelineSignature = (room.request.timeline ?? [])
    .map((entry) => [entry.id, entry.type, entry.createdAt, entry.message].join("~"))
    .join("^");
  return [
    room.request.id,
    room.request.status,
    room.request.updatedAt,
    room.listing?.minimumTrade ?? "",
    room.listing?.maximumTrade ?? "",
    room.listing?.availableAmount ?? "",
    room.listing?.sellerActiveTradeCount ?? "",
    room.listing?.price ?? "",
    room.request.completedAt ?? "",
    room.request.buyerEvidence?.id ?? "",
    room.request.sellerEvidence?.id ?? "",
    room.counterpart.buyerPublicId ?? "",
    room.counterpart.sellerPublicId ?? "",
    messageSignature,
    timelineSignature,
    room.deadlineAt ?? "",
    room.sellerCommissionDueAmount,
    room.sellerCommissionDueCount,
    room.sellerPayableCommissionId ?? "",
    room.sellerPayableCommissionAmount ?? 0,
    room.hasOpenDispute,
    room.canOpenDispute,
    room.poke?.available ?? false,
    room.poke?.canPoke ?? false,
    room.poke?.cooldownUntil ?? "",
    room.poke?.cooldownRemainingSeconds ?? 0,
    room.poke?.counterpartRole ?? "",
  ].join("|");
}

function applyOptimisticStatusFields(nextRequest: PurchaseRequest, nextStatus: PrimaryStatus, now: Date) {
  const nowIso = now.toISOString();
  const requestStatus = nextStatus === "completed" ? "review_open" : nextStatus;
  nextRequest.status = requestStatus;
  nextRequest.updatedAt = nowIso;
  if (nextStatus === "payment_sent") nextRequest.paymentSentAt = nowIso;
  if (nextStatus === "funds_received") nextRequest.fundsReceivedAt = nowIso;
  if (nextStatus === "usdt_release_pending") {
    nextRequest.usdtReleaseStartedAt = nowIso;
    nextRequest.usdtReleaseDeadlineAt = new Date(now.getTime() + 45 * 60 * 1000).toISOString();
  }
  if (nextStatus === "usdt_sent") nextRequest.usdtSentAt = nowIso;
  if (nextStatus === "completed") {
    nextRequest.completedAt = nowIso;
    nextRequest.lockedAt = nowIso;
    nextRequest.reviewUnlockedAt = nowIso;
  }
}

function buildOptimisticRoom(
  room: TradeRoomData,
  nextStatus: PrimaryStatus,
  actor: ActorSession,
  command?: StatusPrimaryAction["command"],
) {
  const now = new Date();
  const nextRequest: PurchaseRequest = {
    ...room.request,
    timeline: [...(room.request.timeline ?? [])],
  };
  applyOptimisticStatusFields(nextRequest, nextStatus, now);
  const timelineByStatus: Record<PrimaryStatus, Pick<TradeTimelineEntry, "type" | "message">> = {
    accepted: { type: "request_accepted", message: "Seller accepted request" },
    declined: { type: "request_declined", message: "Seller declined request" },
    payment_sent: { type: "payment_sent", message: "Buyer marked payment sent" },
    funds_received: { type: "seller_confirmed_funds", message: "Seller confirmed funds received" },
    usdt_release_pending: { type: "usdt_release_started", message: "Seller started USDT release" },
    usdt_sent: { type: "usdt_sent", message: "Seller marked USDT sent" },
    completed: { type: "trade_completed", message: "Seller confirmed trade completed" },
  };
  const cashTrade = isCashTradePaymentMethod(room.request.paymentMethod);
  const cardlessAtm = isCardlessAtmPaymentMethod(room.request.paymentMethod);
  const timelineEvent = command === "complete_trade"
    ? { type: "trade_completed" as const, message: "Seller confirmed trade completed" }
    : command === "complete_cash_trade"
    ? { type: "trade_completed" as const, message: `Seller marked the ${cardlessAtm ? "Cardless ATM" : "Face-to-Face"} trade complete.` }
    : cashTrade && nextStatus === "payment_sent"
      ? { type: "payment_sent" as const, message: cardlessAtm ? "Buyer confirmed the cardless withdrawal code was sent" : "Buyer confirmed the cash was handed to the seller" }
      : cashTrade && nextStatus === "funds_received"
        ? actor.id === room.request.buyerId
          ? { type: "buyer_confirmed_funds" as const, message: "Buyer confirmed the seller received the cash" }
          : { type: "seller_confirmed_funds" as const, message: cardlessAtm ? "Seller confirmed ATM cash collected" : "Seller confirmed cash received" }
        : timelineByStatus[nextStatus];
  nextRequest.timeline.push({
    id: `optimistic-${nextStatus}-${now.getTime()}`,
    type: timelineEvent.type,
    actorUserId: actor.id,
    actorRole: actor.role,
    message: timelineEvent.message,
    createdAt: now.toISOString(),
  });
  return applyRequestToRoom(room, nextRequest);
}

export function resolveTradeRoomGuidanceTarget(input: {
  priorState: string | null;
  currentState: string;
  status: PurchaseRequest["status"];
  action: string | null;
  hash: string | null;
}): TradeRoomDeepLinkTarget {
  const currentTarget = "action-required";
  // A review notification remains focused on the review when refreshed data
  // advances the same trade between completed states.
  if (input.action === "review-trade" && COMPLETED_TRADE_STATUSES.has(input.status)) {
    return resolveDeepLinkTarget(input.action, input.hash) ?? "status-banner";
  }
  // A live transition supersedes the URL that originally opened the room.
  if (input.priorState && input.priorState !== input.currentState) return currentTarget;
  return resolveDeepLinkTarget(input.action, input.hash) ?? currentTarget;
}

function resolveDeepLinkTarget(actionParam: string | null, hash: string | null): TradeRoomDeepLinkTarget | null {
  // Existing notification URLs may still carry #evidence. Upload controls now
  // belong to the current step, so those action links must land there too.
  if (actionParam === "upload-payment-receipt" || actionParam === "upload-seller-evidence") return "action-required";
  const normalizedHash = hash?.trim().replace(/^#/, "") || "";
  if (normalizedHash === "status-banner" || normalizedHash === "action-required" || normalizedHash === "evidence" || normalizedHash === "chat") {
    return normalizedHash;
  }
  if (!actionParam) return null;
  if (actionParam === "accept-trade"
    || actionParam === "review-proposal"
    || actionParam === "confirm-cash-payment"
    || actionParam === "confirm-money-received"
    || actionParam === "release-usdt"
    || actionParam === "confirm-usdt-sent"
    || actionParam === "complete-cash-trade"
    || actionParam === "send-usdt-complete"
    || actionParam === "confirm-usdt-received") {
    return "action-required";
  }
  return "status-banner";
}

function timestampOrNull(value: string | null | undefined) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
}

function latestTradeRoomActivityAt(room: TradeRoomData) {
  const timestamps = [
    timestampOrNull(room.request.updatedAt),
    timestampOrNull(room.request.completedAt),
    timestampOrNull(room.request.buyerEvidence?.uploadedAt),
    timestampOrNull(room.request.sellerEvidence?.uploadedAt),
    ...room.messages
      .filter((message) => !message.id.startsWith("optimistic-"))
      .map((message) => timestampOrNull(message.createdAt)),
    ...(room.request.timeline ?? [])
      .filter((entry) => !entry.id.startsWith("optimistic-"))
      .map((entry) => timestampOrNull(entry.createdAt)),
  ].filter((timestamp): timestamp is number => timestamp !== null);
  return timestamps.length ? Math.max(...timestamps) : null;
}

export function shouldIgnoreRegressiveSnapshot(currentRoom: TradeRoomData, incomingRoom: TradeRoomData, completionLocked: boolean) {
  const currentStatus = currentRoom.request.status;
  const incomingStatus = incomingRoom.request.status;
  const currentIsCompleted = COMPLETED_TRADE_STATUSES.has(currentStatus);
  const incomingIsCompleted = COMPLETED_TRADE_STATUSES.has(incomingStatus);
  const currentActivityAt = latestTradeRoomActivityAt(currentRoom);
  const incomingActivityAt = latestTradeRoomActivityAt(incomingRoom);

  if (currentActivityAt !== null && incomingActivityAt !== null && incomingActivityAt < currentActivityAt) {
    return true;
  }

  if (completionLocked && currentIsCompleted && !incomingIsCompleted) {
    return true;
  }

  if (currentIsCompleted && !incomingIsCompleted) {
    const currentCompletedAtMs = timestampOrNull(currentRoom.request.completedAt);
    const incomingCompletedAtMs = timestampOrNull(incomingRoom.request.completedAt);
    if (currentCompletedAtMs !== null && (incomingCompletedAtMs === null || incomingCompletedAtMs < currentCompletedAtMs)) {
      return true;
    }
    const currentUpdatedAtMs = timestampOrNull(currentRoom.request.updatedAt);
    const incomingUpdatedAtMs = timestampOrNull(incomingRoom.request.updatedAt);
    if (currentUpdatedAtMs !== null && incomingUpdatedAtMs !== null && incomingUpdatedAtMs < currentUpdatedAtMs) {
      return true;
    }
  }

  return false;
}

export function mergeTradeRoomMessages(
  messages: TradeChatMessage[],
  incomingMessage: TradeChatMessage,
  optimisticMessageId?: string,
) {
  const byId = new Map<string, TradeChatMessage>();
  for (const message of messages) {
    if (message.id !== optimisticMessageId) byId.set(message.id, message);
  }
  byId.set(incomingMessage.id, incomingMessage);
  return [...byId.values()].sort((left, right) => {
    const leftTimestamp = timestampOrNull(left.createdAt) ?? 0;
    const rightTimestamp = timestampOrNull(right.createdAt) ?? 0;
    return leftTimestamp - rightTimestamp || left.id.localeCompare(right.id);
  });
}

/**
 * Server snapshots remain authoritative for trade lifecycle, Poke, and
 * counterparty activity even while the local user has one optimistic chat
 * message awaiting its POST response. Preserve only that temporary bubble;
 * never retain a stale request/timeline/poke snapshot wholesale.
 */
export function mergeTradeRoomSnapshotPreservingOptimisticMessages(
  currentRoom: TradeRoomData,
  incomingRoom: TradeRoomData,
) {
  const optimisticMessages = (currentRoom.messages ?? []).filter((message) => message.id.startsWith("optimistic-"));
  if (!optimisticMessages.length) return incomingRoom;

  let messages = [...(incomingRoom.messages ?? [])];
  for (const optimisticMessage of optimisticMessages) {
    const alreadyConfirmed = messages.some((message) => (
      message.id === optimisticMessage.id
      || (Boolean(optimisticMessage.clientMessageId)
        && message.clientMessageId === optimisticMessage.clientMessageId
        && message.senderUserId === optimisticMessage.senderUserId
        && message.purchaseRequestId === optimisticMessage.purchaseRequestId)
    ));
    if (!alreadyConfirmed) {
      messages = mergeTradeRoomMessages(messages, optimisticMessage);
    }
  }
  return { ...incomingRoom, messages };
}

export function shouldRestartTradeRoomStreamAfterPageShow(event: Pick<PageTransitionEvent, "persisted">) {
  return event.persisted;
}

export function getTradeRoomReconnectDelayMs(attempt: number) {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(
    TRADE_ROOM_RECONNECT_BASE_MS * (2 ** Math.min(safeAttempt - 1, 4)),
    TRADE_ROOM_RECONNECT_MAX_MS,
  );
}

export function revealTradeRoomDeepLinkTarget(target: HTMLElement) {
  for (let parent: HTMLElement | null = target; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  const header = document.querySelector<HTMLElement>("header");
  const headerBottom = Math.max(0, header?.getBoundingClientRect().bottom ?? 0);
  const rect = target.getBoundingClientRect();
  const viewportTop = window.visualViewport?.offsetTop ?? 0;
  const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
  const mobileNavigation = document.querySelector<HTMLElement>('[data-testid="trade-room-mobile-navigation"]')?.getBoundingClientRect();
  const unobstructedBottom = mobileNavigation && mobileNavigation.height > 0
    ? Math.min(viewportBottom, mobileNavigation.top) : viewportBottom;
  const desiredTop = Math.max(headerBottom, viewportTop) + 16;
  const actionCard = target.id === "action-required" ? target
    : target.dataset.testid === "trade-action-feedback" ? target.closest<HTMLElement>("#action-required") : null;
  const primary = actionCard?.querySelector<HTMLElement>('[data-testid="trade-primary-action"]')?.getBoundingClientRect();
  // A chat title can be visible while the input is still behind the mobile footer.
  const composer = target.id === "chat" ? target.querySelector<HTMLElement>('[data-testid="trade-chat-composer"]')?.getBoundingClientRect() : null;
  const tools = composer ? target.querySelector<HTMLElement>('[data-testid="trade-chat-tools"]')?.getBoundingClientRect() : null;
  const chatBottom = Math.max(composer?.bottom ?? 0, tools ? Math.min(tools.bottom, tools.top + 48) : 0);
  const visibleBottom = Math.max(rect.top + Math.min(rect.height, 160), primary?.bottom ?? 0, chatBottom);
  let anchorTop = actionCard?.getBoundingClientRect().top ?? rect.top;
  if (visibleBottom - anchorTop > unobstructedBottom - desiredTop - 24) {
    const context = actionCard?.querySelector<HTMLElement>('[data-testid="trade-current-wallet"], [data-testid="trade-current-withdrawal"], #cardless-withdrawal-details');
    if (context) anchorTop = context.getBoundingClientRect().top;
    if (composer) anchorTop = chatBottom - (unobstructedBottom - desiredTop - 24);
  }
  if (anchorTop < desiredTop || visibleBottom > unobstructedBottom - 24) {
    window.scrollTo({ top: Math.max(0, window.scrollY + anchorTop - desiredTop), behavior: "auto" });
  }
  target.focus({ preventScroll: true });
}

export function isTradeRoomChatNearBottom(scrollHeight: number, scrollTop: number, clientHeight: number) {
  return scrollHeight - scrollTop - clientHeight <= 80;
}

export function shouldAutoScrollTradeRoomChat(wasNearBottom: boolean, forceScroll: boolean) {
  return wasNearBottom || forceScroll;
}

export function shouldShowTradeRoomNewMessageIndicator(input: {
  initialized: boolean;
  wasNearBottom: boolean;
  hasNewCounterpartyMessage: boolean;
}) {
  return input.initialized && !input.wasNearBottom && input.hasNewCounterpartyMessage;
}

export function getTradeRoomSessionKey(actorUserId: string, requestId: string) {
  return `${actorUserId}:${requestId}`;
}

export function canRevealTradeRoomBankDetails(request: PurchaseRequest | null, isSeller: boolean) {
  return Boolean(
    request
    && request.termsProposal?.status !== "pending"
    && (!isSeller || request.bankTransferProvider === "wise")
    && (Boolean(request.sellerBankAccountId) || request.bankTransferProvider === "wise")
    && isBankTransferPaymentMethod(request.paymentMethod)
    && isBankDetailsDisclosureStage(request.status),
  );
}

export function TradeRoomPage(props: TradeRoomPageProps) {
  const searchParams = useSearchParams();
  const requestedLocale = searchParams.get("roomLanguage");
  const [roomLocale, setRoomLocale] = useState<TradeRoomLocale>(
    isTradeRoomLocale(requestedLocale) ? requestedLocale : props.locale,
  );
  useEffect(() => {
    setRoomLocale(isTradeRoomLocale(requestedLocale) ? requestedLocale : props.locale);
  }, [props.locale, requestedLocale]);
  const languageControl = <TradeRoomLanguageSelect onChange={next => {
    setRoomLocale(next);
    const url = new URL(window.location.href);
    url.searchParams.set("roomLanguage", next);
    window.history.replaceState(window.history.state, "", url);
  }} />;
  // The history API resolves owner access from the canonical account. Never
  // fall through to participant hooks when a stale session role opens history.
  return <TradeRoomLocaleProvider locale={roomLocale}>
    <div lang={roomLocale} dir={roomLocale === "en" ? "ltr" : "rtl"}>
      {searchParams.get("view") === "history"
        ? <OwnerTradeHistoryPage key={getTradeRoomSessionKey(props.actor.id, props.requestId)} locale={props.locale} requestId={props.requestId} languageControl={languageControl} />
        : <TradeRoomPageSession key={getTradeRoomSessionKey(props.actor.id, props.requestId)} {...props} languageControl={languageControl} />}
    </div>
  </TradeRoomLocaleProvider>;
}

function TradeRoomPageSession({
  locale,
  requestId,
  actor,
  languageControl,
}: TradeRoomPageProps & { languageControl: ReactNode }) {
  const roomLocale = useTradeRoomLocale(locale);
  const isAr = roomLocale === "ar";
  const dateLocale = roomLocale === "he" ? "he-IL" : isAr ? "ar-IL-u-nu-latn" : "en-IL";
  const recordedTime = (value: string | undefined) => {
    const timestamp = timestampOrNull(value);
    return timestamp === null ? roomText(roomLocale, isAr ? "غير مسجل" : "Not recorded", "Not recorded")
      : new Date(timestamp).toLocaleString(dateLocale);
  };
  const router = useRouter();
  const canonicalSession = useOptionalCanonicalSession();
  const hasCanonicalSession = Boolean(canonicalSession);
  const canonicalSessionResolving = canonicalSession?.isResolving ?? false;
  const canonicalSessionUserId = canonicalSession?.user?.id ?? null;
  const refreshCanonicalSession = canonicalSession?.refresh;
  const canonicalSessionReady = !hasCanonicalSession || (!canonicalSessionResolving && canonicalSessionUserId === actor.id);
  const openCommissionPayNow = useCallback((commissionId?: string) => {
    // Commission payment is intentionally handled by the single canonical
    // marketplace flow, which displays and verifies the selected rail's exact
    // network-specific destination. Do not retain an external generic-wallet
    // fallback here.
    const payableCommissionId = commissionId?.trim();
    if (!payableCommissionId) return;
    router.push(commissionPaymentDestination(payableCommissionId));
  }, [router]);
  const searchParams = useSearchParams();
  const [room, setRoom] = useState<TradeRoomData | null>(null);
  const [termsDraftPreview, setTermsDraftPreview] = useState<TradeTermsDraftPreview | null>(null);
  const isOwnerChat = room?.canViewPrivateIdentity === true;
  const [hasCanonicalRoom, setHasCanonicalRoom] = useState(false);
  const [sectionNavigation, setSectionNavigation] = useState<{ id: TradeRoomDeepLinkTarget; href: string; revision: number } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const { confirmAction, actionDialog } = useActionDialog(isAr, `${actor.id}:${requestId}:${canonicalSessionReady}:${Boolean(room)}:${isLoading}:${roomLocale}`, "exchange");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback, statusMessageFeedbackKey] = useActionFeedbackState<{ message: string; stage: PurchaseRequest["status"] } | null>(null);
  const statusMessage = statusFeedback?.stage === room?.request.status ? statusFeedback?.message ?? null : null;
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError, actionErrorFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [deliveryDraft, setDeliveryDraft] = useState<{ key: string; value: string } | null>(null);
  const deliveryKey = JSON.stringify([actor.id, requestId, room?.request.usdtAmount, room?.request.termsProposal?.id, room?.request.termsProposal?.status]);
  const actualSoldAmount = deliveryDraft?.key === deliveryKey ? deliveryDraft.value : room?.request.usdtAmount ?? "";
  const [cardlessCode, setCardlessCode] = useState("");
  const [cardlessVerificationKind, setCardlessVerificationKind] = useState<CardlessVerificationKind>("id_number");
  const [cardlessVerificationValue, setCardlessVerificationValue] = useState("");
  const [cardlessIlsAmount, setCardlessIlsAmount] = useState("");
  useEffect(() => {
    setCardlessCode("");
    setCardlessVerificationKind("id_number");
    setCardlessVerificationValue("");
    setCardlessIlsAmount("");
  }, [actor.id, requestId, room?.request.fiatAmount]);
  const [stepPulse, setStepPulse] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatErrorMessage, setChatErrorMessage, chatErrorMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [pokeBusy, setPokeBusy] = useState(false);
  const [pokeResult, setPokeResult] = useState<{ message: string; error: boolean } | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);
  const [walletChoice, setWalletChoice] = useState<{ room: string; network: typeof CHAT_WALLET_NETWORKS[number] } | null>(null);
  const [chatDraft, setChatDraft] = useState("");
  const [chatImage, setChatImage] = useState<File | null>(null);
  const [hasUnreadChatMessages, setHasUnreadChatMessages] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  const [showDisputeComposer, setShowDisputeComposer] = useState(false);
  const [disputeBusy, setDisputeBusy] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const [online, setOnline] = useState(true);
  const [streamCycle, setStreamCycle] = useState(0);
  const [selectedStep, setSelectedStep] = useState<StepId>("request");
  const [buyerEvidenceFile, setBuyerEvidenceFile] = useState<File | null>(null);
  const [sellerEvidenceFile, setSellerEvidenceFile] = useState<File | null>(null);
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState<"buyer" | "seller" | null>(null);
  const clockTick = useTradeRoomClock(room?.releaseDeadlineActive ? room.deadlineAt : null, room?.poke?.cooldownUntil);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewCommentError, setReviewCommentError, reviewCommentErrorFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [reviewDeferred, setReviewDeferred] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [buyerCompletionSuccessActive, setBuyerCompletionSuccessActive] = useState(false);
  const [buyerRedirectPending, setBuyerRedirectPending] = useState(false);
  const [buyerSuccessFadingOut, setBuyerSuccessFadingOut] = useState(false);
  const [walletCopied, setWalletCopied] = useState(false);
  const [bankDetails, setBankDetails] = useState<TradeRoomBankDetails | null>(null);
  const [bankDetailsBusy, setBankDetailsBusy] = useState(false);
  const [bankDetailsError, setBankDetailsError, bankDetailsErrorFeedbackKey] = useActionFeedbackState<string | null>(null);
  const [showManualCloseComposer, setShowManualCloseComposer] = useState(false);
  const [manualCloseReason, setManualCloseReason] = useState("");
  const [manualCloseExplanation, setManualCloseExplanation] = useState("");
  const [manualCloseBusy, setManualCloseBusy] = useState(false);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const streamReconnectAttemptsRef = useRef(0);
  const actionNoticeTimeoutRef = useRef<number | null>(null);
  const actionInFlightRef = useRef<string | null>(null);
  const pokeInFlightRef = useRef<string | null>(null);
  const chatMessageInFlightRef = useRef(false);
  const pendingChatAttemptRef = useRef<{ signature: string; clientMessageId: string } | null>(null);
  const pendingLocationAttemptRef = useRef<{ signature: string; clientMessageId: string } | null>(null);
  const buyerRedirectTimeoutRef = useRef<number | null>(null);
  const buyerRedirectFadeTimeoutRef = useRef<number | null>(null);
  const buyerEvidenceInputRef = useRef<HTMLInputElement | null>(null);
  const sellerEvidenceInputRef = useRef<HTMLInputElement | null>(null);
  const chatImageInputRef = useRef<HTMLInputElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const reviewCommentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatScrollExtentRef = useRef<number | null>(null);
  const forceChatScrollRef = useRef(false);
  const knownChatMessageIdsRef = useRef<Set<string>>(new Set());
  const chatMessagesInitializedRef = useRef(false);
  const statusBannerRef = useRef<HTMLDivElement | null>(null);
  const actionRequiredRef = useRef<HTMLDivElement | null>(null);
  const actionFeedbackRef = useRef<HTMLDivElement | null>(null);
  const evidenceSectionRef = useRef<HTMLDivElement | null>(null);
  const chatSectionRef = useRef<HTMLDivElement | null>(null);
  const previousStatusRef = useRef<PurchaseRequest["status"] | null>(null);
  // Performance timing refs — record timestamps so useLayoutEffect can log render latency.
  const perfClickTsRef = useRef<number | null>(null);
  const perfFetchStartTsRef = useRef<number | null>(null);
  const perfSseReceivedTsRef = useRef<number | null>(null);
  const perfSsePublishedAtRef = useRef<number | null>(null);
  const roomRef = useRef<TradeRoomData | null>(null);
  const canonicalRoomConfirmedRef = useRef(false);
  const canonicalRoomGenerationRef = useRef(0);
  const invalidateCanonicalRoom = useCallback(() => {
    canonicalRoomGenerationRef.current += 1;
    canonicalRoomConfirmedRef.current = false;
    setHasCanonicalRoom(false);
  }, []);
  const isConfirmedTradeCurrent = useCallback((confirmedRequest: PurchaseRequest, allowOpenDispute = false) => {
    if (!canonicalRoomConfirmedRef.current || navigator.onLine === false || document.visibilityState === "hidden") {
      setActionError(tradeGuideBlockMessage(navigator.onLine === false ? "offline" : "checking", roomLocale));
      return false;
    }
    const currentRoom = roomRef.current;
    if (currentRoom && (allowOpenDispute || !currentRoom.hasOpenDispute)
      && tradeActionConfirmationKey(currentRoom.request) === tradeActionConfirmationKey(confirmedRequest)) return true;
    setActionError(roomText(roomLocale, isAr
      ? "تغيّرت الصفقة أثناء التأكيد. راجع تفاصيلها الحالية وحاول مجددًا."
      : "The trade changed while you were confirming. Review its current details and try again.", "The trade changed while you were confirming. Review its current details and try again."));
    return false;
  }, [isAr, setActionError, roomLocale]);
  const lastRoomSyncAtRef = useRef(0);
  const lastResumeAtRef = useRef(0);
  const backgroundRefreshInFlightRef = useRef<number | null>(null);
  const applyChatReceipts = useCallback((receipts: TradeChatReceipt[]) => {
    const current = roomRef.current;
    if (!current || !matchesTradeRoomRoute(current.request, requestId) || !receipts.length) return;
    const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
    const next = { ...current, messages: current.messages.map(message => {
      const receipt = byId.get(message.id);
      return receipt ? { ...message, ...receipt, readByUserIds: [...new Set([...message.readByUserIds, ...receipt.readByUserIds])] } : message;
    }) };
    roomRef.current = next;
    setRoom(next);
    writeTradeRoomCache(requestId, actor.id, next);
  }, [actor.id, requestId]);
  useTradeChatReadReceipts({
    container: chatScrollRef, requestId, actorId: actor.id, messages: room?.messages ?? [], onReceipts: applyChatReceipts,
    enabled: canonicalSessionReady && Boolean(room && (room.request.buyerId === actor.id || room.request.sellerId === actor.id)),
  });
  const setStatusMessage = useCallback((message: string | null) => {
    const stage = roomRef.current?.request.status;
    setStatusFeedback(message && stage ? { message, stage } : null);
  }, [setStatusFeedback]);
  const deferredSseRoomRef = useRef<TradeRoomData | null>(null);
  const lastDeepLinkHandledRef = useRef<string | null>(null);
  const lastGuidedTradeStateRef = useRef<string | null>(null);
  const lastGuidedFeedbackRef = useRef("");
  const buyerCompletionLockRef = useRef(false);
  const reviewSubmitInFlightRef = useRef(false);
  const reviewFormVisibleRef = useRef(false);

  const logReviewDiagnostic = useCallback((stage: string, detail?: Record<string, unknown>) => {
    const payload = {
      stage,
      requestId,
      ts: new Date().toISOString(),
      ...(detail ?? {}),
    };
    if (typeof window !== "undefined") {
      type WindowWithReviewDiag = Window & { __reviewSubmitDiag?: unknown[] };
      const diagWindow = window as WindowWithReviewDiag;
      const existing = Array.isArray(diagWindow.__reviewSubmitDiag) ? diagWindow.__reviewSubmitDiag : [];
      diagWindow.__reviewSubmitDiag = [...existing.slice(-199), payload];
    }
  }, [requestId]);

  const fetchRoom = useCallback(async (silent = false) => {
    if (!canonicalSessionReady) return null;
    const readGeneration = canonicalRoomGenerationRef.current;
    if (!silent) {
      setIsLoading(true);
      setErrorMessage(null);
    }
    try {
      const startedAt = performance.now();
      const { response, payload } = await runClientRequest(new AbortController(), 15_000, async (signal) => {
        const response = await fetch(`/api/alpha-exchange/trade-room/${requestId}`, { cache: "no-store", signal });
        // Revoked access must clear cached private content even when its error body stalls.
        const payload = [401, 403, 404].includes(response.status) ? {}
          : await response.json();
        return { response, payload: payload as TradeRoomData & { error?: string; message?: string } };
      });
      // A read begun before suspension cannot restore permission to act after
      // returning. Only the new visit generation may confirm current state.
      if (readGeneration !== canonicalRoomGenerationRef.current || document.visibilityState === "hidden") return null;
      if (!response.ok) {
        if (response.status === 401) void refreshCanonicalSession?.({ force: true });
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          roomRef.current = null;
          setRoom(null);
          setHasCanonicalRoom(false);
          clearTradeRoomCache(requestId, actor.id);
        }
        throw new Error(readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر تحميل غرفة الصفقة." : "Failed to load trade room.", "Failed to load trade room."), isAr, roomLocale));
      }
      if (!payload.request || !matchesTradeRoomRoute(payload.request, requestId)
        || !isKnownTradeRoomStatus(payload.request.status) || !Array.isArray(payload.messages)) {
        throw new Error(roomText(roomLocale, isAr
          ? "تعذر التحقق من استجابة غرفة الصفقة. حدّث الغرفة قبل تنفيذ أي إجراء."
          : "The Trade Room response could not be verified. Refresh the room before acting.",
        "The Trade Room response could not be verified. Refresh the room before acting."));
      }
      setErrorMessage(null);
      lastRoomSyncAtRef.current = Date.now();
      const apiLatencyMs = Math.round(performance.now() - startedAt);
      const routeMs = Number(response.headers.get("X-Trade-Route-Ms") ?? "0");
      const dbMs = Number(response.headers.get("X-Trade-Db-Ms") ?? routeMs);
      if (TRADE_ROOM_DEBUG) {
        console.log("[trade-room-load] fetch", { requestId, apiLatencyMs, routeMs, dbMs, stateAfter: payload.request.status });
      }
      const currentRoom = roomRef.current;
      const reconciledPayload = chatMessageInFlightRef.current && currentRoom
        ? mergeTradeRoomSnapshotPreservingOptimisticMessages(currentRoom, payload)
        : payload;
      const shouldIgnore = currentRoom
        ? shouldIgnoreRegressiveSnapshot(currentRoom, reconciledPayload, buyerCompletionLockRef.current)
        : false;
      const nextRoom = shouldIgnore ? currentRoom : reconciledPayload;
      if (!nextRoom) {
        return null;
      }
      setHasCanonicalRoom(true);
      canonicalRoomConfirmedRef.current = true;
      if (currentRoom && tradeRoomSnapshotSignature(currentRoom) === tradeRoomSnapshotSignature(nextRoom)) {
        return currentRoom;
      }
      roomRef.current = nextRoom;
      writeTradeRoomCache(requestId, actor.id, nextRoom);
      setRoom(nextRoom);
      return nextRoom;
    } catch (error) {
      if (readGeneration !== canonicalRoomGenerationRef.current) return null;
      canonicalRoomConfirmedRef.current = false;
      setHasCanonicalRoom(false);
      const message = localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر تحميل غرفة الصفقة." : "Failed to load trade room.", "Failed to load trade room."), isAr, roomLocale);
      setErrorMessage(message);
      return null;
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [actor.id, canonicalSessionReady, isAr, refreshCanonicalSession, requestId, roomLocale]);

  const refreshVisibleRoom = useCallback(async () => {
    if (navigator.onLine === false || document.visibilityState !== "visible" || backgroundRefreshInFlightRef.current === canonicalRoomGenerationRef.current || actionInFlightRef.current) return;
    const readGeneration = canonicalRoomGenerationRef.current;
    backgroundRefreshInFlightRef.current = readGeneration;
    try {
      const refreshed = await fetchRoom(true);
      if (!refreshed && readGeneration === canonicalRoomGenerationRef.current) setStreamConnected(false);
    } finally {
      if (backgroundRefreshInFlightRef.current === readGeneration) backgroundRefreshInFlightRef.current = null;
    }
  }, [fetchRoom]);

  useEffect(() => {
    if (!canonicalSessionReady) {
      canonicalRoomConfirmedRef.current = false;
      roomRef.current = null;
      setRoom(null);
      setHasCanonicalRoom(false);
      setStreamConnected(false);
      setIsLoading(canonicalSessionResolving);
      return;
    }
    const cachedCandidate = readTradeRoomCache<TradeRoomData>(requestId, actor.id);
    const cached = cachedCandidate?.request && matchesTradeRoomRoute(cachedCandidate.request, requestId) ? cachedCandidate : null;
    if (cachedCandidate && !cached) clearTradeRoomCache(requestId, actor.id);
    if (cached) {
      roomRef.current = cached;
      setRoom(cached);
      setIsLoading(false);
    }
    // Cached data is only a fast first paint; the canonical server snapshot
    // must win after a refresh, second tab update, or return to the room.
    void fetchRoom(Boolean(cached));
  }, [actor.id, canonicalSessionReady, canonicalSessionResolving, fetchRoom, requestId]);

  useEffect(() => {
    const updateConnection = () => {
      const connected = navigator.onLine !== false;
      setOnline(connected);
      if (!connected) invalidateCanonicalRoom();
    };
    updateConnection();
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, [invalidateCanonicalRoom]);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  useEffect(() => {
    const currentRequest = room?.request;
    if (!currentRequest) {
      reviewFormVisibleRef.current = false;
      return;
    }
    const reviewFormVisible = actor.role === "buyer" && !currentRequest.buyerReview && COMPLETED_TRADE_STATUSES.has(currentRequest.status);
    if (reviewFormVisible && !reviewFormVisibleRef.current) {
      logReviewDiagnostic("review-form-rendered", { status: currentRequest.status });
      reviewFormVisibleRef.current = true;
      return;
    }
    if (!reviewFormVisible) {
      reviewFormVisibleRef.current = false;
    }
  }, [actor.role, logReviewDiagnostic, reviewDeferred, room?.request]);

  useEffect(() => {
    const currentRequest = room?.request;
    if (!currentRequest) return;
    const nextStep = getStepId(currentRequest.status);
    const previousStatus = previousStatusRef.current;
    setSelectedStep(nextStep);
    if (previousStatus && previousStatus !== currentRequest.status) {
      setStepPulse(true);
      const timeoutId = window.setTimeout(() => setStepPulse(false), 1800);
      previousStatusRef.current = currentRequest.status;
      return () => window.clearTimeout(timeoutId);
    }
    previousStatusRef.current = currentRequest.status;
    setStepPulse(false);
  }, [room?.request]);

  const deepLinkRequestId = room?.request.id ?? null;
  const deepLinkRequestStatus = room?.request.status ?? null;

  useLayoutEffect(() => {
    const navigate = (event: Event) => {
      if (!(event instanceof CustomEvent) || !["action-required", "status-banner", "evidence", "chat"].includes(event.detail)) return;
      // The room resolves legacy action links against its canonical stage.
      // Shared hash restoration must not compete with that focus decision.
      event.preventDefault();
      setSectionNavigation(previous => ({ id: event.detail as TradeRoomDeepLinkTarget, href: window.location.href, revision: (previous?.revision ?? 0) + 1 }));
    };
    window.addEventListener(PAGE_SECTION_NAVIGATION_EVENT, navigate);
    return () => window.removeEventListener(PAGE_SECTION_NAVIGATION_EVENT, navigate);
  }, []);

  useLayoutEffect(() => {
    // Keep the current control stable while its request is pending. On commit,
    // reveal either the result beside the next action or the new server stage.
    // A cached stage is a first paint, not a live transition. Honor the entry
    // link against the canonical snapshot before recording guided state.
    if (!hasCanonicalRoom || isLoading || actionBusy || reviewBusy || evidenceBusy || !deepLinkRequestId || !deepLinkRequestStatus) return;
    const action = searchParams.get("action")?.trim() || null;
    const requestedSection = sectionNavigation?.href === window.location.href ? sectionNavigation : null;
    const hash = requestedSection ? `#${requestedSection.id}` : window.location.hash;
    const currentState = `${deepLinkRequestId}:${deepLinkRequestStatus}`;
    const feedbackKey = `${statusMessageFeedbackKey}:${actionErrorFeedbackKey}`;
    const hasNewFeedback = Boolean(actionError || (statusMessage && !reviewCommentError))
      && lastGuidedFeedbackRef.current !== feedbackKey;
    const target = resolveTradeRoomGuidanceTarget({ priorState: lastGuidedTradeStateRef.current, currentState, status: deepLinkRequestStatus, action, hash });
    const marker = `${currentState}:${action ?? ""}:${hash ?? ""}:${requestedSection?.revision ?? 0}`;
    if (!hasNewFeedback && lastDeepLinkHandledRef.current === marker) return;
    const targetRef = hasNewFeedback ? actionFeedbackRef
      : target === "status-banner" ? statusBannerRef
        : target === "action-required" ? actionRequiredRef
          : target === "evidence" ? evidenceSectionRef : chatSectionRef;
    const markHandled = () => {
      lastDeepLinkHandledRef.current = marker;
      lastGuidedTradeStateRef.current = currentState;
      if (hasNewFeedback) lastGuidedFeedbackRef.current = feedbackKey;
    };
    // Inline validation owns its own focus, including keeping the keyboard at
    // the review field. Background changes must not interrupt someone typing.
    const isEditing = () => document.activeElement instanceof HTMLInputElement
      || document.activeElement instanceof HTMLTextAreaElement
      || document.activeElement instanceof HTMLSelectElement
      || (document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable);
    if (reviewCommentError || (!hasNewFeedback && isEditing())) { markHandled(); return; }
    const userInteractionEvents = ["pointerdown", "keydown", "focusin", "wheel", "touchstart", ACTION_FEEDBACK_REVEALED];
    let frame = 0;
    let stopped = false;
    let retriedFocus = false;
    let observer: MutationObserver | undefined;
    const stop = () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("focus", reveal);
      for (const event of userInteractionEvents) window.removeEventListener(event, yieldToUser, true);
      document.removeEventListener("visibilitychange", reveal);
    };
    const yieldToUser = (event?: Event) => {
      if (stopped) return;
      // A root focus restoration or our own focus() does not select a different control.
      if (event?.type === "focusin" && (!(event.target instanceof Element) || event.target === document.documentElement
        || event.target === document.body || event.target === targetRef.current)) return;
      markHandled();
      stop();
    };
    const reveal = () => {
      if (stopped || document.visibilityState !== "visible") return;
      const element = targetRef.current;
      // Focus may have changed since this frame was queued, including through
      // keyboard or assistive input without a pointer event. Keep that editor.
      if (isEditing()) { yieldToUser(); return; }
      if (element?.isConnected) {
        revealTradeRoomDeepLinkTarget(element);
        // focus() can synchronously hand control to another element and call stop().
        if (stopped) return;
        if (document.activeElement === element && document.hasFocus()) {
          markHandled();
          stop();
          return;
        }
        // An active document can briefly refuse focus while restoring its fragment.
        if (!retriedFocus && element === targetRef.current && element.isConnected
          && document.visibilityState === "visible" && document.hasFocus()) {
          retriedFocus = true;
          window.cancelAnimationFrame(frame);
          frame = window.requestAnimationFrame(reveal);
          return;
        }
      }
      // Retry a deferred or replaced section when React attaches its current node.
      if (!observer) {
        observer = new MutationObserver(changes => {
          if (stopped) return;
          const current = targetRef.current;
          if (current?.isConnected && changes.some(change => Array.from(change.addedNodes).some(node => node.contains(current)))) reveal();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }
    };
    frame = window.requestAnimationFrame(reveal);
    window.addEventListener("focus", reveal);
    document.addEventListener("visibilitychange", reveal);
    for (const event of userInteractionEvents) window.addEventListener(event, yieldToUser, true);
    return stop;
  }, [actionBusy, actionError, actionErrorFeedbackKey, deepLinkRequestId, deepLinkRequestStatus, evidenceBusy, hasCanonicalRoom, isLoading, reviewBusy, reviewCommentError, searchParams, sectionNavigation, statusMessage, statusMessageFeedbackKey]);

  useEffect(() => {
    if (!room?.request || actionBusy || evidenceBusy) return;
    publishTradeHeaderActivity(actor.id, toTradeHeaderActivity(room.request));
  }, [actor.id, actionBusy, evidenceBusy, room?.request]);

  // Measure T4→T5: SSE received → UI rendered (useLayoutEffect fires synchronously after DOM paint).
  useLayoutEffect(() => {
    if (!PERF_LOG) return;
    const sseTs = perfSseReceivedTsRef.current;
    const publishedAt = perfSsePublishedAtRef.current;
    if (!sseTs) return;
    const renderTs = performance.now();
    const sseToRenderMs = Math.round(renderTs - sseTs);
    perfSseReceivedTsRef.current = null;
    console.log("[trade-room-perf] sse→render", {
      requestId,
      publishedAtEpochMs: publishedAt,
      sseReceivedTs: sseTs,
      renderTs: Math.round(renderTs),
      sseToRenderMs,
      publishToRenderMs: publishedAt ? Math.round(Date.now() - publishedAt) : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  useEffect(() => () => {
    if (actionNoticeTimeoutRef.current) {
      window.clearTimeout(actionNoticeTimeoutRef.current);
    }
    if (buyerRedirectTimeoutRef.current) {
      window.clearTimeout(buyerRedirectTimeoutRef.current);
    }
    if (buyerRedirectFadeTimeoutRef.current) {
      window.clearTimeout(buyerRedirectFadeTimeoutRef.current);
    }
  }, []);

  const startBuyerCompletionSuccessFlow = useCallback(() => {
    buyerCompletionLockRef.current = true;
    setBuyerCompletionSuccessActive(true);
    setBuyerRedirectPending(true);
    setBuyerSuccessFadingOut(false);
    if (buyerRedirectTimeoutRef.current) {
      window.clearTimeout(buyerRedirectTimeoutRef.current);
    }
    if (buyerRedirectFadeTimeoutRef.current) {
      window.clearTimeout(buyerRedirectFadeTimeoutRef.current);
    }
    buyerRedirectTimeoutRef.current = window.setTimeout(() => {
      setBuyerSuccessFadingOut(true);
      buyerRedirectFadeTimeoutRef.current = window.setTimeout(() => {
        router.push("/usdt-exchange");
        buyerRedirectFadeTimeoutRef.current = null;
      }, 250);
      buyerRedirectTimeoutRef.current = null;
    }, 2000);
  }, [router]);


  useEffect(() => {
    if (!canonicalSessionReady || navigator.onLine === false || document.visibilityState === "hidden") return;
    const streamGeneration = canonicalRoomGenerationRef.current;
    const stream = new EventSource(`/api/alpha-exchange/trade-room/${requestId}/stream`);
    let closed = false;
    let reconnecting = false;
    setStreamConnected(false);

    const scheduleReconnect = () => {
      if (closed || navigator.onLine === false || document.visibilityState === "hidden" || reconnectTimeoutRef.current !== null) return;
      const delayMs = getTradeRoomReconnectDelayMs(streamReconnectAttemptsRef.current);
      reconnectTimeoutRef.current = window.setTimeout(() => {
        reconnectTimeoutRef.current = null;
        if (!closed) setStreamCycle((value) => value + 1);
      }, delayMs);
    };

    const onTradeRoom = (event: Event) => {
      if (closed || reconnecting || streamGeneration !== canonicalRoomGenerationRef.current || document.visibilityState === "hidden") return;
      const messageEvent = event as MessageEvent<string>;
      try {
        const payload = JSON.parse(messageEvent.data) as TradeRoomData;
        if (!payload.request || !matchesTradeRoomRoute(payload.request, requestId) || !isKnownTradeRoomStatus(payload.request.status) || !Array.isArray(payload.messages)) {
          setStreamConnected(false);
          canonicalRoomConfirmedRef.current = false;
          setErrorMessage(tradeGuideBlockMessage("unknown", roomLocale));
          return;
        }
        lastRoomSyncAtRef.current = Date.now();
        // Lifecycle mutations wait for their HTTP confirmation because their
        // SSE snapshot can be stale. A chat POST is different: retain only its
        // temporary message while still applying authoritative counterparty
        // status/Poke/timeline updates below.
        if (actionInFlightRef.current) {
          const queued = deferredSseRoomRef.current;
          if (!queued || !shouldIgnoreRegressiveSnapshot(queued, payload, buyerCompletionLockRef.current)) {
            deferredSseRoomRef.current = payload;
          }
          return;
        }
        if (PERF_LOG) {
          const sseReceivedTs = performance.now();
          perfSseReceivedTsRef.current = sseReceivedTs;
          perfSsePublishedAtRef.current = payload._timing?.publishedAtEpochMs ?? null;
          console.log("[trade-room-perf] sse-received", {
            requestId,
            trigger: payload._timing?.trigger ?? "unknown",
            publishedAtEpochMs: payload._timing?.publishedAtEpochMs ?? null,
            snapshotMs: payload._timing?.snapshotMs ?? null,
            publishToSentMs: payload._timing?.publishToSentMs ?? null,
            clientReceivedTs: Math.round(sseReceivedTs),
            // T4 = publishedAtEpochMs (server epoch), T4→received = can't compare directly
            // (server epoch vs. client performance.now()); use sentAtEpochMs instead:
            sentAtEpochMs: payload._timing?.sentAtEpochMs ?? null,
            sentToReceivedMs: payload._timing?.sentAtEpochMs ? Date.now() - payload._timing.sentAtEpochMs : null,
          });
        }
        const currentRoom = roomRef.current;
        const reconciledPayload = chatMessageInFlightRef.current && currentRoom
          ? mergeTradeRoomSnapshotPreservingOptimisticMessages(currentRoom, payload)
          : payload;
        const shouldIgnore = currentRoom
          ? shouldIgnoreRegressiveSnapshot(currentRoom, reconciledPayload, buyerCompletionLockRef.current)
          : false;
        if (!shouldIgnore && (!currentRoom || tradeRoomSnapshotSignature(currentRoom) !== tradeRoomSnapshotSignature(reconciledPayload))) {
          roomRef.current = reconciledPayload;
          writeTradeRoomCache(requestId, actor.id, reconciledPayload);
          setRoom(reconciledPayload);
          setIsLoading(false);
        }
        setStreamConnected(true);
        setHasCanonicalRoom(true);
        canonicalRoomConfirmedRef.current = true;
        setErrorMessage(null);
      } catch {
        setStreamConnected(false);
        canonicalRoomConfirmedRef.current = false;
        setErrorMessage(tradeGuideBlockMessage("checking", roomLocale));
      }
    };

    const onOpen = () => {
      streamReconnectAttemptsRef.current = 0;
      // An open socket alone does not establish that the room is current.
      // The first authoritative snapshot marks the connection as ready.
    };
    const onError = (event: Event) => {
      if (closed || reconnecting || document.visibilityState === "hidden") return;
      reconnecting = true;
      invalidateCanonicalRoom();
      setStreamConnected(false);
      stream.close();
      streamReconnectAttemptsRef.current += 1;
      if (!(event instanceof MessageEvent) && refreshCanonicalSession) {
        void refreshCanonicalSession({ background: true });
      }
      // Keep retrying with a bounded backoff. A phone can move between Wi-Fi
      // and mobile data more than three times during a long trade, so a fixed
      // retry cap can silently leave chat updates offline for the rest of the
      // session.
      scheduleReconnect();
    };

    stream.addEventListener("trade-room", onTradeRoom);
    stream.addEventListener("open", onOpen as EventListener);
    stream.addEventListener("error", onError as EventListener);
    // A planned rotation is a MessageEvent, so the recovery path skips the
    // duplicate auth read and obtains a fresh authorized room snapshot instead.
    stream.addEventListener("reconnect", onError as EventListener);

    const handlePageExit = () => {
      invalidateCanonicalRoom();
      lastResumeAtRef.current = 0;
      closed = true;
      stream.close();
      setStreamConnected(false);
    };
    const handleOffline = () => {
      // Online/resume opens a fresh stream. Stop an already scheduled retry
      // as well as the socket so offline phones do not create request loops.
      closed = true;
      lastResumeAtRef.current = 0;
      if (reconnectTimeoutRef.current !== null) {
        window.clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      stream.close();
      setStreamConnected(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        lastResumeAtRef.current = 0;
        handlePageExit();
      }
    };
    window.addEventListener("pagehide", handlePageExit);
    window.addEventListener("beforeunload", handlePageExit);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      closed = true;
      stream.close();
      if (reconnectTimeoutRef.current) {
        window.clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      window.removeEventListener("pagehide", handlePageExit);
      window.removeEventListener("beforeunload", handlePageExit);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [actor.id, canonicalSessionReady, fetchRoom, refreshCanonicalSession, requestId, streamCycle, roomLocale, invalidateCanonicalRoom]);

  useEffect(() => {
    if (!canonicalSessionReady) return;
    const id = window.setInterval(() => {
      // A suspended iOS socket can look connected without delivering events.
      // Reconcile quiet visible rooms as well as explicitly disconnected ones.
      if (!streamConnected || Date.now() - lastRoomSyncAtRef.current >= 10_000) void refreshVisibleRoom();
    }, 5000);
    return () => window.clearInterval(id);
  }, [canonicalSessionReady, refreshVisibleRoom, streamConnected]);

  useEffect(() => {
    const refreshAfterResume = () => {
      if (!canonicalSessionReady || navigator.onLine === false || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastResumeAtRef.current < 500) return;
      lastResumeAtRef.current = now;
      invalidateCanonicalRoom();
      setStreamConnected(false);
      streamReconnectAttemptsRef.current = 0;
      if (reconnectTimeoutRef.current !== null) {
        window.clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      // Replace the possibly suspended socket and fetch the canonical snapshot.
      // Focus/visibility events are coalesced; no lifecycle mutation is replayed.
      setStreamCycle((value) => value + 1);
      void refreshVisibleRoom();
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (shouldRestartTradeRoomStreamAfterPageShow(event)) refreshAfterResume();
    };
    document.addEventListener("visibilitychange", refreshAfterResume);
    window.addEventListener("focus", refreshAfterResume);
    window.addEventListener("online", refreshAfterResume);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      document.removeEventListener("visibilitychange", refreshAfterResume);
      window.removeEventListener("focus", refreshAfterResume);
      window.removeEventListener("online", refreshAfterResume);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [canonicalSessionReady, refreshVisibleRoom, invalidateCanonicalRoom]);

  const isSeller = room ? room.request.sellerId === actor.id : actor.role === "approved_seller";
  const request = room?.request ?? null;
  const sellerWalletAddress = isSeller ? request?.buyerReceivingWalletAddress : undefined;
  const requestPaymentMethod = request ? (normalizeMarketplacePaymentMethod(request.paymentMethod) ?? request.paymentMethod) : "";
  const requestPaymentMethodLabel = `${paymentMethodDisplayLabel(requestPaymentMethod, isAr, roomLocale)}${request?.bankTransferProvider === "wise" ? " · Wise · USD" : ""}`;
  const isFaceToFaceTrade = isFaceToFacePaymentMethod(requestPaymentMethod);
  const selectedChatNetwork = isFaceToFaceTrade && walletChoice && walletChoice.room === request?.id ? walletChoice.network : request?.network;
  const trimmedDraft = chatDraft.trim();
  const walletDraftPrefix = CHAT_WALLET_NETWORKS.find(network => trimmedDraft.slice(0, network.length + 1).toUpperCase() === network + ":");
  const emptyWallet = Boolean(walletDraftPrefix && trimmedDraft.length === walletDraftPrefix.length + 1);
  const chatNetwork = isFaceToFaceTrade && walletDraftPrefix ? walletDraftPrefix : selectedChatNetwork;
  const isDifferentChatNetwork = isFaceToFaceTrade && chatNetwork !== request?.network
    && (walletDraftPrefix !== undefined || trimmedDraft.toUpperCase() === chatNetwork);
  const canEditChatNetwork = isFaceToFaceTrade && walletDraftPrefix
    && (emptyWallet || Boolean(tradeWalletShareError(trimmedDraft, walletDraftPrefix, roomLocale)));
  const isCashTrade = isCashTradePaymentMethod(requestPaymentMethod);
  const requestBankNamesLabel = request?.bankName ? bankSelectionDisplayLabel(request.bankName, isAr ? "ar" : "en") : "";
  const sellerEvidenceRequired = request ? isSellerEvidenceRequiredForPaymentMethod(requestPaymentMethod) : false;
  const counterpartName = request
    ? (isSeller ? room?.counterpart.buyerName : room?.counterpart.sellerName)
    : "";
  const isCardlessAtmTrade = isCardlessAtmPaymentMethod(requestPaymentMethod);
  const hasPreparedCardlessDetails = isCardlessAtmTrade && request?.status === "accepted"
    && request.cardlessCodeAwaitingBuyerConfirmation === true
    && Boolean(request.messages?.some(message => message.credentialKind === "cardless_code"));
  const requiresCardlessAmountConfirmation = isCardlessAtmTrade && !hasPreparedCardlessDetails && Boolean(request?.termsProposal);
  const tradeSteps = isCardlessAtmTrade ? CARDLESS_ATM_TRADE_STEP_ORDER : isCashTrade ? CASH_TRADE_STEP_ORDER : STEP_ORDER;
  const currentStepIndex = request ? getTradeProgressIndex(request.status) : 0;
  const progressPercent = Math.round((currentStepIndex / Math.max(1, tradeSteps.length - 1)) * 100);
  const guidance = request ? getSmartTradeGuidance({
    request, actorId: actor.id, synchronized: hasCanonicalRoom && !errorMessage, online,
    hasOpenDispute: room?.hasOpenDispute === true,
    hasRecordedPayment: hasIrreversibleRequestProgress(request),
    sellerCommissionDueCount: room?.sellerCommissionDueCount, overdue: room?.isOverdue,
  }) : null;
  const correctedReceipt = hasOwnerCorrectedReceipt(request?.completionReceipt);
  const canShowTradeTerms = Boolean(guidance?.status && !guidance.terminal && !correctedReceipt);
  const hasPendingTradeTerms = canShowTradeTerms && request?.termsProposal?.status === "pending";
  const guidanceNotice = tradeGuideBlockMessage(guidance?.block ?? null, roomLocale);
  const recordedPaymentNotice = guidance?.hasRecordedPayment ? tradeRecordedPaymentNotice(roomLocale) : null;
  const canInstructBuyerPayment = guidance?.actor === "buyer" && guidance.block === null && !guidance.hasRecordedPayment
    && guidance.phase === "payment" && request?.status === "accepted";
  const analytics = useTradeRoomAnalytics(guidance?.method && request && isKnownTradeRoomStatus(request.status) ? {
    role: guidance.actor, status: request.status, locale: roomLocale,
    method: guidance.method === "Bank Transfer" ? "bank" : guidance.method === "Cardless ATM Withdrawal" ? "atm" : "face",
    viewport: typeof window !== "undefined" && window.innerWidth < 640 ? "compact" : "wide",
  } : null, hasCanonicalRoom && !errorMessage);
  useEffect(() => { if (actionError) analytics.track("validation_error", "primary"); }, [actionError, analytics]);
  useEffect(() => { if (bankDetailsError) analytics.track("validation_error", "bank_details"); }, [analytics, bankDetailsError]);
  useEffect(() => { if (chatErrorMessage) analytics.track("validation_error", "chat"); }, [analytics, chatErrorMessage]);
  useEffect(() => { if (reviewCommentError) analytics.track("validation_error", "review"); }, [analytics, reviewCommentError]);
  const turn = request ? guidance?.actor === "observer"
    ? { isYourTurn: false, title: roomText(roomLocale, isAr ? "عرض الإدارة" : "Staff view", "Staff view"), detail: guidanceNotice }
    : getTurnPanel(request, isSeller, isAr, roomLocale) : null;
  const primaryAction = request ? getPrimaryAction(request, actor.id, isAr, sellerEvidenceRequired, roomLocale) : null;
  const isOverdueTrade = Boolean(room?.isOverdue);
  const statusBanner = request ? guidance?.actor === "observer"
    ? { icon: "◉", title: turn?.title, headline: turn?.title, detail: guidanceNotice,
      yourAction: guidanceNotice, counterpartyAction: tradeGuideNextActor(guidance, roomLocale),
      tradeStatus: tradeStatusLabel(request.status, isAr, isOverdueTrade, isCashTrade, roomLocale) }
    : getStatusBannerContent(request, isSeller, isAr, primaryAction, isOverdueTrade, hasPendingTradeTerms, roomLocale) : null;
  const waitingEstimate = request ? guidance?.actor === "observer" ? null : getWaitingEstimate(request, isSeller, isAr, isOverdueTrade, roomLocale) : null;
  const deliveryConfirmation = request ? getDeliveryConfirmation(request, isAr, roomLocale) : null;
  const showSuccessScreen = request?.status === "review_open" || request?.status === "completed" || request?.status === "locked";
  const isHistoricalCompletion = showSuccessScreen && request?.historicalCompletionSummary?.source === "owner_attestation";
  const isBuyerCompletionSyncInFlight = Boolean(
    request
    && request.buyerId === actor.id
    && request.status === "usdt_sent"
    && actionBusy
    && actionInFlightRef.current?.endsWith(":completed"),
  );
  const sellerCanViewBuyerReceipt = Boolean(
    isSeller
    && request
    && (request.status === "payment_sent"
      || request.status === "funds_received"
      || request.status === "usdt_release_pending"
      || request.status === "usdt_sent"
      || request.status === "review_open"
      || request.status === "completed"
      || request.status === "locked"),
  );
  const canShowBuyerReceipt = Boolean(request?.buyerEvidence && (!isSeller || sellerCanViewBuyerReceipt));
  const sellerEvidenceUploadOpen = Boolean(isSeller && request?.status === "usdt_release_pending");
  const canManuallyCloseTrade = Boolean(request?.status === "pending" && !room?.hasOpenDispute
    && (canBuyerCancelTrade(request, actor.id) || canSellerCancelTrade(request, actor.id)));
  const activeTimeline = useMemo(
    () => groupTradeTimelineEntries(request?.timeline ?? [], isAr, roomLocale),
    [isAr, request?.timeline, roomLocale],
  );
  const visibleTimeline = showAllTimeline ? activeTimeline : activeTimeline.slice(0, 4);

  const walletQrDataUrl = useTradeWalletQr(sellerWalletAddress);

  const copySellerWallet = useCallback(async () => {
    if (!sellerWalletAddress) return;
    try {
      await navigator.clipboard.writeText(sellerWalletAddress);
      setWalletCopied(true);
      window.setTimeout(() => setWalletCopied(false), 1800);
    } catch {
      setActionError(roomText(roomLocale, isAr ? "تعذر نسخ عنوان المحفظة." : "Could not copy the wallet address.", "Could not copy the wallet address."));
    }
  }, [isAr, sellerWalletAddress, setActionError, roomLocale]);

  const [adjustingAmount, setAdjustingAmount] = useState(false);
  const canRevealBankDetails = canRevealTradeRoomBankDetails(request, isSeller);
  const bankBuyerPaymentStep = canRevealBankDetails && request?.buyerId === actor.id && request?.status === "accepted" && !guidance?.hasRecordedPayment;
  const primaryRevealsBankDetails = bankBuyerPaymentStep && !bankDetails;
  const bankDetailsRequestId = request?.id ?? null;
  const bankDetailsAccountId = request?.sellerBankAccountId ?? null;

  useEffect(() => {
    if (!bankDetailsRequestId) {
      setBankDetails(null);
      setBankDetailsError(null);
      return;
    }
    if (!canRevealBankDetails) {
      setBankDetails(null);
      setBankDetailsError(null);
      return;
    }
    setBankDetails(null);
    setBankDetailsBusy(false);
    setBankDetailsError(null);
  }, [bankDetailsAccountId, bankDetailsRequestId, canRevealBankDetails, setBankDetailsError]);

  // Every mutation can receive a concurrent update (e.g. payment wins a cancel race).
  // Apply it once and clear the queue before another action can reuse stale state.
  const finishRoomMutation = useCallback((mutationKey: string) => {
    if (actionInFlightRef.current !== mutationKey) return;
    releaseTradeRoomMutation(actionInFlightRef, mutationKey);
    const queued = deferredSseRoomRef.current;
    deferredSseRoomRef.current = null;
    const current = roomRef.current;
    if (!queued || !current || queued.request.id !== current.request.id) return;
    const next = mergeTradeRoomSnapshotPreservingOptimisticMessages(current, queued);
    if (shouldIgnoreRegressiveSnapshot(current, next, buyerCompletionLockRef.current)) return;
    roomRef.current = next;
    setRoom(next);
    writeTradeRoomCache(requestId, actor.id, next);
  }, [actor.id, requestId]);

  const handleRevealBankDetails = useCallback(async () => {
    if (!request || !bankDetailsRequestId || bankDetailsBusy || !isConfirmedTradeCurrent(request, true)) return;
    const confirmed = await confirmAction(request.buyerId !== actor.id ? (roomText(roomLocale, isAr ? "إظهار تفاصيل حسابات الدفع الخاصة لهذه الصفقة؟" : "View the private payment account details for this trade?", "View the private payment account details for this trade?")) : roomText(roomLocale, isAr
      ? "بعد إظهار تفاصيل البنك لن يمكنك إلغاء الصفقة. يمكن للبائع إلغاؤها فقط ما دام الدفع لم يبدأ. هل تريد المتابعة؟"
      : "Revealing bank details locks your cancellation option. Only the seller can cancel while payment has not started. Continue?", "Revealing bank details locks your cancellation option. Only the seller can cancel while payment has not started. Continue?"));
    if (!confirmed || !isConfirmedTradeCurrent(request, true)) return;
    const mutationKey = `${request.id}:bank-details`;
    if (!acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return;
    analytics.action("bank_details");
    analytics.track("payment_instructions_opened", "bank_details");
    setBankDetailsBusy(true);
    setBankDetailsError(null);
    try {
      const { response, payload } = await runClientRequest(new AbortController(), 15_000, async (signal) => {
        const response = await fetch(`/api/alpha-exchange/trade-room/${bankDetailsRequestId}/bank-details`, { method: "POST", cache: "no-store", signal });
        const payload = await response.json().catch(() => ({})) as { error?: string; bankDetails?: TradeRoomBankDetails };
        return { response, payload };
      });
      const latest = (deferredSseRoomRef.current ?? roomRef.current)?.request;
      if (!roomRef.current || !response.ok || !payload.bankDetails || payload.bankDetails.requestId !== request.id
        || !latest || latest.id !== request.id || !canRevealTradeRoomBankDetails(latest, latest.sellerId === actor.id)
        || (latest.sellerBankAccountId && latest.sellerBankAccountId !== payload.bankDetails.bankAccountId)) {
        throw new Error(isAr ? "تعذر تحميل تفاصيل الحساب البنكي." : (payload.error ?? "Failed to load bank details."));
      }
      finishRoomMutation(mutationKey);
      setBankDetails(payload.bankDetails);
      const detailsPanel = document.getElementById("trade-bank-payment-details");
      if (detailsPanel) revealTradeRoomDeepLinkTarget(detailsPanel);
      const currentRoom = roomRef.current;
      if (currentRoom && currentRoom.request.buyerId === actor.id && !currentRoom.request.sensitivePaymentSharedAt) {
        const nextRoom = applyRequestToRoom(currentRoom, {
          ...currentRoom.request,
          sensitivePaymentSharedAt: new Date().toISOString(),
          sensitivePaymentKind: "bank_details",
        });
        roomRef.current = nextRoom;
        setRoom(nextRoom);
        writeTradeRoomCache(requestId, actor.id, nextRoom);
      }
    } catch (error) {
      setBankDetails(null);
      setBankDetailsError(localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر تحميل تفاصيل الحساب البنكي." : "Failed to load bank details.", "Failed to load bank details."), isAr, roomLocale));
    } finally {
      finishRoomMutation(mutationKey);
      setBankDetailsBusy(false);
      // A lost response can still mean disclosure committed. Re-read, never replay.
      void fetchRoom(true);
    }
  }, [finishRoomMutation, actor.id, bankDetailsBusy, bankDetailsRequestId, confirmAction, fetchRoom, isAr, isConfirmedTradeCurrent, request, requestId, setBankDetailsError, roomLocale, analytics]);

  const selectedStepEvent = useMemo(() => {
    if (!request) return null;
    const timeline = [...(request.timeline ?? [])].reverse();
    return timeline.find((entry) => timelineStepForEvent(entry) === selectedStep) ?? null;
  }, [request, selectedStep]);

  const timeRemainingSeconds = useMemo(() => {
    if (!room?.deadlineAt) return null;
    return Math.max(0, Math.floor((new Date(room.deadlineAt).getTime() - clockTick) / 1000));
  }, [clockTick, room?.deadlineAt]);

  const pokeCooldownRemainingSeconds = useMemo(() => {
    const cooldownUntil = room?.poke?.cooldownUntil;
    if (!cooldownUntil) return 0;
    return Math.max(0, Math.ceil((new Date(cooldownUntil).getTime() - clockTick) / 1000));
  }, [clockTick, room?.poke?.cooldownUntil]);
  const pokeAvailable = room?.poke?.available === true;
  const canSendPoke = pokeAvailable && pokeCooldownRemainingSeconds === 0 && !pokeBusy;
  const pokeCounterpartLabel = room?.poke?.counterpartRole === "seller"
    ? (roomText(roomLocale, isAr ? "البائع" : "Seller", "Seller"))
    : (roomText(roomLocale, isAr ? "المشتري" : "Buyer", "Buyer"));

  const deadlineCritical = Boolean(room?.releaseDeadlineActive && timeRemainingSeconds !== null && timeRemainingSeconds <= 5 * 60);
  const deadlineWarning = Boolean(room?.releaseDeadlineActive && timeRemainingSeconds !== null && timeRemainingSeconds <= 10 * 60 && timeRemainingSeconds > 5 * 60);

  const maximumTrade = tradeListingMaximum(room?.listing);
  const sellerCapacityIssue = tradeRoomSellerCapacityIssue(request, room?.listing?.sellerActiveTradeCount, roomLocale);
  const primaryActionDisabledReason = useMemo(() => {
    if (!primaryAction || !request) return null;
    if (guidance?.blocksProgress) return guidanceNotice;
    if (isSeller && primaryAction.mode === "status" && primaryAction.nextStatus === "accepted" && (room?.sellerCommissionDueCount ?? 0) > 0) {
      return roomText(roomLocale, isAr ? "سدّد جميع العمولات المستحقة أولاً لقبول هذا الطلب. يبقى الطلب محفوظاً ويمكنك قبوله بعد تأكيد السداد." : "Pay all outstanding commission before accepting this request. Your request stays available after payment is verified.", "Pay all outstanding commission before accepting this request. Your request stays available after payment is verified.");
    }
    if (primaryAction.mode === "status" && primaryAction.nextStatus === "accepted") {
      return sellerCapacityIssue ?? tradeAmountLimitIssue(request.usdtAmount, room?.listing?.minimumTrade, maximumTrade, roomLocale);
    }
    if (primaryAction.mode === "status" && primaryAction.requiresEvidenceSide === "buyer" && !request.buyerEvidence) {
      return roomText(roomLocale, isAr ? "ارفع إيصال الدفع أولًا." : "Upload the payment receipt before submitting payment.", "Upload the payment receipt before submitting payment.");
    }
    if (primaryAction.mode === "status" && primaryAction.requiresEvidenceSide === "seller" && !request.sellerEvidence) {
      return roomText(roomLocale, isAr ? "يرجى رفع إثبات البائع قبل إصدار USDT." : "Please upload seller evidence before releasing USDT.", "Please upload seller evidence before releasing USDT.");
    }
    return null;
  }, [guidance?.blocksProgress, guidanceNotice, isAr, isSeller, primaryAction, request, room?.sellerCommissionDueCount, room?.listing?.minimumTrade, maximumTrade, sellerCapacityIssue, roomLocale]);
  const primaryActionLoading = useMemo(() => {
    if (!primaryAction) return false;
    if (primaryRevealsBankDetails) return bankDetailsBusy;
    if (primaryAction.mode === "upload" && primaryAction.uploadSide) {
      return evidenceBusy === primaryAction.uploadSide;
    }
    return actionBusy;
  }, [actionBusy, evidenceBusy, primaryAction, primaryRevealsBankDetails, bankDetailsBusy]);
  const bankReceiptUpload = primaryAction?.mode === "upload" && primaryAction.uploadSide === "buyer" && isBankTransferPaymentMethod(requestPaymentMethod);
  const primaryActionButtonLabel = useMemo(() => {
    if (!primaryAction) return "";
    if (primaryRevealsBankDetails) return roomText(roomLocale, isAr ? "إظهار تفاصيل الدفع" : "Show payment details", "Show payment details");
    if (bankReceiptUpload) {
      if (buyerEvidenceFile) return roomLocale === "he" ? "שליחה חוזרת של האסמכתה" : isAr ? "إعادة إرسال إيصال الدفع" : "Retry Payment Receipt";
      return roomLocale === "he" ? "העלאת אסמכתה וסימון התשלום כנשלח" : isAr ? "رفع إيصال الدفع وتأكيد الإرسال" : "Upload Payment Receipt & Mark Payment Sent";
    }
    if (primaryAction.mode === "upload") {
      if (!(primaryAction.uploadSide === "buyer" ? buyerEvidenceFile : sellerEvidenceFile)) {
        return primaryAction.uploadSide === "buyer"
          ? roomText(roomLocale, isAr ? "اختيار إيصال الدفع" : "Choose Payment Receipt", "Choose Payment Receipt")
          : roomText(roomLocale, isAr ? "اختيار إثبات البائع" : "Choose Seller Proof", "Choose Seller Proof");
      }
      return primaryAction.uploadSide === "buyer" ? (roomText(roomLocale, isAr ? "رفع إيصال الدفع" : "Upload Payment Receipt", "Upload Payment Receipt")) : (roomText(roomLocale, isAr ? "رفع إثبات البائع" : "Upload Seller Evidence", "Upload Seller Evidence"));
    }
    return primaryAction.label;
  }, [bankReceiptUpload, buyerEvidenceFile, sellerEvidenceFile, isAr, primaryAction, roomLocale, primaryRevealsBankDetails]);

  const handleStatusUpdate = useCallback(async (action: StatusPrimaryAction) => {
    const nextStatus = action.nextStatus;
    if (!request || !room || actionInFlightRef.current || !isConfirmedTradeCurrent(request)) return;
    let sellerSafetyAcknowledged = false;
    if (nextStatus === "accepted" && isFaceToFacePaymentMethod(request.paymentMethod)) {
      sellerSafetyAcknowledged = await confirmAction(roomText(roomLocale, isAr
        ? "أؤكد أنني قرأت إرشادات اللقاء الآمن وسألتقي في مكان عام وآمن دون مشاركة معلومات شخصية غير ضرورية."
        : "I confirm that I read the safe-meeting guidance and will meet in a safe public place without sharing unnecessary personal information.", "I confirm that I read the safe-meeting guidance and will meet in a safe public place without sharing unnecessary personal information."));
      if (!sellerSafetyAcknowledged || !isConfirmedTradeCurrent(request)) return;
    }
    const cardlessDetails = parseCardlessWithdrawalDetails({ withdrawalCode: cardlessCode, verificationKind: cardlessVerificationKind, verificationValue: cardlessVerificationValue });
    const isCardlessSubmission = nextStatus === "payment_sent" && isCardlessAtmPaymentMethod(request.paymentMethod);
    if (nextStatus === "payment_sent" && isCardlessAtmPaymentMethod(request.paymentMethod)) {
      if (!hasPreparedCardlessDetails && !cardlessDetails.ok) {
        setActionError(roomText(roomLocale, isAr ? "أدخل رمز سحب صالحاً ورقم الهوية أو تاريخ الميلاد المطلوب من البنك." : "Enter a valid withdrawal code and the ID number or date of birth required by the bank.", "Enter a valid withdrawal code and the ID number or date of birth required by the bank."));
        return;
      }
      if (requiresCardlessAmountConfirmation && !validateCardlessIlsAmount(cardlessIlsAmount, request.fiatAmount)) {
        setActionError(roomText(roomLocale, isAr ? `يجب أن يطابق مبلغ الرمز الإجمالي الموافق عليه: ${request.fiatAmount} ILS.` : `The code amount must match the approved total: ILS ${request.fiatAmount}.`, "The code amount must match the approved total: ILS {0}.", [request.fiatAmount]));
        return;
      }
    }
    const mutationKey = `${request.id}:${request.status}:${action.command ?? nextStatus}`;
    if (!acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return;
    analytics.action(nextStatus === "declined" ? "cancel" : "primary");
    if (request.buyerId === actor.id && ["payment_sent", "funds_received"].includes(nextStatus)) {
      analytics.track("payment_confirmation_attempted", "primary");
    } else if (request.sellerId === actor.id && ["funds_received", "usdt_sent", "completed"].includes(nextStatus)) {
      analytics.track("seller_confirmation_attempted", "primary");
    }
    const previousRoom = room;
    const optimisticRoom = buildOptimisticRoom(room, nextStatus, actor, action.command);
    const payload = isCardlessSubmission && (hasPreparedCardlessDetails || cardlessDetails.ok)
      ? {
          action: "submit_cardless_code",
          ...(hasPreparedCardlessDetails ? { usePreparedDetails: true } : cardlessDetails.ok ? cardlessDetails.details : {}),
          ...(requiresCardlessAmountConfirmation ? { ilsAmount: cardlessIlsAmount } : {}),
          clientOperationId: globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16).padStart(12, "0")}${Math.random().toString(16).slice(2).padEnd(20, "0").slice(0, 20)}`,
        }
      : action.command
      ? { action: action.command, ...(action.command === "complete_trade" ? { usdtSentConfirmed: true, actualSoldAmount } : {}) }
      : nextStatus === "accepted"
        ? { status: nextStatus, safetyAcknowledged: sellerSafetyAcknowledged }
        : { status: nextStatus };
    // T0: click timestamp
    const clickTs = performance.now();
    perfClickTsRef.current = clickTs;
    const startedAt = clickTs;
    // Keep the confirmed room in place until the server accepts this action.
    setActionBusy(true);
    setActionNotice(null);
    setActionError(null);
    setStatusMessage(null);
    if (PERF_LOG) {
      console.log("[trade-room-perf] T0 click", {
        requestId: request.id,
        nextStatus,
        stateBefore: request.status,
        clickTs: Math.round(clickTs),
        streamConnected,
      });
    }
    actionNoticeTimeoutRef.current = window.setTimeout(() => {
      setActionNotice(roomText(roomLocale, isAr ? "ما زال التنفيذ جاريًا... ننتظر الخادم." : "Still processing... we're waiting for the server.", "Still processing... we're waiting for the server."));
    }, 8000);
    try {
      // T1: request sent
      const responseStartedAt = performance.now();
      perfFetchStartTsRef.current = responseStartedAt;
      if (PERF_LOG) {
        console.log("[trade-room-perf] T1 fetch-start", {
          requestId: request.id,
          clickToFetchMs: Math.round(responseStartedAt - startedAt),
        });
      }
      const { response, responsePayload } = await runClientRequest(new AbortController(), 15_000, async (signal) => {
        const response = await fetch(`/api/alpha-exchange/purchase-requests/${request.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal,
        });
        const responsePayload = (await response.json()) as { error?: string; message?: string; request?: PurchaseRequest; destination?: string; metrics?: { totalMs?: number } };
        return { response, responsePayload };
      });
      const apiLatencyMs = Math.round(performance.now() - responseStartedAt);
      // T2+T3: server timings from response headers
      const routeMs = Number(response.headers.get("X-Trade-Route-Ms") ?? "0");
      const queueMs = Number(response.headers.get("X-Trade-Queue-Ms") ?? "0");
      const dbMs = Number(response.headers.get("X-Trade-Db-Ms") ?? routeMs);
      const readMs = Number(response.headers.get("X-Trade-Read-Ms") ?? "0");
      const timelineMs = Number(response.headers.get("X-Trade-Timeline-Ms") ?? "0");
      const chatMs = Number(response.headers.get("X-Trade-Chat-Ms") ?? "0");
      const notificationMs = Number(response.headers.get("X-Trade-Notification-Ms") ?? "0");
      const sseMs = Number(response.headers.get("X-Trade-Sse-Ms") ?? "0");
      const writeMs = Number(response.headers.get("X-Trade-Write-Ms") ?? "0");
      const trustMs = Number(response.headers.get("X-Trade-Trust-Ms") ?? "0");
      if (PERF_LOG) {
        console.log("[trade-room-perf] T2+T3 server timings", {
          requestId: request.id,
          stateAfter: responsePayload.request?.status ?? optimisticRoom.request.status,
          "T0→T1 clickToFetchMs": Math.round(responseStartedAt - startedAt),
          "T1→response apiLatencyMs": apiLatencyMs,
          "  server routeMs (T1 arrival→response)": routeMs,
          "  server queueMs": queueMs,
          "  server readDbMs": readMs,
          "  server timelineMs": timelineMs,
          "  server chatMs": chatMs,
          "  server notificationMs": notificationMs,
          "  server sseMs": sseMs,
          "  server writeDbMs": writeMs,
          "  server trustMs": trustMs,
          "  server totalDbMs": dbMs,
          "T0→response totalClientMs": Math.round(performance.now() - startedAt),
        });
      }
      if (!response.ok) {
        throw new Error(readApiErrorFallback(responsePayload, roomText(roomLocale, isAr ? "تعذر تحديث حالة الصفقة." : "Failed to update trade status.", "Failed to update trade status."), isAr, roomLocale));
      }
      if (!confirmsTradeRoomStatus(request, responsePayload.request, nextStatus)) {
        throw new Error(roomText(roomLocale, isAr
          ? "لم يصل تأكيد صالح من الخادم. نتحقق من الحالة الحالية؛ لا تكرر الدفع."
          : "A valid server acknowledgement was not received. Checking the current state; do not repeat payment.",
        "A valid server acknowledgement was not received. Checking the current state; do not repeat payment."));
      }
      if (isCardlessSubmission) {
        setCardlessCode("");
        setCardlessVerificationValue("");
      }
      if (responsePayload.request) {
        const nextRoom = applyRequestToRoom(roomRef.current ?? optimisticRoom, responsePayload.request);
        roomRef.current = nextRoom;
        setRoom(nextRoom);
        writeTradeRoomCache(requestId, actor.id, nextRoom);
      }
      const pendingBuyerReview = request.buyerId === actor.id && !request.buyerReview;
      if (nextStatus === "completed" && request.buyerId === actor.id && !pendingBuyerReview) {
        startBuyerCompletionSuccessFlow();
      }
      setActionNotice(null);
      setStatusMessage(action.successLabel);
      if (responsePayload.destination && !(nextStatus === "completed" && request.sellerId === actor.id)) {
        navigateOrRevealResult(router, responsePayload.destination, "trade-action-result");
      }
    } catch (error) {
      const refreshedRoom = await fetchRoom(true);
      if (refreshedRoom && confirmsTradeRoomStatus(request, refreshedRoom.request, nextStatus)) {
        if (isCardlessSubmission) {
          setCardlessCode("");
          setCardlessVerificationValue("");
        }
        setActionNotice(null);
        setActionError(null);
        const pendingBuyerReview = request.buyerId === actor.id && !request.buyerReview;
        if (nextStatus === "completed" && request.buyerId === actor.id && !pendingBuyerReview) {
          startBuyerCompletionSuccessFlow();
        }
        setStatusMessage(roomText(roomLocale, isAr ? "تم تحديث حالة الصفقة بعد تأكيد الخادم." : "Trade status updated after server confirmation.", "Trade status updated after server confirmation."));
      } else {
        const currentRoom = roomRef.current;
        if (!deferredSseRoomRef.current && (!currentRoom || tradeRoomSnapshotSignature(currentRoom) === tradeRoomSnapshotSignature(optimisticRoom))) {
          roomRef.current = previousRoom;
          setRoom(previousRoom);
          writeTradeRoomCache(requestId, actor.id, previousRoom);
        }
        const message = localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر تحديث حالة الصفقة." : "Failed to update trade status.", "Failed to update trade status."), isAr, roomLocale);
        setActionError(message);
        setActionNotice(null);
      }
    } finally {
      if (actionNoticeTimeoutRef.current) {
        window.clearTimeout(actionNoticeTimeoutRef.current);
        actionNoticeTimeoutRef.current = null;
      }
      finishRoomMutation(mutationKey);
      setActionBusy(false);
      void fetchRoom(true);
    }
  }, [finishRoomMutation, actor, actualSoldAmount, cardlessCode, cardlessIlsAmount, cardlessVerificationKind, cardlessVerificationValue, confirmAction, hasPreparedCardlessDetails, requiresCardlessAmountConfirmation, fetchRoom, isAr, isConfirmedTradeCurrent, request, requestId, room, router, setActionError, setStatusMessage, startBuyerCompletionSuccessFlow, streamConnected, roomLocale, analytics]);

  const handleSendMessage = useCallback(async (event?: FormEvent<HTMLFormElement>, location?: TradeChatLocation): Promise<boolean> => {
    event?.preventDefault();
    if (chatMessageInFlightRef.current) return false;
    const currentRoom = roomRef.current ?? room;
    if (!currentRoom || !matchesTradeRoomRoute(currentRoom.request, requestId) || !isTradeChatOpen(currentRoom.request)) return false;
    if (location && (!canShareTradeLocation(currentRoom.request)
      || (actor.id !== currentRoom.request.buyerId && actor.id !== currentRoom.request.sellerId))) return false;
    const attachment = location ? null : chatImage;
    const message = location ? "" : chatDraft.trim();
    const walletError = tradeWalletShareError(message, chatWalletNetwork(message, currentRoom.request.network, isFaceToFacePaymentMethod(currentRoom.request.paymentMethod)), roomLocale);
    if (walletError && (emptyWallet || !currentRoom.canViewPrivateIdentity)) { setChatErrorMessage(walletError); return false; }
    if (!message && !attachment && !location) return false;
    if (attachment && isCashTradePaymentMethod(currentRoom.request.paymentMethod)) {
      setChatErrorMessage(roomText(roomLocale, isAr ? "لا تقبل صفقات النقد صور المحادثة أو إثباتات الدفع." : "Cash trades do not accept chat photos or payment evidence.", "Cash trades do not accept chat photos or payment evidence."));
      return false;
    }
    if (attachment && !ALLOWED_CHAT_IMAGE_TYPES.has(attachment.type)) {
      setChatErrorMessage(roomText(roomLocale, isAr ? "يجب أن يكون مرفق المحادثة صورة PNG أو JPEG أو WebP." : "Chat attachments must be PNG, JPEG, or WebP images.", "Chat attachments must be PNG, JPEG, or WebP images."));
      return false;
    }
    if (attachment && attachment.size > MAX_EVIDENCE_SIZE_BYTES) {
      setChatErrorMessage(roomText(roomLocale, isAr ? "حجم صورة المحادثة كبير جدًا (الحد 8MB)." : "Chat image is too large (max 8MB).", "Chat image is too large (max 8MB)."));
      return false;
    }
    const attemptSignature = tradeRoomChatAttemptSignature(message, attachment) + (location ? "\0location:" + JSON.stringify(location) : "");
    analytics.action("chat");
    const pendingAttemptRef = location ? pendingLocationAttemptRef : pendingChatAttemptRef;
    const pendingAttempt = resolveTradeRoomChatAttempt(pendingAttemptRef.current, attemptSignature);
    pendingAttemptRef.current = pendingAttempt;
    const clientMessageId = pendingAttempt.clientMessageId;
    // Optimistically append the message so it appears instantly for the sender.
    const optimisticMsg: TradeChatMessage = {
      id: `optimistic-msg-${clientMessageId}`,
      clientMessageId,
      purchaseRequestId: currentRoom.request.id,
      kind: "user",
      senderUserId: actor.id,
      senderRole: actor.role,
      message: location ? TRADE_LOCATION_MESSAGE : message,
      ...(location ? { location } : {}),
      createdAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      readByUserIds: [actor.id],
      imageName: attachment?.name,
      imageMimeType: attachment?.type,
    };
    const optimisticRoom = {
      ...currentRoom,
      messages: mergeTradeRoomMessages(currentRoom.messages, optimisticMsg),
    };
    forceChatScrollRef.current = true;
    chatMessageInFlightRef.current = true;
    roomRef.current = optimisticRoom;
    writeTradeRoomCache(requestId, actor.id, optimisticRoom);
    setRoom(optimisticRoom);
    if (!location) { setChatDraft(""); setChatNotice(null); }
    setChatErrorMessage(null);
    setChatBusy(true);
    try {
      const imageUrl = attachment ? await encodeFileToDataUrl(attachment) : undefined;
      const requestBody = JSON.stringify({
        message,
        clientMessageId,
        ...(location ? { location } : {}),
        imageUrl,
        imageName: attachment?.name,
        imageMimeType: attachment?.type,
      });
      let response: Response | null = null;
      let payload: TradeRoomChatPostPayload | null = null;
      let lastNetworkError: unknown = null;
      // A stream snapshot may confirm the exact send before its HTTP response arrives.
      // Never turn a delivered message into a failed draft or overwrite newer read receipts.
      const fromStream = () => roomRef.current?.messages.find(candidate =>
        confirmsChatMessage(candidate, currentRoom.request.id, actor.id, clientMessageId));
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0 && fromStream()) break;
        response = null;
        payload = null;
        const controller = new AbortController();
        try {
          const result = await runClientRequest(controller, CHAT_SEND_TIMEOUT_MS, async (signal) => {
            const response = await fetch(`/api/alpha-exchange/purchase-requests/${currentRoom.request.id}/messages`, {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: requestBody,
              signal,
            });
            const payload = response.status === 401 || response.status === 403 ? null
              : await response.json().catch(() => null) as TradeRoomChatPostPayload | null;
            return { response, payload };
          });
          response = result.response;
          payload = result.payload;
          if (response.status === 401 && attempt === 0 && refreshCanonicalSession) {
            const sessionResult = await refreshCanonicalSession({ force: true });
            if (sessionResult === "authenticated") continue;
          }
          if (isRetryableChatResponse(response.status) && attempt === 0) continue;
          if (response.ok && !confirmsChatMessage(payload?.message, currentRoom.request.id, actor.id, clientMessageId)) {
            throw new Error("Message acknowledgement is unavailable.");
          }
          break;
        } catch (error) {
          response = null;
          payload = null;
          lastNetworkError = error;
          if (attempt === 0) continue;
        }
      }
      const streamed = fromStream();
      if (!streamed && !response) {
        throw new Error(
          roomText(roomLocale, isAr
            ? "تعذر تأكيد استلام الرسالة. تمت إعادة النص إلى مربع الكتابة؛ حاول مرة أخرى."
            : "Message delivery could not be confirmed. Your draft is restored; please try again.", "Message delivery could not be confirmed. Your draft is restored; please try again."),
          { cause: lastNetworkError },
        );
      }
      if (!streamed && !response?.ok) {
        throw new Error(readTradeRoomChatError(payload, isAr, roomLocale));
      }
      // Keep the same client id across uncertain retries, but retire it as soon
      // as the server confirms this exact content. This mirrors the native app
      // and makes a timeout-after-commit safe from duplicate chat messages.
      if (pendingAttemptRef.current?.clientMessageId === clientMessageId) {
        pendingAttemptRef.current = null;
      }
      if (!location) {
        setChatImage(null);
        if (chatImageInputRef.current) chatImageInputRef.current.value = "";
      }
      const confirmedMessage = streamed ?? payload?.message;
      if (confirmedMessage) {
        const confirmedRoom = roomRef.current;
        if (confirmedRoom) {
          const nextRoom = {
            ...confirmedRoom,
            messages: mergeTradeRoomMessages(confirmedRoom.messages, confirmedMessage, optimisticMsg.id),
          };
          roomRef.current = nextRoom;
          writeTradeRoomCache(requestId, actor.id, nextRoom);
          setRoom(nextRoom);
        }
      }
      return true;
    } catch (error) {
      const failedRoom = roomRef.current;
      if (failedRoom) {
        const revertedRoom = {
          ...failedRoom,
          messages: failedRoom.messages.filter((candidate) => candidate.id !== optimisticMsg.id),
        };
        roomRef.current = revertedRoom;
        writeTradeRoomCache(requestId, actor.id, revertedRoom);
        setRoom(revertedRoom);
      }
      if (!location) setChatDraft((current) => current.trim() ? `${message}\n${current}` : message);
      setChatErrorMessage(localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر إرسال الرسالة. حاول مرة أخرى." : "Message was not sent. Please try again.", "Message was not sent. Please try again."), isAr, roomLocale));
      return false;
    } finally {
      chatMessageInFlightRef.current = false;
      setChatBusy(false);
    }
  }, [actor.id, actor.role, chatDraft, chatImage, emptyWallet, isAr, refreshCanonicalSession, requestId, room, setChatErrorMessage, roomLocale, analytics]);

  const handleCopyChatDraft = useCallback(async () => {
    if (!chatDraft) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(chatDraft);
      setChatErrorMessage(null);
      setChatNotice(roomText(roomLocale, isAr ? "تم نسخ الرسالة." : "Message copied.", "Message copied."));
    } catch {
      setChatErrorMessage(roomText(roomLocale, isAr ? "تعذر نسخ الرسالة." : "Could not copy the message.", "Could not copy the message."));
    }
  }, [chatDraft, isAr, setChatErrorMessage, roomLocale]);

  const handlePoke = useCallback(async () => {
    if (!request || !room?.poke?.available || pokeBusy) return;
    const mutationKey = `${request.id}:poke`;
    if (!acquireTradeRoomMutation(pokeInFlightRef, mutationKey)) return;
    setPokeBusy(true);
    setPokeResult(null);
    try {
      const { response, payload } = await fetchClientJson<{
        error?: string;
        cooldownUntil?: string | null;
        poke?: TradeRoomData["poke"];
      }>(`/api/alpha-exchange/purchase-requests/${request.id}/poke`, {
        method: "POST",
      }, 15_000);
      if (!response.ok) {
        if (payload.cooldownUntil) {
          setRoom((current) => current
            ? {
                ...current,
                poke: {
                  ...current.poke,
                  canPoke: false,
                  cooldownUntil: payload.cooldownUntil ?? null,
                },
              }
            : current);
        }
        throw new Error(readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر إرسال التذكير." : "Could not send the reminder.", "Could not send the reminder."), isAr, roomLocale));
      }
      if (!payload.poke || typeof payload.poke.canPoke !== "boolean" || typeof payload.poke.available !== "boolean") {
        throw new Error(roomText(roomLocale, isAr ? "تعذر تأكيد إرسال التذكير. تحقق من حالة الصفقة قبل المحاولة مجددًا." : "The reminder could not be confirmed. Check the trade status before trying again.", "The reminder could not be confirmed. Check the trade status before trying again."));
      }
      setRoom((current) => current ? { ...current, poke: payload.poke! } : current);
      setPokeResult({ error: false, message: roomText(roomLocale, isAr ? `تم تنبيه ${pokeCounterpartLabel}.` : `${pokeCounterpartLabel} notified.`, "{0} notified.", [pokeCounterpartLabel]) });
    } catch (error) {
      setPokeResult({ error: true, message: localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر إرسال التذكير." : "Could not send the reminder.", "Could not send the reminder."), isAr, roomLocale) });
    } finally {
      releaseTradeRoomMutation(pokeInFlightRef, mutationKey);
      setPokeBusy(false);
      void fetchRoom(true);
    }
  }, [fetchRoom, isAr, pokeBusy, pokeCounterpartLabel, request, room?.poke?.available, roomLocale]);

  const handleUploadEvidence = useCallback(async (side: "buyer" | "seller", selectedFile?: File) => {
    if (!request || !room || !isConfirmedTradeCurrent(request)) return;
    const file = selectedFile ?? (side === "buyer" ? buyerEvidenceFile : sellerEvidenceFile);
    if (!file) return;
    if (!ALLOWED_EVIDENCE_TYPES.has(file.type)) {
      setActionError(roomText(roomLocale, isAr ? "صيغة الملف غير مدعومة." : "Unsupported evidence file type.", "Unsupported evidence file type."));
      return;
    }
    if (file.size > MAX_EVIDENCE_SIZE_BYTES) {
      setActionError(roomText(roomLocale, isAr ? "حجم الملف كبير جدًا (الحد 8MB)." : "Evidence file is too large (max 8MB).", "Evidence file is too large (max 8MB)."));
      return;
    }
    if (!globalThis.crypto?.subtle) {
      setActionError(roomText(roomLocale, isAr ? "التحقق الآمن من الملف غير متاح في هذا المتصفح. افتح الغرفة في متصفح آمن ومحدّث."
        : "Secure file verification is unavailable in this browser. Open the room in an up-to-date secure browser.",
      "Secure file verification is unavailable in this browser. Open the room in an up-to-date secure browser."));
      return;
    }
    const confirmation = side === "buyer"
      ? roomText(roomLocale, isAr
        ? `أؤكد أنني دفعت فعليًا كامل ${request.currency} ${request.fiatAmount}. رفع الإيصال يبلغ البائع ولا يثبت وصول المال. لا تؤكد قبل الدفع.`
        : `I have actually paid the full ${request.currency} ${request.fiatAmount}. Uploading a receipt informs the seller; it does not prove receipt. Do not confirm before paying.`,
      "I have actually paid the full {0} {1}. Uploading a receipt informs the seller; it does not prove receipt. Do not confirm before paying.", [request.currency, request.fiatAmount])
      : roomText(roomLocale, isAr
        ? "أؤكد أنني أرسلت كامل USDT إلى المحفظة والشبكة الصحيحتين. رفع الإثبات يسجل الإرسال؛ لا ينفذ تحويلًا."
        : "I have sent all USDT to the correct wallet and network. Uploading proof records delivery; it does not execute a transfer.",
      "I have sent all USDT to the correct wallet and network. Uploading proof records delivery; it does not execute a transfer.");
    if (!await confirmAction(confirmation) || !isConfirmedTradeCurrent(request)) return;

    // A reconnect or suspension invalidates this consent even if a newer read
    // confirms unchanged terms while file encoding is still in progress.
    const consentGeneration = canonicalRoomGenerationRef.current;
    const mutationKey = `${request.id}:evidence:${side}`;
    if (!acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return;
    analytics.action("evidence");
    analytics.track(side === "buyer" ? "payment_confirmation_attempted" : "seller_confirmation_attempted", "evidence");

    setEvidenceBusy(side);
    setActionNotice(null);
    setActionError(null);
    setStatusMessage(null);
    let expectedEvidenceId: string | null = null;
    const acceptEvidence = (confirmedRequest: PurchaseRequest) => {
      const currentRoom = roomRef.current ?? room;
      const incomingRoom = applyRequestToRoom(currentRoom, confirmedRequest);
      const nextRoom = shouldIgnoreRegressiveSnapshot(currentRoom, incomingRoom, buyerCompletionLockRef.current) ? currentRoom : incomingRoom;
      roomRef.current = nextRoom;
      setRoom(nextRoom);
      writeTradeRoomCache(requestId, actor.id, nextRoom);
      if (side === "buyer") setBuyerEvidenceFile(null);
      else setSellerEvidenceFile(null);
      setActionError(null);
      setStatusMessage(side === "buyer"
        ? roomText(roomLocale, isAr ? "تم رفع إيصال الدفع وإبلاغ البائع." : "Payment receipt uploaded and seller notified.", "Payment receipt uploaded and seller notified.")
        : roomText(roomLocale, isAr ? "تم تسجيل إثبات إرسال USDT. الرفع نفسه لا ينفذ تحويلًا." : "USDT delivery evidence recorded. The upload itself does not execute a transfer.",
          "USDT delivery evidence recorded. The upload itself does not execute a transfer."));
    };
    try {
      const fileData = await encodeFileToDataUrl(file);
      expectedEvidenceId = await tradeRoomEvidenceId({ requestId: request.id, actorId: actor.id, side, mimeType: file.type, fileData });
      const queued = deferredSseRoomRef.current;
      if (consentGeneration !== canonicalRoomGenerationRef.current || !isConfirmedTradeCurrent(request)
        || (queued && (queued.hasOpenDispute || tradeActionConfirmationKey(queued.request) !== tradeActionConfirmationKey(request)))) {
        throw new Error(roomText(roomLocale, isAr ? "تغيّرت الصفقة أثناء التأكيد. راجع تفاصيلها الحالية وحاول مجددًا."
          : "The trade changed while you were confirming. Review its current details and try again.",
        "The trade changed while you were confirming. Review its current details and try again."));
      }
      const { response, payload } = await fetchClientJson<{ error?: string; message?: string; request?: PurchaseRequest }>(`/api/alpha-exchange/purchase-requests/${request.id}/evidence`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          side,
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          fileData,
        }),
      }, 30_000);
      if (!response.ok) {
        throw new Error(readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر رفع الإثبات." : "Failed to upload evidence.", "Failed to upload evidence."), isAr, roomLocale));
      }
      if (!confirmsTradeRoomEvidence(request, payload.request, { id: expectedEvidenceId, side, mimeType: file.type, sizeBytes: file.size })) {
        throw new Error(roomText(roomLocale, isAr ? "تعذر تأكيد الرفع. تحقق من حالة الصفقة قبل المحاولة مجددًا." : "Could not confirm the upload. Check the trade status before retrying.", "Could not confirm the upload. Check the trade status before retrying."));
      }
      acceptEvidence(payload.request);
    } catch (error) {
      const refreshed = expectedEvidenceId ? await fetchRoom(true) : null;
      if (expectedEvidenceId && refreshed && confirmsTradeRoomEvidence(request, refreshed.request, { id: expectedEvidenceId, side, mimeType: file.type, sizeBytes: file.size })) {
        acceptEvidence(refreshed.request);
      } else {
        setActionError(localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر رفع الإثبات." : "Failed to upload evidence.", "Failed to upload evidence."), isAr, roomLocale));
      }
    } finally {
      finishRoomMutation(mutationKey);
      setEvidenceBusy(null);
      void fetchRoom(true);
    }
  }, [finishRoomMutation, actor.id, buyerEvidenceFile, confirmAction, fetchRoom, isAr, isConfirmedTradeCurrent, request, requestId, room, roomLocale, sellerEvidenceFile, setActionError, setStatusMessage, analytics]);

  const handlePrimaryAction = useCallback(async () => {
    if (!primaryAction || !request || primaryActionDisabledReason || actionInFlightRef.current || !isConfirmedTradeCurrent(request)) return;
    if (primaryAction.mode === "status" && primaryAction.command === "complete_trade"
      && canonicalizeTradeAmount(actualSoldAmount) !== canonicalizeTradeAmount(request.usdtAmount)) return;
    if (primaryRevealsBankDetails) {
      await handleRevealBankDetails();
      return;
    }
    if (primaryAction.mode === "status" && primaryAction.nextStatus === "payment_sent" && isCardlessAtmTrade && !hasPreparedCardlessDetails) {
      const parsed = parseCardlessWithdrawalDetails({ withdrawalCode: cardlessCode, verificationKind: cardlessVerificationKind, verificationValue: cardlessVerificationValue });
      if (!parsed.ok) {
        const inputId = parsed.field === "withdrawalCode" ? "cardless-withdrawal-code" : "cardless-verification-value";
        document.getElementById(inputId)?.focus();
        document.getElementById("cardless-withdrawal-details")?.scrollIntoView({ behavior: "smooth", block: "center" });
        setActionError(roomText(roomLocale, isAr ? "عبّئ خانتي بيانات السحب أولاً." : "Complete both withdrawal details first.", "Complete both withdrawal details first."));
        return;
      }
      if (requiresCardlessAmountConfirmation && request && !validateCardlessIlsAmount(cardlessIlsAmount, request.fiatAmount)) {
        document.getElementById("cardless-withdrawal-amount")?.focus();
        document.getElementById("cardless-withdrawal-details")?.scrollIntoView({ behavior: "smooth", block: "center" });
        setActionError(roomText(roomLocale, isAr ? `أدخل مبلغ الرمز الجديد وتأكد أنه يساوي ${request.fiatAmount} ILS.` : `Enter your new code's cash amount and check that it equals ILS ${request.fiatAmount}.`, "Enter your new code's cash amount and check that it equals ILS {0}.", [request.fiatAmount]));
        return;
      }
    }
    setActionError(null);
    if (primaryAction.mode === "upload") {
      const side = primaryAction.uploadSide;
      if (!side) return;
      const file = side === "buyer" ? buyerEvidenceFile : sellerEvidenceFile;
      if (!file) {
        const input = side === "buyer" ? buyerEvidenceInputRef.current : sellerEvidenceInputRef.current;
        input?.click();
        return;
      }
      await handleUploadEvidence(side);
      return;
    }
    if (isSeller && request?.feePolicyVersion === "buyer_seller_1pct_v1" && ["accepted", "funds_received"].includes(primaryAction.nextStatus ?? "")) {
      const receipt = primaryAction.nextStatus === "funds_received" ? tradePaymentReceiptConfirmation(roomLocale, request.currency, request.fiatAmount, true) : primaryAction.confirmationMessage ?? "";
      const message = `${receipt}\n${sellerFeeResponsibilityNotice(roomLocale)}`;
      if (!await confirmAction(message)) return;
    } else if (primaryAction.confirmationMessage && !await confirmAction(primaryAction.confirmationMessage)) return;
    await handleStatusUpdate(primaryAction);
  }, [actualSoldAmount, buyerEvidenceFile, cardlessCode, cardlessIlsAmount, cardlessVerificationKind, cardlessVerificationValue, confirmAction, hasPreparedCardlessDetails, requiresCardlessAmountConfirmation, handleStatusUpdate, handleUploadEvidence, handleRevealBankDetails, primaryRevealsBankDetails, isAr, isCardlessAtmTrade, primaryAction, primaryActionDisabledReason, sellerEvidenceFile, setActionError, isSeller, request, roomLocale, isConfirmedTradeCurrent]);

  const handleOpenDispute = useCallback(async () => {
    if (!request) return;
    const reason = disputeReason.trim();
    if (!reason) {
      setActionError(roomText(roomLocale, isAr ? "سبب النزاع مطلوب." : "Dispute reason is required.", "Dispute reason is required."));
      return;
    }
    const mutationKey = `${request.id}:dispute`;
    if (!acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return;
    analytics.action("dispute");
    setDisputeBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const { response, payload } = await fetchClientJson<{ error?: string; message?: string; dispute?: { id?: string; purchaseRequestId?: string; status?: string } }>("/api/alpha-exchange/disputes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purchaseRequestId: request.id,
          reason,
        }),
      }, 15_000);
      if (!response.ok) {
        throw new Error(readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر فتح النزاع." : "Failed to open dispute.", "Failed to open dispute."), isAr, roomLocale));
      }
      if (!payload.dispute?.id || payload.dispute.purchaseRequestId !== request.id || payload.dispute.status !== "open") {
        throw new Error(roomText(roomLocale, isAr ? "تعذر تأكيد فتح النزاع. تحقق من حالة الصفقة قبل المحاولة مجددًا." : "The dispute could not be confirmed. Check the trade status before trying again.", "The dispute could not be confirmed. Check the trade status before trying again."));
      }
      setDisputeReason("");
      setShowDisputeComposer(false);
      setStatusMessage(roomText(roomLocale, isAr ? "تم فتح النزاع وإبلاغ الإدارة." : "Dispute opened and admins were notified.", "Dispute opened and admins were notified."));
    } catch (error) {
      setActionError(localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر فتح النزاع." : "Failed to open dispute.", "Failed to open dispute."), isAr, roomLocale));
    } finally {
      finishRoomMutation(mutationKey);
      setDisputeBusy(false);
      void fetchRoom(true);
    }
  }, [finishRoomMutation, disputeReason, fetchRoom, isAr, request, setStatusMessage, setActionError, roomLocale, analytics]);

  const handleCancelTrade = useCallback(async () => {
    if (!request || (!canBuyerCancelTrade(request, actor.id) && !canSellerCancelTrade(request, actor.id)) || cancelBusy || room?.hasOpenDispute) return;
    const confirmation = request.status === "accepted"
      ? (roomText(roomLocale, isAr
          ? "ألغِ الصفقة فقط إذا لم يرسل أو يستلم أي طرف مالًا أو نقدًا أو USDT، ولم تتم مشاركة رمز سحب أو إثبات دفع. إذا بدأ التبادل، أكمل الصفقة أو افتح نزاعًا. هل تريد المتابعة؟"
          : "Cancel only if neither participant has sent or received money, cash or USDT, and no withdrawal code or payment evidence has been shared. If the exchange started, complete the trade or open a dispute. Continue?", "Cancel only if neither participant has sent or received money, cash or USDT, and no withdrawal code or payment evidence has been shared. If the exchange started, complete the trade or open a dispute. Continue?"))
      : (roomText(roomLocale, isAr ? "هل تريد إلغاء هذا الطلب قبل قبوله؟" : "Cancel this request before it is accepted?", "Cancel this request before it is accepted?"));
    if (!await confirmAction(confirmation) || !isConfirmedTradeCurrent(request)) return;
    const mutationKey = `${request.id}:cancel`;
    if (!acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return;
    analytics.action("cancel");
    setCancelBusy(true);
    setStatusMessage(null);
    try {
      const { response, payload } = await fetchClientJson<{ error?: string; request?: PurchaseRequest }>(`/api/alpha-exchange/purchase-requests/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "cancelled" }),
      }, 15_000);
      if (!response.ok) {
        setActionError(readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر إلغاء الطلب." : "Failed to cancel the request.", "Failed to cancel the request."), isAr, roomLocale));
        return;
      }
      if (payload.request?.id !== request.id || payload.request.status !== "cancelled") {
        throw new Error("Cancellation was not confirmed.");
      }
      publishTradeHeaderActivity(actor.id, toTradeHeaderActivity(payload.request));
      router.push("/usdt-exchange");
    } catch {
      setActionError(roomText(roomLocale, isAr ? "تعذر تأكيد الإلغاء. تحقق من حالة الصفقة قبل المحاولة مجددًا." : "Cancellation could not be confirmed. Check the trade status before trying again.", "Cancellation could not be confirmed. Check the trade status before trying again."));
    } finally {
      finishRoomMutation(mutationKey);
      setCancelBusy(false);
      void fetchRoom(true);
    }
  }, [finishRoomMutation, actor.id, cancelBusy, confirmAction, fetchRoom, isAr, isConfirmedTradeCurrent, request, room?.hasOpenDispute, router, setStatusMessage, setActionError, roomLocale, analytics]);

  const handleDeclineTrade = useCallback(async () => {
    if (!request || !canSellerDeclineTrade(request, actor.id) || actionBusy || room?.hasOpenDispute) return;
    const confirmed = await confirmAction(roomText(roomLocale, isAr
      ? "ارفض الطلب فقط إذا لم يتم تبادل أي أموال أو نقد أو USDT. رفض صفقة تمت فعليًا بهدف تجنب العمولة مخالفة خطيرة وقد يؤدي إلى تقييد حساب البائع أو إيقافه نهائيًا. هل تريد المتابعة؟"
      : "Decline only if no money, cash, or USDT has been exchanged. Declining a completed trade to avoid commission is a serious violation and may result in seller restrictions or permanent suspension. Continue?", "Decline only if no money, cash, or USDT has been exchanged. Declining a completed trade to avoid commission is a serious violation and may result in seller restrictions or permanent suspension. Continue?"));
    if (!confirmed) return;
    await handleStatusUpdate({
      label: roomText(roomLocale, isAr ? "رفض الطلب" : "Decline Request", "Decline Request"),
      successLabel: roomText(roomLocale, isAr ? "تم رفض الطلب" : "Request Declined", "Request Declined"),
      mode: "status",
      nextStatus: "declined",
    });
  }, [actionBusy, actor.id, confirmAction, handleStatusUpdate, isAr, request, room?.hasOpenDispute, roomLocale]);

  const handleManualCloseTrade = useCallback(async () => {
    if (!request || !canManuallyCloseTrade || manualCloseBusy || !isConfirmedTradeCurrent(request)) return;
    const reason = manualCloseReason.trim();
    const explanation = manualCloseExplanation.trim();
    if (!reason) {
      setActionError(roomText(roomLocale, isAr ? "سبب الإغلاق مطلوب." : "Close reason is required.", "Close reason is required."));
      return;
    }
    const mutationKey = `${request.id}:manual-close`;
    if (!acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return;
    analytics.action("cancel");
    setManualCloseBusy(true);
    setStatusMessage(null);
    setActionError(null);
    try {
      const { response, payload } = await fetchClientJson<{ error?: string; request?: PurchaseRequest }>(`/api/alpha-exchange/trade-room/${request.id}/close`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, explanation }),
      }, 15_000);
      if (!response.ok) {
        setActionError(readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر إغلاق الصفقة يدويًا." : "Failed to close trade manually.", "Failed to close trade manually."), isAr, roomLocale));
        return;
      }
      if (payload.request?.id !== request.id || payload.request.status !== "cancelled" || !payload.request.closedAt) {
        throw new Error("The trade closure was not confirmed.");
      }
      if (room) {
        const nextRoom = applyRequestToRoom(room, payload.request);
        roomRef.current = nextRoom;
        setRoom(nextRoom);
        writeTradeRoomCache(requestId, actor.id, nextRoom);
      }
      setShowManualCloseComposer(false);
      setManualCloseReason("");
      setManualCloseExplanation("");
      setStatusMessage(roomText(roomLocale, isAr ? "تم إغلاق الصفقة يدويًا." : "Trade closed manually.", "Trade closed manually."));
    } catch {
      setActionError(roomText(roomLocale, isAr ? "تعذر إغلاق الصفقة يدويًا." : "Failed to close trade manually.", "Failed to close trade manually."));
    } finally {
      finishRoomMutation(mutationKey);
      setManualCloseBusy(false);
      void fetchRoom(true);
    }
  }, [finishRoomMutation, actor.id, canManuallyCloseTrade, fetchRoom, isAr, isConfirmedTradeCurrent, manualCloseBusy, manualCloseExplanation, manualCloseReason, request, requestId, room, setStatusMessage, setActionError, roomLocale, analytics]);

  const handleSubmitBuyerReview = useCallback(async () => {
    if (actionBusy || Boolean(actionInFlightRef.current)) {
      logReviewDiagnostic("validation-failed", { reason: "trade-status-update-in-flight" });
      setStatusMessage(
        roomText(roomLocale, isAr
          ? "يتم الآن تثبيت حالة الصفقة. انتظر لحظة ثم أعد الإرسال."
          : "Trade confirmation is still syncing. Please wait a moment, then submit your review.", "Trade confirmation is still syncing. Please wait a moment, then submit your review."),
      );
      return;
    }
    const currentRequest = roomRef.current?.request ?? request;
    logReviewDiagnostic("validation-started", { hasRequest: Boolean(currentRequest), rating: reviewRating, commentLength: reviewComment.trim().length });
    if (!currentRequest) {
      logReviewDiagnostic("validation-failed", { reason: "missing-request" });
      setStatusMessage(roomText(roomLocale, isAr ? "جاري مزامنة الصفقة. حاول مرة أخرى خلال لحظة." : "Trade data is syncing. Please try again in a moment.", "Trade data is syncing. Please try again in a moment."));
      return;
    }
    const trimmedComment = reviewComment.trim();
    if (!trimmedComment) {
      logReviewDiagnostic("validation-failed", { reason: "empty-comment" });
      setReviewCommentError(roomText(roomLocale, isAr ? "يرجى كتابة تقييم قبل الإرسال." : "Please enter a review before submitting.", "Please enter a review before submitting."));
      setStatusMessage(roomText(roomLocale, isAr ? "يرجى كتابة تعليق قبل إرسال التقييم." : "Please add feedback before submitting rating.", "Please add feedback before submitting rating."));
      reviewCommentInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      reviewCommentInputRef.current?.focus();
      return;
    }
    setReviewCommentError(null);
    if (reviewSubmitInFlightRef.current) {
      logReviewDiagnostic("validation-failed", { reason: "submit-already-in-flight" });
      setStatusMessage(roomText(roomLocale, isAr ? "جاري إرسال التقييم بالفعل..." : "Review submission is already in progress...", "Review submission is already in progress..."));
      return;
    }
    logReviewDiagnostic("validation-passed", { rating: reviewRating, commentLength: trimmedComment.length });

    reviewSubmitInFlightRef.current = true;
    setReviewBusy(true);
    setStatusMessage(roomText(roomLocale, isAr ? "جاري إرسال التقييم..." : "Submitting rating...", "Submitting rating..."));
    try {
      const requestUrl = `/api/alpha-exchange/purchase-requests/${currentRequest.id}/review`;
      const diagnosticId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      logReviewDiagnostic("api-request-started", { endpoint: requestUrl, diagnosticId });
      const requestPromise = postTradeReview({
        requestId: currentRequest.id,
        rating: reviewRating,
        comment: trimmedComment,
        diagnosticId,
        mode: currentRequest.sellerId === actor.id ? "seller_buyer_review" : "buyer_review",
      });
      logReviewDiagnostic("api-request-dispatched", { endpoint: requestUrl, diagnosticId });
      const { response, payload } = await requestPromise;
      logReviewDiagnostic("api-response-received", { status: response.status, ok: response.ok });
      if (!response.ok) {
        throw new Error(response.status >= 500
          ? (roomText(roomLocale, isAr ? "تعذر تأكيد حفظ التقييم الآن. تعليقك محفوظ هنا؛ حاول الإرسال مجددًا." : "Could not confirm your review was saved. Your feedback is kept here; please submit again.", "Could not confirm your review was saved. Your feedback is kept here; please submit again."))
          : readApiErrorFallback(payload, roomText(roomLocale, isAr ? "تعذر إرسال التقييم." : "Failed to submit review.", "Failed to submit review."), isAr, roomLocale));
      }
      if (currentRequest.sellerId === actor.id) {
        const savedReview = payload.sellerBuyerReview;
        if (!savedReview || savedReview.reviewerUserId !== actor.id
          || savedReview.rating !== reviewRating || savedReview.comment !== trimmedComment
          || typeof savedReview.createdAt !== "string" || !Number.isFinite(Date.parse(savedReview.createdAt))) {
          throw new Error(roomText(roomLocale, isAr ? "تعذر تأكيد حفظ التقييم." : "Could not confirm your review was saved.", "Could not confirm your review was saved."));
        }
        const latestRoom = roomRef.current;
        if (latestRoom?.request.id === currentRequest.id) {
          const nextRoom = applyRequestToRoom(latestRoom, { ...latestRoom.request, sellerBuyerReview: savedReview, updatedAt: savedReview.createdAt });
          roomRef.current = nextRoom;
          setRoom(nextRoom);
          writeTradeRoomCache(currentRequest.id, actor.id, nextRoom);
        }
        setReviewComment("");
        setStatusMessage(roomText(roomLocale, isAr ? "تم حفظ تقييم المشتري." : "Buyer review saved.", "Buyer review saved."));
        return;
      }
      if (!payload.review || payload.review.buyerId !== actor.id
        || payload.review.tradeId !== (currentRequest.tradeId ?? currentRequest.id)
        || payload.review.sellerId !== currentRequest.sellerId
        || payload.review.rating !== reviewRating || payload.review.comment !== trimmedComment
        || typeof payload.review.createdAt !== "string" || !Number.isFinite(Date.parse(payload.review.createdAt))
        || typeof payload.review.updatedAt !== "string" || !Number.isFinite(Date.parse(payload.review.updatedAt))) {
        throw new Error(roomText(roomLocale, isAr ? "تعذر تأكيد حفظ التقييم. حاول الإرسال مجددًا." : "Could not confirm your review was saved. Please submit again.", "Could not confirm your review was saved. Please submit again."));
      }
      logReviewDiagnostic("success-handler-executed", { status: response.status });
      // The committed review is authoritative. A slow secondary room refresh
      // must not leave the buyer stuck behind a review form after a successful save.
      const latestRoom = roomRef.current;
      if (latestRoom?.request.id === currentRequest.id) {
        const savedReview = payload.review;
        const nextRoom = applyRequestToRoom(latestRoom, {
          ...latestRoom.request,
          buyerReview: {
            reviewerUserId: savedReview.buyerId,
            rating: savedReview.rating,
            comment: savedReview.comment,
            createdAt: savedReview.createdAt,
            hidden: savedReview.hidden,
          },
          updatedAt: savedReview.updatedAt,
        });
        roomRef.current = nextRoom;
        setRoom(nextRoom);
        writeTradeRoomCache(currentRequest.id, actor.id, nextRoom);
      }
      setReviewComment("");
      setReviewDeferred(false);
      if (payload.sellerProgress?.promoted) {
        const previous = payload.sellerProgress.previousRank ?? "previous";
        const current = payload.sellerProgress.newRank ?? "current";
        setStatusMessage(
          roomText(roomLocale, isAr
            ? `تم إرسال التقييم. 🎉 ترقية البائع من ${previous} إلى ${current}.`
            : `Feedback submitted. 🎉 Seller promoted from ${previous} to ${current}.`, "Feedback submitted. 🎉 Seller promoted from {0} to {1}.", [previous, current]),
        );
      } else {
        setStatusMessage(roomText(roomLocale, isAr ? "تم إرسال تقييم البائع." : "Seller rating submitted.", "Seller rating submitted."));
      }
      startBuyerCompletionSuccessFlow();
    } catch (error) {
      logReviewDiagnostic("error-handler-executed", { error: error instanceof Error ? error.message : "unknown-error" });
      const message = error instanceof TradeReviewTimeoutError
        ? (roomText(roomLocale, isAr ? "استغرق تأكيد التقييم وقتًا طويلًا. تعليقك محفوظ هنا؛ حاول الإرسال مجددًا." : "Review confirmation took too long. Your feedback is kept here; please submit again.", "Review confirmation took too long. Your feedback is kept here; please submit again."))
        : localizedCaughtError(error, roomText(roomLocale, isAr ? "تعذر إرسال التقييم." : "Failed to submit review.", "Failed to submit review."), isAr, roomLocale);
      setReviewCommentError(message);
      setStatusMessage(message);
    } finally {
      reviewSubmitInFlightRef.current = false;
      setReviewBusy(false);
    }
  }, [actionBusy, actor.id, isAr, logReviewDiagnostic, request, reviewComment, reviewRating, setReviewCommentError, setStatusMessage, startBuyerCompletionSuccessFlow, roomLocale]);

  const handleReviewFormSubmit = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    logReviewDiagnostic("form-onsubmit-executed");
    void handleSubmitBuyerReview();
  }, [handleSubmitBuyerReview, logReviewDiagnostic]);

  const chatMessageSignature = useMemo(() => (room?.messages ?? [])
    .map((message) => [message.id, message.createdAt, message.deliveredAt ?? "", message.seenAt ?? "", message.deletedAt ?? ""].join("~"))
    .join("^"), [room?.messages]);

  const handleChatScroll = useCallback(() => {
    const chatContainer = chatScrollRef.current;
    if (!chatContainer) return;
    const isNearBottom = isTradeRoomChatNearBottom(
      chatContainer.scrollHeight,
      chatContainer.scrollTop,
      chatContainer.clientHeight,
    );
    chatScrollExtentRef.current = chatContainer.scrollHeight - chatContainer.clientHeight;
    if (isNearBottom) setHasUnreadChatMessages(false);
  }, []);

  useLayoutEffect(() => {
    const chatContainer = chatScrollRef.current;
    const messages = room?.messages ?? [];
    const knownMessageIds = knownChatMessageIdsRef.current;
    const hasNewCounterpartyMessage = messages.some((message) => (
      !knownMessageIds.has(message.id)
      && !message.id.startsWith("optimistic-")
      && (message.kind === "system" || message.senderUserId !== actor.id)
    ));
    const initialized = chatMessagesInitializedRef.current;
    knownChatMessageIdsRef.current = new Set(messages.map((message) => message.id));
    chatMessagesInitializedRef.current = true;

    if (!chatContainer) return;
    // A stream update may render before the browser delivers a scroll event.
    // Use the live position against the previous content's extent, so reading
    // stays put while a large incoming message still follows a prior bottom.
    const previousExtent = chatScrollExtentRef.current;
    const wasNearBottom = previousExtent === null || previousExtent - chatContainer.scrollTop <= 80;
    const shouldFollow = shouldAutoScrollTradeRoomChat(wasNearBottom, forceChatScrollRef.current);
    chatScrollExtentRef.current = chatContainer.scrollHeight - chatContainer.clientHeight;
    if (shouldFollow) {
      chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: "auto" });
      forceChatScrollRef.current = false;
      setHasUnreadChatMessages(false);
      return;
    }
    if (shouldShowTradeRoomNewMessageIndicator({
      initialized,
      wasNearBottom,
      hasNewCounterpartyMessage,
    })) {
      setHasUnreadChatMessages(true);
    }
  }, [actor.id, chatMessageSignature, room?.messages]);

  const handleRevealNewChatMessages = useCallback(() => {
    const chatContainer = chatScrollRef.current;
    if (chatContainer) {
      // Finish this explicit reveal before a concurrent update changes the
      // bottom; subsequent manual scrolling must still take priority.
      chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: "auto" });
      chatScrollExtentRef.current = chatContainer.scrollHeight - chatContainer.clientHeight;
    }
    setHasUnreadChatMessages(false);
  }, []);

  const isActorBuyer = request?.buyerId === actor.id;
  const actorSide: "buyer" | "seller" = isActorBuyer ? "buyer" : "seller";

  const handleChatDraftChange = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setChatDraft(event.target.value);
    if (chatErrorMessage) setChatErrorMessage(null);
  }, [chatErrorMessage, setChatErrorMessage]);

  // Mobile keyboards shrink the visual viewport without always resizing the layout.
  // Only correct a covered composer, and only while this input has focus.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport?.addEventListener) return;
    const keepInputVisible = () => {
      const field = chatInputRef.current;
      if (!field || document.activeElement !== field || viewport.scale !== 1) return;
      const bottom = viewport.offsetTop + viewport.height;
      const nav = document.querySelector<HTMLElement>('[data-testid="trade-room-mobile-navigation"]')?.getBoundingClientRect();
      const available = nav?.height ? Math.min(bottom, nav.top) : bottom;
      const rect = field.getBoundingClientRect();
      const delta = Math.min(rect.top - viewport.offsetTop - 8, rect.bottom + 64 - available);
      if (delta > 0) window.scrollBy({ top: delta, behavior: "instant" });
    };
    viewport.addEventListener("resize", keepInputVisible);
    return () => viewport.removeEventListener("resize", keepInputVisible);
  }, []);

  function updateWalletDraft(value: string) {
    setChatDraft(value);
    setChatNotice(null);
    setChatErrorMessage(null);
    chatInputRef.current?.focus();
  }

  // Avoid reformatting the full transcript on every keystroke or countdown tick.
  const chatBubbles = useMemo(() => {
    if (!room || !request || showSuccessScreen) return null;
    return room.messages.length ? (
      room.messages.map((message) => {
        const ownMessage = message.senderUserId === actor.id;
        const messageBody = message.credentialKind === "cardless_code"
          ? localizeCardlessWithdrawalMessage(message.message, roomLocale)
          : message.location ? (isAr ? "تمت مشاركة نقطة اللقاء." : TRADE_LOCATION_MESSAGE) : message.message || (roomText(roomLocale, isAr ? "صورة مرفقة" : "Image attachment", "Image attachment"));
        const wallet = message.kind === "user" && !message.deletedAt && !message.credentialKind && !message.location
          ? readChatWallet(messageBody, request.network) : null;
        const sharedWallet = isFaceToFaceTrade || wallet?.network === request.network ? wallet : null;
        const localizedSystemMessage = message.kind === "system"
          ? localizeTradeRoomSystemMessage(messageBody, roomLocale)
          : null;
        return (
          <div
            key={message.id}
            className={`alpha-chat-bubble min-w-0 rounded-xl px-2.5 py-2 text-sm shadow-sm [overflow-wrap:anywhere] ${
              message.kind === "system"
                ? "mx-auto border border-[#6CAEFF]/20 bg-[#6CAEFF]/[0.07] text-[#D1D5DB]"
                : message.senderRole === "owner"
                  ? "max-w-[94%] border border-red-400/50 bg-red-950/40 text-red-100"
                : ownMessage
                  ? "ms-auto w-fit max-w-[94%] border border-[#C9A227]/40 bg-[#C9A227]/15 text-white"
                  : "w-fit max-w-[94%] border border-white/10 bg-black/40 text-[#E5E7EB]"
            }`}
          >
            <div className="flex items-start gap-2">
              {message.kind === "system" ? <BellRing className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#93C5FD]" aria-hidden="true" /> : null}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-2">
                  <TradeChatMessageLabel message={message} context={room} actorId={actor.id} locale={locale} canViewPrivateIdentity={room.canViewPrivateIdentity === true} />
                  <time dateTime={message.createdAt} className="shrink-0 text-[11px] tabular-nums text-[#9CA3AF]">{new Date(message.createdAt).toLocaleTimeString(dateLocale, { hour: "2-digit", minute: "2-digit" })}</time>
                </div>
                {localizedSystemMessage && !localizedSystemMessage.matched ? <p className="mb-1 text-xs text-[#9CA3AF]">{roomText(roomLocale, isAr ? "نص السجل الأصلي" : "Original recorded message", "Original recorded message")}</p> : null}
                {sharedWallet ? <TradeChatWalletCard wallet={sharedWallet} settlement={request.network} isAr={isAr} messageId={message.id} /> : <div
                  data-trade-message-id={message.id}
                  lang={localizedSystemMessage?.matched ? roomLocale : undefined}
                  dir={localizedSystemMessage?.dir ?? "auto"}
                  className={`trade-chat-text whitespace-pre-wrap break-words ${message.kind === "system" && /commission|عمول/i.test(messageBody) ? "commission-notice" : ""}`}
                >
                  {message.credentialKind === "cardless_code"
                    ? request.status === "payment_sent" && (isSeller || isActorBuyer)
                      ? isSeller && guidance?.block === null
                        ? <button type="button" className="min-h-11 text-start text-[#F5D77B] underline underline-offset-4" onClick={() => actionRequiredRef.current && revealTradeRoomDeepLinkTarget(actionRequiredRef.current)}>{roomText(roomLocale, isAr ? "تفاصيل السحب المرسلة" : "Submitted withdrawal details", "Submitted withdrawal details")} →</button>
                        : <ProtectedWithdrawalDetails message={message.message} />
                      : localizeCardlessWithdrawalMessage("Cardless withdrawal details hidden at this stage", roomLocale)
                    : localizedSystemMessage
                    ? localizedSystemMessage.segments.map((segment, index) => (
                        segment.isolate
                          ? <bdi key={`${message.id}-segment-${index}`} dir="auto">{currencyText(segment.value)}</bdi>
                          : <span key={`${message.id}-segment-${index}`}>{currencyText(segment.value)}</span>
                      ))
                    : currencyText(messageBody)}
                </div>}
                {message.location && !message.deletedAt ? <TradeLocationCard location={message.location} isAr={isAr} /> : null}
                {message.imageUrl ? (
                  <a href={message.imageUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block overflow-hidden rounded-xl border border-white/10">
                    <Image src={message.imageUrl} alt={message.imageName ?? "chat attachment"} width={640} height={480} className="h-auto w-full object-cover" />
                  </a>
                ) : null}
                {message.kind === "user" ? <div className="mt-1 flex justify-end text-[11px] text-[#9CA3AF]">
                  <TradeChatMessageStatus message={message} parties={request} locale={locale} />
                </div> : null}
              </div>
            </div>
          </div>
        );
      })
    ) : (
      <p className="text-sm text-[#9CA3AF]">{roomText(roomLocale, isAr ? "لا توجد رسائل بعد." : "No messages yet.", "No messages yet.")}</p>
    );
  }, [room, request, showSuccessScreen, actor.id, roomLocale, isAr, dateLocale, isFaceToFaceTrade, locale, isSeller, isActorBuyer, guidance?.block]);

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[#050505] px-4 py-6 text-white md:px-6">
        <div className="mx-auto flex max-w-7xl flex-col gap-4">
          <div className="animate-pulse rounded-2xl border border-white/10 bg-black/30 p-6">
            <div className="h-4 w-32 rounded bg-white/10" />
            <div className="mt-3 h-8 w-60 rounded bg-white/10" />
            <div className="mt-4 h-3 w-72 rounded bg-white/10" />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div className="space-y-4 rounded-2xl border border-white/10 bg-black/25 p-4">
              <div className="h-5 w-36 rounded bg-white/10" />
              <div className="h-24 rounded-xl bg-white/5" />
              <div className="h-12 rounded-xl bg-white/5" />
            </div>
            <div className="space-y-4 rounded-2xl border border-white/10 bg-black/25 p-4">
              <div className="h-5 w-24 rounded bg-white/10" />
              <div className="h-44 rounded-xl bg-white/5" />
            </div>
          </div>
          <p className="text-sm text-[#D1D5DB]">{roomText(roomLocale, isAr ? "جاري تحميل غرفة الصفقة..." : "Loading trade room...", "Loading trade room...")}</p>
        </div>
      </main>
    );
  }

  if (!room || !request) {
    return (
      <main className="min-h-screen bg-[#050505] px-4 py-6 text-white md:px-6">
        <div className="mx-auto max-w-4xl rounded-2xl border border-red-500/25 bg-red-500/10 p-6">
          <h1 className="text-lg font-semibold">{roomText(roomLocale, isAr ? "تعذر فتح غرفة الصفقة" : "Unable to open Trade Room", "Unable to open Trade Room")}</h1>
          <p className="mt-2 text-sm text-[#FCA5A5]">{currencyText(errorMessage ?? (roomText(roomLocale, isAr ? "الصفقة غير متاحة أو ليس لديك صلاحية الوصول." : "Trade was not found or you do not have access.", "Trade was not found or you do not have access.")))}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="exchange" type="button" onClick={() => void fetchRoom()}>
              {roomText(roomLocale, isAr ? "إعادة المحاولة" : "Retry", "Retry")}
            </Button>
            <Button type="button" variant="exchange-secondary" onClick={() => router.push("/usdt-exchange")}>
              {roomText(roomLocale, isAr ? "العودة إلى السوق" : "Back to Exchange", "Back to Exchange")}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const actionFeedback = (statusMessage || actionError || actionNotice) ? (
    <div ref={actionFeedbackRef} tabIndex={-1} data-testid="trade-action-feedback" className="space-y-2 outline-none">
        {statusMessage && !reviewCommentError ? (
          <ActionFeedback autoReveal={false} revealKey={statusMessageFeedbackKey} id="trade-action-result" tabIndex={-1} role="status" aria-live="polite" className="rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-[#D1D5DB]">
            <div className="flex items-center gap-2">
              {reviewCommentError ? <AlertTriangle className="h-4 w-4 text-red-300" />
                : reviewBusy ? <LoaderCircle className="h-4 w-4 animate-spin" />
                  : <CheckCircle2 className="h-4 w-4 text-emerald-300" />}
              <span>{currencyText(statusMessage)}</span>
            </div>
          </ActionFeedback>
        ) : null}

        {actionNotice ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <div className="flex items-center gap-2">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              <span>{currencyText(actionNotice)}</span>
            </div>
          </div>
        ) : null}

        {actionError ? (
          <ActionFeedback autoReveal={false} revealKey={actionErrorFeedbackKey} role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              <span>{currencyText(actionError)}</span>
            </div>
          </ActionFeedback>
        ) : null}

    </div>
  ) : null;

  const tradeMutationBusy = actionBusy || cancelBusy || manualCloseBusy || disputeBusy || bankDetailsBusy || Boolean(evidenceBusy) || adjustingAmount;
  const proposedSummaryTerms = hasPendingTradeTerms ? request.termsProposal
    : canShowTradeTerms && termsDraftPreview?.requestId === request.id && termsDraftPreview.updatedAt === request.updatedAt
      ? termsDraftPreview.terms : null;
  const summaryTerms = proposedSummaryTerms ?? request;
  const tradeTerms = (
    <TradeTermsPanel key={request.id} request={request} liveListingPrice={room.listing?.price} actorId={actor.id} isAr={isAr} disabled={tradeMutationBusy || room.hasOpenDispute || guidance?.blocksTerms}
                  minimumTrade={room.listing?.minimumTrade} maximumCounterUsdt={maximumTrade} sellerCapacityIssue={sellerCapacityIssue}
                  onPreviewChange={setTermsDraftPreview}
                  onBusyChange={(busy) => {
                    const mutationKey = `${request.id}:trade-terms`;
                    if (busy && !acquireTradeRoomMutation(actionInFlightRef, mutationKey)) return false;
                    if (busy) analytics.action("terms");
                    if (!busy) finishRoomMutation(mutationKey);
                    setAdjustingAmount(busy);
                    return true;
                  }}
                  onRefreshed={(updated) => { if (!roomRef.current || roomRef.current.request.id !== updated.id) return; const nextRoom = applyRequestToRoom(roomRef.current, updated); roomRef.current = nextRoom; setRoom(nextRoom); writeTradeRoomCache(requestId, actor.id, nextRoom); }}
                  onUpdated={(updated) => { if (!roomRef.current || roomRef.current.request.id !== updated.id) return; const nextRoom = applyRequestToRoom(roomRef.current, updated); roomRef.current = nextRoom; setRoom(nextRoom); writeTradeRoomCache(requestId, actor.id, nextRoom); setStatusMessage(roomText(roomLocale, isAr ? "تم تحديث شروط الصفقة بنجاح." : "Trade terms updated successfully.", "Trade terms updated successfully.")); }} />
  );

  const guidedStep = guidance ? getTradeRoomNextStep({ guidance, locale: roomLocale, bankDetailsRevealed: Boolean(bankDetails), hasPreparedCardlessDetails, sellerEvidenceRequired, sellerEvidencePresent: Boolean(request.sellerEvidence) }) : null;
  const showCurrentReceipt = isSeller && canShowBuyerReceipt && request.status === "payment_sent" && guidance?.block === null;

  const tradeDetails = (
            <details id="trade-support-controls" tabIndex={-1} data-testid="trade-details" className="scroll-mt-24 rounded-xl border border-white/10 bg-black/20 px-3 sm:col-span-2">
              <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">{roomText(roomLocale, isAr ? "تفاصيل الصفقة والأمان" : "Trade details and safety", "Trade details and safety")}<ChevronDown className="ms-auto h-4 w-4" aria-hidden="true" /></summary>
              <div className="space-y-3 pb-3 text-sm text-[#D1D5DB]">
            {summaryTerms.pricePerUsdt ? <TradeFinancialBreakdown terms={{ ...request, ...summaryTerms, pricePerUsdt: summaryTerms.pricePerUsdt }} currency={request.currency} isAr={isAr} seller={isSeller} /> : null}
                <p>{isSeller ? (roomText(roomLocale, isAr ? "المشتري" : "Buyer", "Buyer")) : (roomText(roomLocale, isAr ? "البائع" : "Seller", "Seller"))}: <span className="text-white">{currencyText(counterpartName)}</span></p>
                <p>{roomText(roomLocale, isAr ? "حسابك" : "Your account", "Your account")}: {currencyText(publicAccountName(actor))}</p>
                <p>{roomText(roomLocale, isAr ? "طريقة الدفع" : "Payment Method", "Payment Method")}: {currencyText(requestPaymentMethodLabel)}</p>
                <p>{currencyText(proposedSummaryTerms ? (roomText(roomLocale, isAr ? "السعر المقترح لكل USDT" : "Proposed price per USDT", "Proposed price per USDT")) : (roomText(roomLocale, isAr ? "السعر لكل USDT" : "Price per USDT", "Price per USDT")))}: <bdi dir="ltr">{currencyText(`${request.currency} ${(toNumber(summaryTerms.pricePerUsdt) || (toNumber(summaryTerms.fiatAmount) / Math.max(1, toNumber(summaryTerms.usdtAmount)))).toFixed(2)}`)} / <span className="currency-money currency-usdt">USDT</span></bdi></p>
                {request.bankName && !isCardlessAtmTrade ? <p>{isCardlessAtmTrade ? (roomText(roomLocale, isAr ? "بنك السحب" : "Withdrawal bank", "Withdrawal bank")) : (roomText(roomLocale, isAr ? "البنوك المعتمدة" : "Supported Banks", "Supported Banks"))}: <bdi dir="auto">{currencyText(requestBankNamesLabel)}</bdi></p> : null}
                {request.closedAt ? <p className="text-red-300">{isHistoricalCompletion ? (roomText(roomLocale, isAr ? "سبب الإغلاق السابق" : "Earlier close reason", "Earlier close reason")) : (roomText(roomLocale, isAr ? "سبب إغلاق الصفقة" : "Close reason", "Close reason"))}: {currencyText(request.closeReason ?? (roomText(roomLocale, isAr ? "غير محدد" : "Not specified", "Not specified")))}</p> : null}
                {!correctedReceipt && request.feePolicyVersion === "buyer_seller_1pct_v1" ? <div className="commission-notice-panel rounded-xl border p-3 text-sm">
                  <p className="commission-notice">{currencyText(isSeller
                    ? sellerFeeResponsibilityNotice(roomLocale)
                    : canInstructBuyerPayment ? roomText(roomLocale, isAr ? "ادفع الإجمالي الظاهر للبائع. يشمل عمولتك 1%؛ وتستلم كامل كمية USDT." : "Pay the displayed total to the seller. Your 1% fee is included; you receive the full USDT amount.", "Pay the displayed total to the seller. Your 1% fee is included; you receive the full USDT amount.") : roomText(roomLocale, isAr ? "يشمل عمولة المشتري 1%. هذا إجمالي الصفقة المحفوظ، وليس طلب دفع جديد." : "Buyer’s 1% fee included. This is the saved trade total, not a new payment request.", "Buyer’s 1% fee included. This is the saved trade total, not a new payment request."))}</p>
                </div> : null}
                {(isSeller || isActorBuyer) && ["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"].includes(request.status) ? (
                  <div data-testid="trade-cancel-action" className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
                    <Button type="button" variant="exchange-secondary" className="min-h-11 w-full"
                      disabled={(!canBuyerCancelTrade(request, actor.id) && !canSellerCancelTrade(request, actor.id)) || room.hasOpenDispute || tradeMutationBusy || guidance?.blocksTerms}
                      aria-describedby="trade-cancel-help"
                      onClick={() => void (isSeller && request.status === "pending" ? handleDeclineTrade() : handleCancelTrade())}>
                      {cancelBusy ? (roomText(roomLocale, isAr ? "جاري الإلغاء..." : "Cancelling...", "Cancelling...")) : (roomText(roomLocale, isAr ? "إلغاء الصفقة" : "Cancel Trade", "Cancel Trade"))}
                    </Button>
                    <p id="trade-cancel-help" className="text-xs text-[#9CA3AF]">
                      {moneyText(room.hasOpenDispute
                        ? (roomText(roomLocale, isAr ? "الإلغاء مقفل أثناء مراجعة النزاع." : "Cancellation is locked while the dispute is under review.", "Cancellation is locked while the dispute is under review."))
                        : canBuyerCancelTrade(request, actor.id) || canSellerCancelTrade(request, actor.id)
                          ? request.status === "pending"
                            ? (roomText(roomLocale, isAr ? "يمكن إلغاء الطلب قبل القبول ما دام لم يتم تبادل مال أو نقد أو USDT." : "Cancel this pending request only if no money, cash or USDT has been exchanged.", "Cancel this pending request only if no money, cash or USDT has been exchanged."))
                            : (roomText(roomLocale, isAr ? "الإلغاء متاح قبل بدء الدفع. بعد إظهار تفاصيل البنك يمكن للبائع فقط إلغاء الصفقة غير المدفوعة." : "Cancel only before payment starts. After bank details are revealed, only the seller can cancel the unpaid trade.", "Cancel only before payment starts. After bank details are revealed, only the seller can cancel the unpaid trade."))
                          : !isSeller && canSellerCancelTrade(request, request.sellerId)
                            ? (roomText(roomLocale, isAr ? "تم إظهار تفاصيل البنك. يمكن للبائع فقط إلغاء الصفقة قبل بدء الدفع. تواصل مع المالك إذا احتجت مساعدة." : "Bank details have been revealed. Only the seller can cancel before payment starts. Contact the owner if you need help.", "Bank details have been revealed. Only the seller can cancel before payment starts. Contact the owner if you need help."))
                            : (roomText(roomLocale, isAr ? "الإلغاء مقفل للمشتري والبائع بعد بدء الدفع أو مشاركة تفاصيل السحب. تواصل مع المالك لمراجعة الصفقة." : "Cancellation is locked for buyers and sellers after payment starts or withdrawal details are shared. Contact the owner to review the trade.", "Cancellation is locked for buyers and sellers after payment starts or withdrawal details are shared. Contact the owner to review the trade.")))}
                    </p>
                  </div>
                ) : null}

                {isSeller && request.status !== "pending" && !hasPendingTradeTerms ? tradeTerms : null}
                <UserSafetyActions context="trade" locale={locale} targetUserId={isSeller ? request.buyerId : request.sellerId} viewerSignedIn />
              </div>
            </details>
  );

  return (
    <main lang={roomLocale} dir={roomLocale === "en" ? "ltr" : "rtl"} data-complete={showSuccessScreen ? "true" : undefined} className={`alpha-trade-room bg-[#050505] px-3 py-3 text-white [&_input]:text-base [&_textarea]:text-base [&_select]:text-base [&_select]:min-h-11 md:px-5 md:py-4 ${!showSuccessScreen ? "pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-4" : ""}`}>
      {actionDialog}
      <div className="mx-auto flex max-w-[1180px] flex-col gap-3">
        <header id="trade-summary" tabIndex={-1} data-testid="trade-room-summary" className="scroll-mt-24 grid gap-2 rounded-xl border border-emerald-400/25 bg-gradient-to-br from-emerald-950/35 to-[#0E0E0E] p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] sm:gap-x-4">
          <div className="min-w-0 space-y-1">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
            <h1 className="min-w-0 text-sm font-semibold leading-5 sm:text-lg">{roomText(roomLocale, isAr ? "الصفقة" : "Trade", "Trade")} <bdi dir="ltr">{currencyText(formatTradeId(request.displayNumber, request.tradeId ?? request.id))}</bdi></h1>
            {languageControl}
            {!showSuccessScreen ? <Button type="button" variant="exchange-secondary" size="sm" className="min-h-11 px-2" onClick={() => chatSectionRef.current && revealTradeRoomDeepLinkTarget(chatSectionRef.current)}><MessageCircle className="h-4 w-4" />{roomText(roomLocale, isAr ? "الدردشة" : "Chat", "Chat")}</Button> : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <p><bdi dir="ltr" className="font-semibold text-white">{currencyText(`${toNumber(summaryTerms.usdtAmount).toLocaleString("en-US", { maximumFractionDigits: 6 })} USDT`)}</bdi></p>
            <p className="text-xs text-[#9CA3AF]"><span className="sr-only">{roomText(roomLocale, isAr ? "حالة الاتصال" : "Live updates", "Live updates")}: </span><span className={streamConnected ? "text-emerald-300" : "text-amber-300"}>{streamConnected ? (roomText(roomLocale, isAr ? "متصل" : "Connected", "Connected")) : (roomText(roomLocale, isAr ? "إعادة الاتصال..." : "Reconnecting...", "Reconnecting..."))}</span></p>
          </div>
          {/[1-9]/.test((summaryTerms.usdtAmount.split(".")[1] ?? "").slice(2)) ? <p className="text-xs text-[#D1D5DB]">
            {roomText(roomLocale, isAr ? "كمية USDT الدقيقة" : "Exact USDT amount", "Exact USDT amount")}: <bdi data-testid="trade-room-exact-usdt" dir="ltr" className="select-all font-medium text-emerald-300">{formatMoneyNumber(summaryTerms.usdtAmount)} USDT</bdi>
          </p> : null}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#D1D5DB]"><span>{requestPaymentMethodLabel}</span><span aria-hidden="true">·</span><bdi dir="ltr">{request.network}</bdi></p>
          {isCardlessAtmTrade ? (
            <p className="break-words text-sm text-[#D1D5DB]">
              {roomText(roomLocale, isAr ? "بنك السحب" : "Withdrawal bank", "Withdrawal bank")}: <bdi dir="auto" className="font-semibold text-white">{requestBankNamesLabel || (roomText(roomLocale, isAr ? "غير محدد" : "Not specified", "Not specified"))}</bdi>
            </p>
          ) : null}
          </div>
          <div data-testid="inclusive-payment-total" className="min-w-0 space-y-1 text-sm sm:border-s sm:border-white/10 sm:ps-3">
            <p>{currencyText(proposedSummaryTerms
              ? hasPendingTradeTerms ? (roomText(roomLocale, isAr ? "الإجمالي المقترح — بانتظار موافقة المشتري" : "Proposed total — awaiting buyer approval", "Proposed total — awaiting buyer approval")) : (roomText(roomLocale, isAr ? "معاينة الإجمالي — لم يُرسل بعد" : "Draft total — not sent yet", "Draft total — not sent yet"))
              : isHistoricalCompletion ? (roomText(roomLocale, isAr ? "المبلغ المحسوب وفق السعر المحفوظ" : "Amount calculated from the saved quote", "Amount calculated from the saved quote"))
              : request.status === "pending" ? (roomText(roomLocale, isAr ? "إجمالي الطلب الحالي — بانتظار القبول" : "Current request total — awaiting acceptance", "Current request total — awaiting acceptance"))
              : canInstructBuyerPayment ? (roomText(roomLocale, isAr ? "الإجمالي المطلوب دفعه للبائع" : "Full amount to pay the seller", "Full amount to pay the seller"))
              : (roomText(roomLocale, isAr ? "إجمالي الصفقة المحفوظ" : "Saved trade total", "Saved trade total")))}: <bdi dir="ltr" className="currency-money font-semibold">{currencyText(`${request.currency} ${toNumber(summaryTerms.fiatAmount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)}</bdi></p>
            {guidanceNotice && guidance?.block !== "proposal" ? <p className="commission-notice">{currencyText(guidanceNotice)}</p> : proposedSummaryTerms ? <p className="commission-notice">{currencyText(roomText(roomLocale, isAr ? "هذه شروط مقترحة. انتظر موافقة المشتري قبل الدفع أو مشاركة رمز السحب أو إرسال USDT." : "These are proposed terms. Wait for buyer approval before payment, sharing a withdrawal code, or sending USDT.", "These are proposed terms. Wait for buyer approval before payment, sharing a withdrawal code, or sending USDT."))}</p>
              : isHistoricalCompletion ? <p>{currencyText(roomText(roomLocale, isAr ? "أكد مالك المنصة إتمام هذه الصفقة خارج الموقع. المبلغ المعروض محسوب من السعر والرسوم المحفوظة؛ لم يُسجّل مبلغ الدفع الفعلي خارج الموقع. لا يلزم دفع جديد لهذه الصفقة." : "The owner confirmed this trade was completed outside the site. The displayed amount uses the saved price and fees; the actual offline payment amount was not recorded. No new payment is needed for this trade.", "The owner confirmed this trade was completed outside the site. The displayed amount uses the saved price and fees; the actual offline payment amount was not recorded. No new payment is needed for this trade."))}</p>
              : request.status === "pending" ? <p className="commission-notice">{currencyText(roomText(roomLocale, isAr ? "انتظر قبول الشروط قبل الدفع. أي عمولة للمشتري مشمولة في الإجمالي المعروض." : "Wait for the terms to be accepted before payment. Any buyer fee is included in the displayed total.", "Wait for the terms to be accepted before payment. Any buyer fee is included in the displayed total."))}</p>
              : !correctedReceipt && request.feePolicyVersion === "buyer_seller_1pct_v1" ? <p className="commission-notice">{currencyText(canInstructBuyerPayment
                ? roomText(roomLocale, isAr ? "يشمل عمولة المشتري 1%. ادفع هذا الإجمالي مرة واحدة. للبائع: تأكد من استلامه كاملًا قبل إرسال USDT." : "Buyer’s 1% fee included. Pay this total once. Seller: confirm full receipt before sending USDT.", "Buyer’s 1% fee included. Pay this total once. Seller: confirm full receipt before sending USDT.")
                : roomText(roomLocale, isAr ? "يشمل عمولة المشتري 1%. هذا إجمالي الصفقة المحفوظ، وليس طلب دفع جديد." : "Buyer’s 1% fee included. This is the saved trade total, not a new payment request.", "Buyer’s 1% fee included. This is the saved trade total, not a new payment request."))}</p> : null}
            {!guidanceNotice && recordedPaymentNotice ? <p>{recordedPaymentNotice}</p> : null}
            {!guidanceNotice && !proposedSummaryTerms && !isHistoricalCompletion && guidance?.terminal ? <p>{roomText(roomLocale, isAr ? "هذه الصفقة مغلقة. لا تدفع مرة أخرى." : "This trade is closed. Do not pay again.", "This trade is closed. Do not pay again.")}</p>
              : !guidanceNotice && guidance?.actor === "buyer" && ["receipt", "delivery", "completion"].includes(guidance.phase) ? <p>{roomText(roomLocale, isAr ? "تم الإبلاغ عن الدفع بالفعل. لا تدفع مرة أخرى." : "Payment has already been reported. Do not pay again.", "Payment has already been reported. Do not pay again.")}</p> : null}
          </div>
          <TradeRoomParticipants counterpart={room.counterpart} viewerRole={guidance?.actor ?? "observer"} />
          {tradeDetails}
          <div className="flex items-center gap-2 sm:col-span-2">
            <div role="progressbar" aria-label={roomText(roomLocale, isAr ? "تقدم الصفقة" : "Trade Progress", "Trade Progress")} aria-valuenow={progressPercent} aria-valuemin={0} aria-valuemax={100} data-complete={showSuccessScreen ? "true" : undefined} className="alpha-progress h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
              <div className="alpha-progress__fill" style={{ width: `${progressPercent}%` }} />
            </div>
            <bdi dir="ltr" className="text-xs text-[#C9A227]">{progressPercent}{isAr ? "٪" : "%"}</bdi>
          </div>
        </header>

        {showSuccessScreen ? (
          isActorBuyer && buyerCompletionSuccessActive ? (
            <div
              className={`transition-[opacity,transform] duration-300 ease-out ${buyerSuccessFadingOut ? "-translate-y-1.5 opacity-0" : "translate-y-0 opacity-100"}`}
            >
              <Card id="action-required" ref={actionRequiredRef} tabIndex={-1} className="border-emerald-500/35 bg-emerald-500/10">
                <div id="status-banner" ref={statusBannerRef} tabIndex={-1}><CardHeader>
                  <CardTitle className="text-2xl"><span className="alpha-success-mark" aria-hidden="true"><CheckCircle2 /></span>{roomText(roomLocale, isAr ? "اكتملت الصفقة بنجاح" : "Trade Completed Successfully", "Trade Completed Successfully")}</CardTitle>
                </CardHeader></div>
                <CardContent className="space-y-3 text-sm text-[#D1FAE5]">
                  {actionFeedback}
                {isCardlessAtmTrade && request.status === "payment_sent" ? room.messages.filter((message) => message.credentialKind === "cardless_code").map((message) => (
                  <div key={message.id} className="important-payment-panel rounded-xl border p-4">
                    <p className="flex items-center gap-2 font-semibold text-red-100"><AttentionSiren />{roomText(roomLocale, isAr ? "بيانات السحب المرسلة" : "Submitted withdrawal details", "Submitted withdrawal details")}</p>
                    <p className="mt-2">{roomText(roomLocale, isAr ? "بنك السحب" : "Withdrawal bank", "Withdrawal bank")}: <strong>{currencyText(requestBankNamesLabel || (roomText(roomLocale, isAr ? "غير محدد" : "Not specified", "Not specified")))}</strong></p>
                    <ProtectedWithdrawalDetails message={message.message} />
                  </div>
                )) : null}
                  <p>
                    {roomText(roomLocale, isAr
                      ? "اكتملت صفقتك بالكامل وتم تسجيلها."
                      : "Your trade has been fully completed and recorded.", "Your trade has been fully completed and recorded.")}
                  </p>
                  <p>
                    {currencyText(isHistoricalCompletion ? (roomText(roomLocale, isAr ? "سجّل مالك المنصة إتمام الصفقة خارج الموقع. يمكنك الآن إرسال تقييمك." : "The owner recorded the offline completion. You can now submit your review.", "The owner recorded the offline completion. You can now submit your review.")) : (roomText(roomLocale, isAr ? "أكد البائع إكمال الصفقة. يمكنك الآن إرسال تقييمك." : "The seller confirmed completion. You can now submit your review.", "The seller confirmed completion. You can now submit your review.")))}
                  </p>
                  <p>
                    {roomText(roomLocale, isAr
                      ? "تم تحديث ملف المشتري الخاص بك."
                      : "Your buyer profile has been updated.", "Your buyer profile has been updated.")}
                  </p>
                  <p>
                    {roomText(roomLocale, isAr
                      ? "يمكنك الآن مواصلة التداول على Alpha Exchange."
                      : "You can now continue trading on Alpha Exchange.", "You can now continue trading on Alpha Exchange.")}
                  </p>
                  <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/20 px-3 py-1.5 text-xs text-[#E5E7EB]">
                    <LoaderCircle className={`h-4 w-4 ${buyerRedirectPending ? "animate-spin" : ""}`} />
                    <span>{roomText(roomLocale, isAr ? "جاري الرجوع إلى السوق..." : "Returning to the marketplace...", "Returning to the marketplace...")}</span>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : (
          <Card id="action-required" ref={actionRequiredRef} tabIndex={-1} className="border-emerald-500/35 bg-emerald-500/10">
            <div id="status-banner" ref={statusBannerRef} tabIndex={-1}><CardHeader>
              <CardTitle className="text-2xl"><span className="alpha-success-mark" aria-hidden="true"><CheckCircle2 /></span>{roomText(roomLocale, isAr ? "اكتملت الصفقة بنجاح" : "Trade Completed Successfully", "Trade Completed Successfully")}</CardTitle>
            </CardHeader></div>
            <CardContent className="space-y-3 text-sm text-[#D1FAE5]">
                  {actionFeedback}
              {isActorBuyer && !request.buyerReview ? (
                <div className="rounded-xl border border-emerald-400/30 bg-black/20 p-3">
                  <p className="mb-2 font-medium text-white">{roomText(roomLocale, isAr ? "مطلوب قبل الصفقة التالية: قيّم البائع" : "Required before your next trade: Rate Seller & Leave Feedback", "Required before your next trade: Rate Seller & Leave Feedback")}</p>
                  {!showSuccessScreen || actionBusy || Boolean(actionInFlightRef.current) ? (
                    <div className="space-y-2 rounded-xl border border-[#C9A227]/35 bg-[#C9A227]/10 p-3 text-sm text-[#FDE68A]">
                      <div className="inline-flex items-center gap-2">
                        <LoaderCircle className="h-4 w-4 animate-spin" />
                        <span className="font-medium">
                          {roomText(roomLocale, isAr ? "جاري إنهاء تأكيد الصفقة..." : "Finalizing trade confirmation...", "Finalizing trade confirmation...")}
                        </span>
                      </div>
                      <p className="text-xs text-[#FDE68A]/90">
                        {roomText(roomLocale, isAr
                          ? "يرجى الانتظار لحظات حتى يؤكد الخادم اكتمال الصفقة، ثم سيتاح إرسال التقييم."
                          : "Please wait a moment while we complete your trade on the server. Review submission will unlock right after confirmation.", "Please wait a moment while we complete your trade on the server. Review submission will unlock right after confirmation.")}
                      </p>
                    </div>
                  ) : null}
                  {showSuccessScreen && !actionBusy && !actionInFlightRef.current ? (
                  <form className="space-y-2" onSubmit={handleReviewFormSubmit}>
                    <div className="grid gap-2 md:grid-cols-[120px_1fr]">
                      <select
                        value={reviewRating}
                        onChange={(event) => setReviewRating(Number(event.target.value))}
                        aria-label={roomText(roomLocale, isAr ? "تقييم البائع" : "Seller rating", "Seller rating")}
                        className="h-10 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm text-white"
                        disabled={reviewBusy || actionBusy}
                      >
                        <option value={5}>★★★★★ (5)</option>
                        <option value={4}>★★★★☆ (4)</option>
                        <option value={3}>★★★☆☆ (3)</option>
                        <option value={2}>★★☆☆☆ (2)</option>
                        <option value={1}>★☆☆☆☆ (1)</option>
                      </select>
                      <Textarea
                        ref={reviewCommentInputRef}
                        value={reviewComment}
                        onChange={(event) => {
                          if (reviewCommentError) setReviewCommentError(null);
                          setReviewComment(event.target.value);
                        }}
                        placeholder={roomText(roomLocale, isAr ? "اكتب تقييمك للبائع..." : "Share your seller feedback...", "Share your seller feedback...")}
                        aria-label={roomText(roomLocale, isAr ? "تعليق تقييم البائع" : "Seller review comment", "Seller review comment")}
                        maxLength={500}
                        className={reviewCommentError ? "border-red-400/60 focus-visible:ring-red-400" : undefined}
                        aria-invalid={reviewCommentError ? true : undefined}
                        disabled={reviewBusy || actionBusy}
                      />
                    </div>
                    {actionBusy ? (
                      <p className="text-xs text-[#FDE68A]">
                        {roomText(roomLocale, isAr ? "جاري تثبيت تأكيد الصفقة... يمكنك إرسال التقييم بعد لحظات." : "Finalizing trade confirmation... you can submit your review in a moment.", "Finalizing trade confirmation... you can submit your review in a moment.")}
                      </p>
                    ) : null}
                    {reviewCommentError ? (
                      <ActionFeedback revealKey={reviewCommentErrorFeedbackKey} as="p" role="alert" className="text-xs text-red-300">{currencyText(reviewCommentError)}</ActionFeedback>
                    ) : null}
                    <Button variant="exchange"
                      type="submit"
                      className="mt-2"
                      disabled={reviewBusy || actionBusy}
                      onClick={() => {
                        logReviewDiagnostic("submit-button-clicked", { reviewBusy, actionBusy });
                      }}
                    >
                      {reviewBusy ? (roomText(roomLocale, isAr ? "جاري الإرسال..." : "Submitting...", "Submitting...")) : (roomText(roomLocale, isAr ? "إرسال التقييم" : "Submit Rating", "Submit Rating"))}
                    </Button>
                  </form>
                  ) : null}

                </div>
              ) : null}
              {isSeller ? (
                <div className="rounded-xl border border-emerald-400/30 bg-black/20 p-4">
                  <p className="font-medium text-white">{roomText(roomLocale, isAr ? "تم إغلاق الصفقة كمكتملة" : "Trade closed as completed", "Trade closed as completed")}</p>
                  <p className="commission-notice mt-1 text-sm">{isHistoricalCompletion ? (roomText(roomLocale, isAr ? "يمكنك تقييم المشتري أو العودة للرئيسية." : "You can review the buyer or return home.", "You can review the buyer or return home.")) : (roomText(roomLocale, isAr ? "يمكنك تقييم المشتري أو العودة للرئيسية. تبقى العمولة مستحقة حتى السداد." : "You can review the buyer or return home. Commission remains due until paid.", "You can review the buyer or return home. Commission remains due until paid."))}</p>
                  {request.sellerBuyerReview ? <p className="mt-3">{roomText(roomLocale, isAr ? "تم حفظ تقييمك للمشتري" : "Your buyer review is saved", "Your buyer review is saved")} · {request.sellerBuyerReview.rating}/5</p> : (
                    <details className="mt-3">
                      <summary className="cursor-pointer rounded-xl border border-white/20 p-3 font-semibold">{roomText(roomLocale, isAr ? "قيّم المشتري" : "Review buyer", "Review buyer")}</summary>
                      <form className="mt-3 space-y-3" onSubmit={handleReviewFormSubmit}>
                        <select aria-label={roomText(roomLocale, isAr ? "تقييم المشتري" : "Buyer rating", "Buyer rating")} value={reviewRating} onChange={(event) => setReviewRating(Number(event.target.value))} disabled={reviewBusy || actionBusy} className="min-h-11 w-full rounded-xl border border-white/20 bg-[#101010] px-3 text-white">
                          {[5,4,3,2,1].map((rating) => <option key={rating} value={rating}>{"★".repeat(rating)} ({rating})</option>)}
                        </select>
                        <Textarea ref={reviewCommentInputRef} aria-label={roomText(roomLocale, isAr ? "تعليق عن المشتري" : "Buyer feedback", "Buyer feedback")} placeholder={roomText(roomLocale, isAr ? "كيف كانت تجربتك مع المشتري؟" : "How was your experience with this buyer?", "How was your experience with this buyer?")} maxLength={500} value={reviewComment} onChange={(event) => setReviewComment(event.target.value)} disabled={reviewBusy || actionBusy} />
                        {reviewCommentError ? <ActionFeedback revealKey={reviewCommentErrorFeedbackKey} as="p" role="alert" className="text-red-300">{currencyText(reviewCommentError)}</ActionFeedback> : null}
                        <Button variant="exchange" type="submit" disabled={reviewBusy || actionBusy}>{reviewBusy ? (roomText(roomLocale, isAr ? "جاري الحفظ..." : "Saving...", "Saving...")) : (roomText(roomLocale, isAr ? "إرسال التقييم" : "Submit buyer review", "Submit buyer review"))}</Button>
                      </form>
                    </details>
                  )}
                  <Button type="button" variant="exchange-secondary" className="mt-3 min-h-11 w-full" disabled={actionBusy || reviewBusy} onClick={() => router.push("/usdt-exchange")}>{roomText(roomLocale, isAr ? "العودة للرئيسية" : "Return home", "Return home")}</Button>
                </div>
              ) : null}
              {isHistoricalCompletion ? (
                <div data-testid="historical-completion" className="space-y-2">
                  <p>{roomText(roomLocale, isAr ? "سجّل مالك المنصة إتمام هذه الصفقة خارج الموقع." : "The owner recorded this trade as completed offline.", "The owner recorded this trade as completed offline.")}</p>
                  <p>{currencyText(roomText(roomLocale, isAr ? `وقت تسجيل مالك المنصة: ${new Date(request.historicalCompletionSummary!.recordedAt).toLocaleString(dateLocale)}` : `Recorded by owner: ${new Date(request.historicalCompletionSummary!.recordedAt).toLocaleString(dateLocale)}`, "Recorded by owner: {0}", [new Date(request.historicalCompletionSummary!.recordedAt).toLocaleString(dateLocale)]))}</p>
                  <p>{roomText(roomLocale, isAr ? "لم يُسجّل وقت الإتمام الفعلي خارج الموقع." : "The actual offline completion time was not recorded.", "The actual offline completion time was not recorded.")}</p>
                </div>
              ) : isFaceToFaceTrade || isCardlessAtmTrade ? (
                <>
                  <p>{isCardlessAtmTrade
                    ? (roomText(roomLocale, isAr ? "تم تسجيل صفقة السحب دون بطاقة كمكتملة." : "The Cardless ATM trade has been recorded as complete.", "The Cardless ATM trade has been recorded as complete."))
                    : (roomText(roomLocale, isAr ? "تم تسجيل صفقة اللقاء الشخصي كمكتملة." : "The Face-to-Face trade has been recorded as complete.", "The Face-to-Face trade has been recorded as complete."))}</p>
                  <p className="commission-notice">{roomText(roomLocale, isAr ? "انتقلت الصفقة الآن إلى السجل والمراجعة، وتم تسجيل العمولة المستحقة على البائع." : "The trade is now in history and review, and the seller commission has been recorded.", "The trade is now in history and review, and the seller commission has been recorded.")}</p>
                  <p>{currencyText(roomText(roomLocale, isAr ? `وقت الإكمال: ${recordedTime(request.completedAt)}` : `Completed: ${recordedTime(request.completedAt)}`, "Completed: {0}", [recordedTime(request.completedAt)]))}</p>
                </>
              ) : (
                <>
                  <p>{currencyText(roomText(roomLocale, isAr ? `اكتمل تحويل ${toNumber(request.usdtAmount).toLocaleString("en-US", { maximumFractionDigits: 6 })} USDT.` : `${toNumber(request.usdtAmount).toLocaleString("en-US", { maximumFractionDigits: 6 })} USDT transfer completed.`, "{0} USDT transfer completed.", [toNumber(request.usdtAmount).toLocaleString("en-US", { maximumFractionDigits: 6 })]))}</p>
                  <p>{currencyText(roomText(roomLocale, isAr ? "أكد البائع استلام الدفع وإرسال USDT. اكتملت الصفقة." : "Seller confirmed payment and USDT delivery. Trade completed.", "Seller confirmed payment and USDT delivery. Trade completed."))}</p>
                  <p>{currencyText(roomText(roomLocale, isAr ? `تأكيد البائع: ${recordedTime(request.usdtSentAt)}` : `Seller confirmation: ${recordedTime(request.usdtSentAt)}`, "Seller confirmation: {0}", [recordedTime(request.usdtSentAt)]))}</p>
                  <p>{currencyText(roomText(roomLocale, isAr ? `وقت الإكمال: ${recordedTime(request.completedAt)}` : `Completed: ${recordedTime(request.completedAt)}`, "Completed: {0}", [recordedTime(request.completedAt)]))}</p>
                </>
              )}
              {room.sellerCommissionDueCount > 0 && isSeller ? (
                <div className="commission-surface rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-100">
                  <p className="commission-notice flex items-center gap-2 font-semibold text-red-100"><AttentionSiren />{roomText(roomLocale, isAr ? "عمولة مستحقة" : "Commission Due", "Commission Due")}</p>
                  <p>{moneyText(roomText(roomLocale, isAr ? `ادفع الآن لألفا: ${formatUsdtAmount(room.sellerPayableCommissionAmount)}` : `Pay Alpha now: ${formatUsdtAmount(room.sellerPayableCommissionAmount)}`, "Pay Alpha now: {0}", [formatUsdtAmount(room.sellerPayableCommissionAmount)]))}</p>
                  {!correctedReceipt && <p className="commission-notice text-xs text-amber-100">{currencyText(request.feePolicyVersion === "buyer_seller_1pct_v1" ? sellerFeeResponsibilityNotice(roomLocale) : (roomText(roomLocale, isAr ? "تظل العمولة الأصلية لهذه الصفقة مستحقة حتى السداد." : "This trade retains its original commission until paid.", "This trade retains its original commission until paid.")))}</p>}
                  {room.sellerCommissionDueCount > 1 ? <p className="text-xs">{moneyText(roomText(roomLocale, isAr ? `إجمالي المستحق: ${formatUsdtAmount(room.sellerCommissionDueAmount)}` : `Total outstanding: ${formatUsdtAmount(room.sellerCommissionDueAmount)}`, "Total outstanding: {0}", [formatUsdtAmount(room.sellerCommissionDueAmount)]))}</p> : null}
                  <p className="text-xs">{roomText(roomLocale, isAr ? "سدّد جميع العمولات المستحقة لقبول طلب جديد أو نشر عرض جديد. تبقى الطلبات محفوظة ويمكنك إكمال صفقاتك الحالية." : "Pay all outstanding commission before accepting new requests or creating listings. Requests stay saved and existing trades can continue.", "Pay all outstanding commission before accepting new requests or creating listings. Requests stay saved and existing trades can continue.")}</p>
                  <Button variant="exchange" type="button" size="sm" className="mt-2" disabled={!room.sellerPayableCommissionId} onClick={() => openCommissionPayNow(room.sellerPayableCommissionId)}>
                    <span aria-hidden="true">💳</span>{roomText(roomLocale, isAr ? "ادفع الآن" : "Pay Now", "Pay Now")}
                  </Button>
                </div>
              ) : null}
              {isActorBuyer && request.sellerBuyerReview ? <div className="rounded-xl border border-white/15 bg-black/20 p-3">
                <p className="font-medium">{roomText(roomLocale, isAr ? "تقييم البائع لك" : "Seller feedback for you", "Seller feedback for you")} · {request.sellerBuyerReview.rating}/5</p>
                <p dir="auto" className="mt-2 whitespace-pre-wrap break-words">{currencyText(request.sellerBuyerReview.comment)}</p>
              </div> : null}
              {!showSuccessScreen && isBuyerCompletionSyncInFlight ? (
                <Card className="border-[#C9A227]/35 bg-[#C9A227]/10">
                  <CardContent className="flex items-center gap-3 py-4 text-sm text-[#FDE68A]">
                    <LoaderCircle className="h-5 w-5 animate-spin" />
                    <div>
                      <p className="font-medium">{roomText(roomLocale, isAr ? "جاري إنهاء تأكيد الصفقة..." : "Finalizing trade confirmation...", "Finalizing trade confirmation...")}</p>
                      <p className="text-xs text-[#FDE68A]/90">
                        {roomText(roomLocale, isAr
                          ? "يرجى الانتظار لحظة أثناء تثبيت اكتمال الصفقة على الخادم."
                          : "Please wait a moment while we complete your trade on the server.", "Please wait a moment while we complete your trade on the server.")}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              ) : null}
              {isActorBuyer && !request.buyerReview && reviewDeferred ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-100">
                  <p className="font-medium">{roomText(roomLocale, isAr ? "تم تأجيل التقييم" : "Feedback deferred", "Feedback deferred")}</p>
                  <p className="mt-1 text-xs">
                    {roomText(roomLocale, isAr
                      ? "قبل إنشاء طلب شراء جديد، ستحتاج إلى إكمال تقييم هذه الصفقة."
                      : "Before creating another purchase request, you will need to complete feedback for this trade.", "Before creating another purchase request, you will need to complete feedback for this trade.")}
                  </p>
                  <Button type="button" variant="exchange-secondary" className="mt-2" onClick={() => setReviewDeferred(false)}>
                    {roomText(roomLocale, isAr ? "إكمال التقييم الآن" : "Complete Feedback Now", "Complete Feedback Now")}
                  </Button>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="exchange-secondary" onClick={() => router.push(isActorBuyer || isSeller
                  ? "/trades"
                  : `/admin/alpha-exchange?section=purchase-requests&requestId=${encodeURIComponent(request.id)}&details=1`)}>
                  {roomText(roomLocale, isAr ? "عرض سجل الصفقات" : "View Trade History", "View Trade History")}
                </Button>
              </div>
            </CardContent>
          </Card>
          )
        ) : null}


        {showSuccessScreen && room.canViewPrivateIdentity === true ? <CompletedTradeCorrection key={request.id} locale={roomLocale} request={request} onUpdated={async () => { if (!await fetchRoom(true)) throw new Error("Trade refresh unavailable"); }} /> : null}
        {showSuccessScreen && request.completionReceipt ? <TradeReceiptPanel receipt={request.completionReceipt} requestId={request.id} locale={isAr ? "ar" : "en"} /> : null}
        {showSuccessScreen ? <CompletedTradeHistory request={request} messages={room.messages} locale={isAr ? "ar" : "en"} /> : null}

        {!showSuccessScreen ? <div data-testid="trade-room-workspace" className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(340px,36%)] lg:items-start">
          <div className="min-w-0 space-y-3">
            <Card id="action-required" ref={actionRequiredRef} tabIndex={-1} className="scroll-mt-28 border-white/10 bg-[#0B0B0B]/90">
              {hasPendingTradeTerms ? <div className="px-4 pt-4 sm:px-5 sm:pt-5">{tradeTerms}</div> : null}
              <div id="status-banner" ref={statusBannerRef} tabIndex={-1} className={`space-y-1.5 p-3 pb-2 ${stepPulse ? "ring-1 ring-inset ring-[#C9A227]/30" : ""}`}>
                {guidance ? <p role="status" aria-live="polite" className="text-base font-semibold leading-6 text-[#F5D77B]">{tradeGuideNextActor(guidance, roomLocale)}</p> : null}
                {guidanceNotice && guidance?.block !== "proposal" && guidance?.block !== "commission" ? <>
                  <CardTitle className="text-xl leading-snug">{guidance?.actor === "observer"
                    ? roomText(roomLocale, isAr ? "عرض الإدارة" : "Staff view", "Staff view")
                    : roomText(roomLocale, isAr ? "تحقق من الحالة الحالية" : "Check the current state", "Check the current state")}</CardTitle>
                  <p role="status" className="text-base leading-6 text-amber-200">{guidanceNotice}</p>
                  {guidance?.actor === "observer" ? <Link
                    href={room.canViewPrivateIdentity
                      ? `/trade-room/${encodeURIComponent(request.id)}?view=history&roomLanguage=${roomLocale}`
                      : `/admin/alpha-exchange?section=purchase-requests&requestId=${encodeURIComponent(request.id)}&details=1`}
                    locale={locale}
                    className="inline-flex min-h-11 items-center rounded-xl border border-white/25 px-3 text-sm text-[#F5D77B]"
                  >{roomText(roomLocale, isAr ? "فتح أدوات الإدارة المخولة" : "Open authorized management tools", "Open authorized management tools")}</Link> : null}
                </> : <>
                <p className="text-xs uppercase tracking-[0.14em] text-[#C9A227]">{currencyText(primaryRevealsBankDetails ? roomText(roomLocale, isAr ? "تفاصيل الدفع البنكي" : "Bank Payment Details", "Bank Payment Details") : statusBanner?.title ?? (roomText(roomLocale, isAr ? "الحالة الحالية" : "Current Status", "Current Status")))}</p>
                <CardTitle className="text-xl leading-snug">{currencyText(recordedPaymentNotice && !hasPendingTradeTerms ? roomText(roomLocale, isAr ? "تحقق من الدفع المسجل" : "Check the recorded payment", "Check the recorded payment") : bankBuyerPaymentStep ? (primaryRevealsBankDetails
                  ? roomText(roomLocale, isAr ? "تحقق من تفاصيل الدفع أولاً" : "Check the payment details first", "Check the payment details first")
                  : roomText(roomLocale, isAr ? "ادفع مرة واحدة، ثم ارفع الإيصال" : "Pay once, then upload your receipt", "Pay once, then upload your receipt"))
                  : hasPendingTradeTerms ? (isSeller ? (roomText(roomLocale, isAr ? "بانتظار موافقة المشتري على الشروط" : "Waiting for the Buyer to Review the Terms", "Waiting for the Buyer to Review the Terms")) : (roomText(roomLocale, isAr ? "راجع شروط الصفقة المقترحة" : "Review the Proposed Trade Terms", "Review the Proposed Trade Terms"))) : guidedStep?.title ?? statusBanner?.headline ?? tradeStatusLabel(request.status, isAr, isOverdueTrade, isCashTrade, roomLocale))}</CardTitle>
                <p className="text-base leading-6 text-[#D1D5DB]">{currencyText(hasPendingTradeTerms ? (roomText(roomLocale, isAr ? "يجب تأكيد الشروط قبل متابعة الدفع أو إرسال USDT." : "Confirm the terms before continuing with payment or sending USDT.", "Confirm the terms before continuing with payment or sending USDT.")) : recordedPaymentNotice ?? (bankBuyerPaymentStep
                  ? primaryRevealsBankDetails
                    ? roomText(roomLocale, isAr ? "افتح تفاصيل حساب البائع المحفوظة. بعد مراجعتها، ادفع الإجمالي المعروض مرة واحدة، ثم اختر إيصال الدفع." : "Open the seller’s saved bank details. Check them, pay the displayed total once, then choose your payment receipt.", "Open the seller’s saved bank details. Check them, pay the displayed total once, then choose your payment receipt.")
                    : roomText(roomLocale, isAr ? "استخدم تفاصيل البنك أدناه لدفع الإجمالي المعروض مرة واحدة. اختر الإيصال وارفعه فقط بعد إتمام الدفع." : "Use the bank details below to pay the displayed total once. Choose and upload your receipt only after paying.", "Use the bank details below to pay the displayed total once. Choose and upload your receipt only after paying.")
                  : guidedStep?.instruction ?? statusBanner?.detail ?? turn?.detail))}</p>
                </>}
                {isSeller && guidance?.phase === "delivery" && !guidedStep && !room.hasOpenDispute ? <p className="rounded-lg border border-amber-400/30 bg-amber-500/5 p-3 text-sm text-amber-100">{roomText(roomLocale, isAr
                  ? "تحقق بنفسك من استلام كامل الدفع قبل إرسال USDT، حتى لو أكد المشتري تسليم النقد. التأكيد أو الصورة وحدهما ليسا دليل استلام فعلي."
                  : "Independently verify full payment receipt before sending USDT, even if the buyer confirmed cash handover. A confirmation or screenshot alone is not actual receipt.",
                "Independently verify full payment receipt before sending USDT, even if the buyer confirmed cash handover. A confirmation or screenshot alone is not actual receipt.")}</p> : null}
              </div>
              <CardContent className="space-y-2 px-3 pb-3">

                {showCurrentReceipt ? <div id="evidence" ref={evidenceSectionRef} tabIndex={-1} data-testid="trade-current-receipt" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-emerald-400/25 bg-emerald-400/5 px-3 py-1 outline-none">
                  <p className="text-sm font-medium">{roomText(roomLocale, isAr ? "إيصال دفع المشتري" : "Buyer Payment Receipt", "Buyer Payment Receipt")}</p>
                  <TradeEvidenceViewer key={request.buyerEvidence!.id} requestId={request.id} evidence={request.buyerEvidence!} isAr={isAr} />
                </div> : null}
                {isCardlessAtmTrade && isSeller && request.status === "payment_sent" && guidance?.block === null ? room.messages.filter(message => message.credentialKind === "cardless_code").map(message => (
                  <div key={message.id} data-testid="trade-current-withdrawal" className="space-y-2 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3">
                    <p className="text-sm font-semibold">{roomText(roomLocale, isAr ? "بنك السحب" : "Withdrawal bank", "Withdrawal bank")}: <bdi dir="auto">{requestBankNamesLabel}</bdi> · <bdi dir="ltr">{request.currency} {request.fiatAmount}</bdi></p>
                    <ProtectedWithdrawalDetails message={message.message} showOnAcceptance={isCardlessAcceptanceRelease(request)} />
                  </div>
                )) : null}
                {isCardlessAtmTrade && isActorBuyer && request.status === "accepted" && !hasPendingTradeTerms ? (
                  hasPreparedCardlessDetails ? <p role="status" className="rounded-xl border border-[#C9A227]/50 bg-[#C9A227]/10 p-3 text-sm text-white">{roomText(roomLocale, isAr ? "بيانات السحب التي أدخلتها محفوظة وخاصة. اضغط تأكيد إرسال الرمز لمشاركتها مع البائع وبدء سحب النقد. يُقفل الإلغاء بعد التأكيد." : "Your saved withdrawal details are still private. Confirm sending the code to share them with the seller and start cash collection. Cancellation locks after confirmation.", "Your saved withdrawal details are still private. Confirm sending the code to share them with the seller and start cash collection. Cancellation locks after confirmation.")}</p> : <CardlessWithdrawalFields isAr={isAr} disabled={actionBusy} code={cardlessCode}
                    verificationKind={cardlessVerificationKind} verificationValue={cardlessVerificationValue}
                    expectedCashAmount={requiresCardlessAmountConfirmation ? request.fiatAmount : undefined} cashAmount={cardlessIlsAmount} onCashAmountChange={setCardlessIlsAmount}
                    onCodeChange={setCardlessCode} onKindChange={setCardlessVerificationKind} onValueChange={setCardlessVerificationValue} />
                ) : null}
                {sellerWalletAddress && guidance?.block === null && ["funds_received", "usdt_release_pending"].includes(request.status) ? (
                  <div data-testid="trade-current-wallet" className="rounded-xl border border-[#C9A227]/40 bg-[#C9A227]/5 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#FDE68A]">
                          {roomText(roomLocale, isAr ? "محفظة استلام المشتري" : "Buyer Receiving Wallet", "Buyer Receiving Wallet")}
                        </p>
                        <p className="mt-2 text-sm text-[#D1D5DB]">
                          {currencyText(roomText(roomLocale, isAr
                            ? `أرسل USDT فقط عبر شبكة ${request.network} إلى هذا العنوان.`
                            : `Send USDT ONLY on ${request.network} to this address.`, "Send USDT ONLY on {0} to this address.", [request.network]))}
                        </p>
                        <p dir="ltr" className="mt-2 break-all rounded-lg border border-white/10 bg-black/45 p-2 text-left font-mono text-sm text-white">
                          {currencyText(sellerWalletAddress)}
                        </p>
                        <Button type="button" variant="exchange-secondary" className="mt-2 min-h-11 w-full sm:w-auto" onClick={() => void copySellerWallet()}>
                          <Copy className="mr-2 h-4 w-4" />
                          {walletCopied ? (roomText(roomLocale, isAr ? "تم النسخ" : "Copied", "Copied")) : (roomText(roomLocale, isAr ? "نسخ العنوان" : "Copy Address", "Copy Address"))}
                        </Button>
                      </div>
                      {walletQrDataUrl ? (
                        <details className="shrink-0 text-sm">
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-[#A9D8F3]">{roomText(roomLocale, isAr ? "إظهار رمز QR" : "Show QR code", "Show QR code")}<ChevronDown className="h-4 w-4" aria-hidden="true" /></summary>
                          <div className="mt-2 w-fit rounded-xl bg-white p-2"><Image src={walletQrDataUrl} alt={roomText(roomLocale, isAr ? "رمز QR لمحفظة المشتري" : "Buyer wallet QR code", "Buyer wallet QR code")} width={176} height={176} unoptimized /></div>
                        </details>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {((primaryAction?.mode === "status" && primaryAction.command === "complete_trade")
                  || (request.termsProposal?.partialDelivery && hasPendingTradeTerms && [request.sellerId, request.buyerId].includes(actor.id))) ? (
                  <ActualDeliveryFields key={deliveryKey} request={request} locale={roomLocale} seller={isSeller} value={actualSoldAmount}
                    disabled={actionBusy || adjustingAmount || room.hasOpenDispute}
                    onValue={value => setDeliveryDraft({ key: deliveryKey, value })} onChange={() => fetchRoom(true)} />
                ) : null}
                {primaryAction && !(primaryAction.mode === "status" && primaryAction.command === "complete_trade" && canonicalizeTradeAmount(actualSoldAmount) !== canonicalizeTradeAmount(request.usdtAmount)) ? (
                  <div data-testid="trade-primary-action" className="space-y-2">
                    <Button variant="exchange"
                      type="button"
                      className="h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center text-base font-semibold leading-6 hover:translate-y-0 sm:w-auto sm:min-w-[240px]"
                      disabled={primaryActionLoading || tradeMutationBusy || Boolean(primaryActionDisabledReason)}
                      aria-describedby={primaryActionDisabledReason ? "trade-primary-disabled" : undefined}
                      aria-busy={primaryActionLoading}
                      onClick={() => void handlePrimaryAction()}
                    >
                      {primaryActionLoading ? (
                        <span className="inline-flex items-center gap-2">
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                          <span>{roomText(roomLocale, isAr ? "جاري التنفيذ..." : "Processing...", "Processing...")}</span>
                        </span>
                      ) : <><span aria-hidden="true">{primaryAction.mode === "status" && primaryAction.nextStatus === "completed" ? "✅" : "⚡"}</span>{bankReceiptUpload ? primaryActionButtonLabel : guidedStep?.actionLabel ?? primaryActionButtonLabel}</>}
                    </Button>
                    {primaryActionDisabledReason ? <p id="trade-primary-disabled" className="commission-notice text-sm text-amber-300">{currencyText(primaryActionDisabledReason)}</p> : null}
                    {isSeller && request.status === "pending" && room.sellerCommissionDueCount > 0 ? (
                      <Button variant="exchange" type="button" className="w-full" onClick={() => openCommissionPayNow(room.sellerPayableCommissionId)}>
                        {roomText(roomLocale, isAr ? "دفع العمولة" : "Pay Commission", "Pay Commission")}
                      </Button>
                    ) : null}

                  </div>
                ) : !primaryAction && !hasPendingTradeTerms ? (
                  <p className="text-sm text-[#9CA3AF]">{roomText(roomLocale, isAr ? "لا يوجد إجراء مطلوب الآن." : "No required action at this moment.", "No required action at this moment.")}</p>
                ) : null}
                {primaryAction?.mode === "upload" && !primaryRevealsBankDetails ? (
                  <div className="space-y-2" data-testid="trade-evidence-picker">
                    <Input ref={primaryAction.uploadSide === "buyer" ? buyerEvidenceInputRef : sellerEvidenceInputRef} type="file" tabIndex={-1} accept=".png,.jpg,.jpeg,.webp,.pdf" className="sr-only"
                      aria-label={primaryAction.uploadSide === "buyer" ? (roomText(roomLocale, isAr ? "اختيار إيصال الدفع" : "Choose payment receipt", "Choose payment receipt")) : (roomText(roomLocale, isAr ? "اختيار إثبات إرسال USDT" : "Choose USDT release proof", "Choose USDT release proof"))}
                      disabled={actionBusy || Boolean(evidenceBusy)} onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        if (!file) return;
                        if (primaryAction.uploadSide === "buyer") {
                          setBuyerEvidenceFile(file);
                          if (bankReceiptUpload) void handleUploadEvidence("buyer", file);
                        } else setSellerEvidenceFile(file);
                      }} />
                    {(primaryAction.uploadSide === "buyer" ? buyerEvidenceFile : sellerEvidenceFile) ? <p className="break-all text-xs text-[#C9A227]">{roomText(roomLocale, isAr ? "الملف المحدد" : "Selected file", "Selected file")}: <bdi dir="ltr">{currencyText((primaryAction.uploadSide === "buyer" ? buyerEvidenceFile : sellerEvidenceFile)?.name)}</bdi></p> : null}
                    {(primaryAction.uploadSide === "buyer" ? buyerEvidenceFile : sellerEvidenceFile) ? <Button type="button" variant="exchange-secondary" size="sm" className="min-h-11 w-full" disabled={actionBusy || Boolean(evidenceBusy)} onClick={() => (primaryAction.uploadSide === "buyer" ? buyerEvidenceInputRef : sellerEvidenceInputRef).current?.click()}>
                      <Upload className="h-4 w-4" aria-hidden="true" />{roomText(roomLocale, isAr ? "تغيير الملف" : "Change File", "Change File")}
                    </Button> : null}
                  </div>
                ) : null}
                {canRevealBankDetails ? (
                  <details data-testid="trade-bank-details-disclosure" open={request.status === "accepted" || bankDetailsBusy || Boolean(bankDetails) || Boolean(bankDetailsError) || (isSeller && request.status === "payment_sent")} className="important-payment-panel rounded-xl border px-3">
                    <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-red-100"><AttentionSiren key={bankDetails ? "revealed" : "locked"} />{roomText(roomLocale, isAr ? "تفاصيل الدفع البنكي" : "Bank Payment Details", "Bank Payment Details")}<ChevronDown className="ms-auto h-4 w-4" aria-hidden="true" /></summary>
                    <div id="trade-bank-payment-details" tabIndex={-1} className="scroll-mt-24 pb-3 outline-none">
                    {bankDetailsBusy ? (
                      <p className="mt-2 text-sm text-[#D1D5DB]">{roomText(roomLocale, isAr ? "جارٍ تحميل تفاصيل الحساب البنكي..." : "Loading bank account details...", "Loading bank account details...")}</p>
                    ) : bankDetailsError ? (
                      <div className="mt-2 space-y-2">
                        <ActionFeedback revealKey={bankDetailsErrorFeedbackKey} as="p" role="alert" className="text-sm text-amber-200">{currencyText(bankDetailsError)}</ActionFeedback>
                        {!primaryRevealsBankDetails ? <Button type="button" variant="exchange-secondary" disabled={tradeMutationBusy || !hasCanonicalRoom || !online} onClick={() => void handleRevealBankDetails()}>{roomText(roomLocale, isAr ? "إعادة المحاولة" : "Retry", "Retry")}</Button> : null}
                      </div>
                    ) : bankDetails ? (
                      <div className="mt-3 space-y-3 text-sm text-[#E5E7EB]">
                        <dl className="space-y-2">
                          {bankDetails.accountHolderName.trim() ? <CopyTradeField label={roomText(roomLocale, isAr ? "اسم صاحب الحساب" : "Account holder", "Account holder")} value={bankDetails.accountHolderName} direction="auto" /> : null}
                          <CopyTradeField label={roomText(roomLocale, isAr ? "اسم البنك" : "Bank", "Bank")} value={getIsraeliBankDisplayName(bankDetails.bankName, isAr ? "ar" : "en")} direction="auto" />
                          {bankDetails.bankTransferProvider === "wise"
                            ? <CopyTradeField label={roomText(roomLocale, isAr ? "رقم التوجيه ACH" : "ACH routing number", "ACH routing number")} value={bankDetails.routingNumber} />
                            : <CopyTradeField label={roomText(roomLocale, isAr ? "رقم الفرع" : "Branch", "Branch")} value={bankDetails.branchNumber} />}
                          <CopyTradeField label={roomText(roomLocale, isAr ? "رقم الحساب" : "Account number", "Account number")} value={bankDetails.accountNumber} />
                        </dl>
                        {bankDetails.bankTransferProvider === "wise" ? <>
                          <p>{roomText(roomLocale, isAr ? "طريقة التحويل" : "Transfer route", "Transfer route")}: <bdi dir="ltr">{currencyText("Wise · USD · ACH")}</bdi></p>
                          <p>{roomText(roomLocale, isAr ? "نوع الحساب" : "Account type", "Account type")}: {bankDetails.accountType === "checking" ? (roomText(roomLocale, isAr ? "جارٍ" : "Checking", "Checking")) : (roomText(roomLocale, isAr ? "توفير" : "Savings", "Savings"))}</p>
                          {bankDetails.bankAddress ? <p>{roomText(roomLocale, isAr ? "عنوان البنك" : "Bank address", "Bank address")}: <bdi>{bankDetails.bankAddress}</bdi></p> : null}
                        </> : null}
                        {bankDetails.buyerSender ? <div className="mt-3 space-y-1 border-t border-white/20 pt-3"><p className="font-semibold">{roomText(roomLocale, isAr ? "حساب المشتري المُرسِل المحدد لهذه الصفقة" : "Buyer's sending account selected for this trade", "Buyer's sending account selected for this trade")}</p><p><bdi>{bankDetails.buyerSender.accountHolderName}</bdi>{currencyText(" · USD")}</p><p>{roomText(roomLocale, isAr ? "رقم التوجيه" : "Routing number", "Routing number")}: <bdi>{bankDetails.buyerSender.routingNumber}</bdi></p><p>{roomText(roomLocale, isAr ? "رقم الحساب" : "Account number", "Account number")}: <bdi>{bankDetails.buyerSender.accountNumber}</bdi></p><p className="text-xs text-amber-200">{currencyText(roomText(roomLocale, isAr ? "طابق اسم المرسل والمبلغ مع الدفعة الفعلية. الإيصال وحده ليس تأكيدًا لوصول المال." : "Match the sender and amount against the actual credited payment. A receipt alone is not confirmation that funds arrived.", "Match the sender and amount against the actual credited payment. A receipt alone is not confirmation that funds arrived."))}</p></div> : null}
                      </div>
                    ) : (
                      <div className="mt-2 space-y-3 text-sm text-[#D1D5DB]">
                        <p>{!isActorBuyer ? (roomText(roomLocale, isAr ? "راجع حساب المرسل وتفاصيل الاستلام الخاصة بهذه الصفقة." : "Review the sending account and receiving instructions for this trade.", "Review the sending account and receiving instructions for this trade.")) : (roomText(roomLocale, isAr ? "بعد إظهار التفاصيل لا يمكنك الإلغاء. يمكن للبائع الإلغاء قبل بدء الدفع فقط." : "After revealing bank details, you cannot cancel. Only the seller can cancel before payment starts.", "After revealing bank details, you cannot cancel. Only the seller can cancel before payment starts."))}</p>
                        {!primaryRevealsBankDetails ? <Button type="button" variant="exchange-secondary" className="min-h-11 whitespace-normal" disabled={tradeMutationBusy || !hasCanonicalRoom || !online} onClick={() => void handleRevealBankDetails()}>
                          {roomText(roomLocale, isAr ? "إظهار تفاصيل البنك" : "Reveal Bank Details", "Reveal Bank Details")}
                        </Button> : null}
                      </div>
                    )}
                    </div>
                  </details>
                ) : !isSeller && !hasPendingTradeTerms && request.status === "pending" && isBankTransferPaymentMethod(requestPaymentMethod) ? (
                  <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-[#9CA3AF]">
                    {request.priceMode === "buyer_offer"
                      ? (roomText(roomLocale, isAr ? "عرض السعر بانتظار قرار البائع. يجب ربط تفاصيل البنك قبل متابعة التحويل." : "Your price offer is waiting for the seller. The seller must link bank details before this Bank Transfer can proceed.", "Your price offer is waiting for the seller. The seller must link bank details before this Bank Transfer can proceed."))
                      : (roomText(roomLocale, isAr ? "تفاصيل البنك غير متاحة. اطلب من البائع ربط حساب الدفع قبل المتابعة." : "Bank details are unavailable. Ask the seller to link the payment account before proceeding.", "Bank details are unavailable. Ask the seller to link the payment account before proceeding."))}
                  </div>
                ) : null}

                {actionFeedback}
                {isSeller && request.status === "pending" && !hasPendingTradeTerms ? tradeTerms : null}
                {guidance ? <details className="rounded-lg border border-white/10 px-3" data-testid="trade-help-details">
                  <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-[#D1D5DB]">{roomText(roomLocale, isAr ? "دليل التداول السريع" : "Quick trade guide", "Quick trade guide")}<ChevronDown className="ms-auto h-4 w-4" aria-hidden="true" /></summary>
                  <SmartTradeGuide guidance={guidance}
                  onHelp={() => analytics.track("help_opened", "help")}
                  onInstructions={() => analytics.track("payment_instructions_opened", "instructions")}
                  onNavigate={target => {
                    const element = target === "chat" ? chatSectionRef.current : target === "action" ? actionRequiredRef.current
                      : target === "summary" ? document.getElementById("trade-summary")
                      : document.getElementById("trade-dispute-controls") ?? document.getElementById("trade-support-controls");
                    if (element instanceof HTMLDetailsElement) element.open = true;
                    if (element) revealTradeRoomDeepLinkTarget(element);
                  }} />
                </details> : null}
                <details data-testid="trade-step-details" className="text-sm text-[#9CA3AF]">
                  <summary className="flex min-h-11 cursor-pointer items-center">{roomText(roomLocale, isAr ? "تفاصيل المرحلة والتحديثات" : "Step details and updates", "Step details and updates")}<ChevronDown className="ms-auto h-4 w-4" aria-hidden="true" /></summary>
                  <div className="space-y-2 pb-2">
                    {guidanceNotice || recordedPaymentNotice || primaryRevealsBankDetails ? <p>{currencyText(guidanceNotice ?? recordedPaymentNotice ?? roomText(roomLocale, isAr ? "افتح تفاصيل حساب البائع المحفوظة. بعد مراجعتها، ادفع الإجمالي المعروض مرة واحدة، ثم اختر إيصال الدفع." : "Open the seller’s saved bank details. Check them, pay the displayed total once, then choose your payment receipt.", "Open the seller’s saved bank details. Check them, pay the displayed total once, then choose your payment receipt."))}</p> : <>
                      <p>{currencyText(statusBanner?.yourAction)}</p>
                      <p>{currencyText(statusBanner?.counterpartyAction)}</p>
                      <p>{currencyText(waitingEstimate)}</p>
                      <p>{deliveryConfirmation}</p>
                    </>}
                  </div>
                </details>
                  {request.priceMode === "buyer_offer" && !hasPendingTradeTerms ? (
                    <div className="mt-3 rounded-xl border border-[#C9A227]/35 bg-[#C9A227]/10 p-3 text-sm text-[#F4D87A]">
                      <p className="font-semibold">{currencyText(request.priceOfferAcceptedAt ? (roomText(roomLocale, isAr ? "صفقة بسعر متفاوض عليه" : "Negotiated-price trade", "Negotiated-price trade")) : (roomText(roomLocale, isAr ? "عرض السعر" : "Price offer", "Price offer")))}</p>
                      <p className="mt-1 text-[#E5E7EB]">
                        {currencyText(request.priceOfferAcceptedAt
                          ? (roomText(roomLocale, isAr
                            ? `وافق البائع على سعر ₪${toNumber(request.pricePerUsdt).toFixed(2)} لكل USDT بدلاً من سعر العرض الأصلي ₪${toNumber(request.listingPriceAtRequest).toFixed(2)}.`
                            : `The seller accepted ₪${toNumber(request.pricePerUsdt).toFixed(2)} per USDT instead of the original ₪${toNumber(request.listingPriceAtRequest).toFixed(2)} listing price.`, "The seller accepted ₪{0} per USDT instead of the original ₪{1} listing price.", [toNumber(request.pricePerUsdt).toFixed(2), toNumber(request.listingPriceAtRequest).toFixed(2)]))
                          : (roomText(roomLocale, isAr
                            ? `اقترح المشتري سعر ₪${toNumber(request.pricePerUsdt).toFixed(2)} لكل USDT. سعر العرض الأصلي هو ₪${toNumber(request.listingPriceAtRequest).toFixed(2)}.`
                            : `The buyer offered ₪${toNumber(request.pricePerUsdt).toFixed(2)} per USDT. The original listing price is ₪${toNumber(request.listingPriceAtRequest).toFixed(2)}.`, "The buyer offered ₪{0} per USDT. The original listing price is ₪{1}.", [toNumber(request.pricePerUsdt).toFixed(2), toNumber(request.listingPriceAtRequest).toFixed(2)])))}
                      </p>
                    </div>
                  ) : null}
                {isSeller && request.status === "accepted" && !isCashTrade ? (
                  <div className="rounded-xl border border-[#6CAEFF]/30 bg-[#6CAEFF]/10 p-3 text-sm text-[#DBEAFE]">
                    <p className="font-medium text-white">{roomText(roomLocale, isAr ? "بانتظار دفع المشتري" : "Waiting for Buyer Payment", "Waiting for Buyer Payment")}</p>
                    <p className="mt-1">
                      {roomText(roomLocale, isAr
                        ? "بانتظار المشتري لرفع إيصال الدفع. لا يمكنك المتابعة قبل إرسال الدفع."
                        : "Waiting for the buyer to upload their payment receipt. You cannot continue until the buyer submits payment.", "Waiting for the buyer to upload their payment receipt. You cannot continue until the buyer submits payment.")}
                    </p>
                  </div>
                ) : null}

                {request.inactivityWarningSentAt ? (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/12 p-3 text-sm text-amber-100">
                    <p className="font-medium">{roomText(roomLocale, isAr ? "تحذير عدم النشاط" : "Inactivity warning", "Inactivity warning")}</p>
                    <p className="mt-1">
                      {currencyText(roomText(roomLocale, isAr
                        ? `تم إرسال تحذير بسبب عدم النشاط في ${new Date(request.inactivityWarningSentAt).toLocaleString(dateLocale)}. أكمل الخطوة الحالية لتجنب التأخير.`
                        : `An inactivity warning was sent at ${new Date(request.inactivityWarningSentAt).toLocaleString(dateLocale)}. Complete the current step to avoid delays.`, "An inactivity warning was sent at {0}. Complete the current step to avoid delays.", [new Date(request.inactivityWarningSentAt).toLocaleString(dateLocale)]))}
                    </p>
                  </div>
                ) : null}

                {canManuallyCloseTrade ? (
                  <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm text-red-100">{roomText(roomLocale, isAr ? "إغلاق يدوي للصفقة" : "Manual trade close", "Manual trade close")}</p>
                      <Button
                        type="button"
                        variant="exchange-secondary"
                        size="sm"
                        disabled={tradeMutationBusy || guidance?.blocksTerms}
                        onClick={() => setShowManualCloseComposer((value) => !value)}
                      >
                        {showManualCloseComposer
                          ? (roomText(roomLocale, isAr ? "إلغاء" : "Cancel", "Cancel"))
                          : (roomText(roomLocale, isAr ? "إغلاق الصفقة" : "Close Trade", "Close Trade"))}
                      </Button>
                    </div>
                    {showManualCloseComposer ? (
                      <div className="mt-2 space-y-2">
                        <Input
                          value={manualCloseReason}
                          onChange={(event) => setManualCloseReason(event.target.value)}
                          aria-label={roomText(roomLocale, isAr ? "سبب إغلاق الصفقة" : "Trade close reason", "Trade close reason")}
                          placeholder={roomText(roomLocale, isAr ? "سبب الإغلاق (مطلوب)" : "Close reason (required)", "Close reason (required)")}
                          maxLength={120}
                        />
                        <Textarea
                          value={manualCloseExplanation}
                          onChange={(event) => setManualCloseExplanation(event.target.value)}
                          aria-label={roomText(roomLocale, isAr ? "تفاصيل إضافية" : "Additional details", "Additional details")}
                          placeholder={roomText(roomLocale, isAr ? "تفاصيل إضافية (اختياري)" : "Additional details (optional)", "Additional details (optional)")}
                          maxLength={1000}
                        />
                        <Button variant="exchange" type="button" size="sm" disabled={tradeMutationBusy || guidance?.blocksTerms} onClick={() => void handleManualCloseTrade()}>
                          {manualCloseBusy
                            ? (roomText(roomLocale, isAr ? "جارٍ الإغلاق..." : "Closing...", "Closing..."))
                            : (roomText(roomLocale, isAr ? "تأكيد الإغلاق اليدوي" : "Confirm Manual Close", "Confirm Manual Close"))}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {room.hasOpenDispute ? <section id="trade-dispute-controls" tabIndex={-1} aria-label={roomText(roomLocale, isAr ? "متابعة مساعدة الصفقة" : "Trade support status", "Trade support status")} className="scroll-mt-28 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3"><h3 className="font-semibold text-amber-200">{roomText(roomLocale, isAr ? "مساعدة بخصوص هذه الصفقة" : "Help with this trade", "Help with this trade")}</h3><p className="mt-2 text-sm">{roomText(roomLocale, isAr ? "الحالة: قيد مراجعة الإدارة. تم ربط الطلب بهذه الصفقة ورسائلها وإثباتاتها المتاحة. تابع التحديثات هنا." : "Status: under admin review. Your case is linked to this trade, its messages and available evidence. Follow updates here.", "Status: under admin review. Your case is linked to this trade, its messages and available evidence. Follow updates here.")}</p></section> : null}
                {room.canOpenDispute && !room.hasOpenDispute ? (
                  <div id="trade-dispute-controls" tabIndex={-1} className="scroll-mt-28 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-[#FDE68A]">{roomText(roomLocale, isAr ? "مساعدة بخصوص هذه الصفقة" : "Help with this trade", "Help with this trade")}</p>
                      <Button type="button" variant="exchange-secondary" size="sm" onClick={() => setShowDisputeComposer((value) => !value)}>
                        {showDisputeComposer ? (roomText(roomLocale, isAr ? "إغلاق" : "Close", "Close")) : (roomText(roomLocale, isAr ? "فتح نزاع" : "Open Dispute", "Open Dispute"))}
                      </Button>
                    </div>
                    {showDisputeComposer ? (
                      <div className="mt-2 space-y-2">
                        <p className="text-xs text-[#D1D5DB]">{roomText(roomLocale, isAr ? "اشرح المشكلة. يمكن للدعم مراجعة رسائل الصفقة وإثباتات الدفع." : "Describe the problem. Support can review this trade’s messages and payment evidence.", "Describe the problem. Support can review this trade’s messages and payment evidence.")}</p>
                        {!isCashTrade ? <a href="#evidence" className="inline-flex min-h-11 items-center text-sm text-[#D4AF37]">{roomText(roomLocale, isAr ? "عرض الإثباتات المرتبطة بهذه الصفقة" : "View evidence linked to this trade", "View evidence linked to this trade")}</a> : <p className="text-xs text-[#9CA3AF]">{roomText(roomLocale, isAr ? "لهذه الطريقة، تابع التفاصيل في محادثة الصفقة؛ الصورة ليست شرطًا لتقديم الطلب." : "For this payment method, include the details in trade chat; a photo is not required to submit a case.", "For this payment method, include the details in trade chat; a photo is not required to submit a case.")}</p>}
                        <Textarea value={disputeReason} onChange={(event) => setDisputeReason(event.target.value)} aria-label={roomText(roomLocale, isAr ? "سبب النزاع" : "Dispute reason", "Dispute reason")} placeholder={roomText(roomLocale, isAr ? "اكتب سبب النزاع..." : "Describe the dispute reason...", "Describe the dispute reason...")} maxLength={500} />
                        <Button variant="exchange" type="button" size="sm" disabled={tradeMutationBusy || !disputeReason.trim()} onClick={() => void handleOpenDispute()}>
                          {disputeBusy ? (roomText(roomLocale, isAr ? "جاري الإرسال..." : "Submitting...", "Submitting...")) : (roomText(roomLocale, isAr ? "تأكيد فتح النزاع" : "Submit Dispute", "Submit Dispute"))}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>

          </div>

          <div className="min-w-0 lg:sticky lg:top-20 lg:col-start-2 lg:row-start-1 lg:row-span-2">
            <Card id="chat" ref={chatSectionRef} tabIndex={-1} className="min-w-0 scroll-mt-20 border-white/10 bg-[#0B0B0B]/90">
              <CardHeader className="flex flex-row flex-wrap items-center gap-2 space-y-0 p-3 pb-2">
                <CardTitle className="flex items-center gap-2 text-lg"><MessageCircle className="h-4 w-4 text-[#C9A227]" />{roomText(roomLocale, isAr ? "الدردشة المباشرة" : "Live Chat", "Live Chat")}</CardTitle>
                <Button type="button" variant="exchange-secondary" size="sm" className="ms-auto hidden min-h-11 px-3 lg:inline-flex" onClick={() => actionRequiredRef.current && revealTradeRoomDeepLinkTarget(actionRequiredRef.current)}>{roomText(roomLocale, isAr ? "الخطوة الحالية" : "Current step", "Current step")}</Button>
                {pokeAvailable ? (
                  <div className="ms-auto min-w-0">
                    <Button
                      type="button"
                      variant="exchange-secondary"
                      className="h-auto min-h-11 whitespace-normal px-3 py-2 text-sm"
                      disabled={!canSendPoke}
                      onClick={() => void handlePoke()}
                    >
                      {pokeBusy ? (
                        <span className="inline-flex items-center gap-2"><LoaderCircle className="h-4 w-4 animate-spin" />{roomText(roomLocale, isAr ? "جارٍ التنبيه..." : "Notifying...", "Notifying...")}</span>
                      ) : canSendPoke ? (
                        <span className="inline-flex items-center gap-2"><BellRing className="h-4 w-4" />{currencyText(roomText(roomLocale, isAr ? `تنبيه ${pokeCounterpartLabel}` : `Poke ${pokeCounterpartLabel}`, "Poke {0}", [pokeCounterpartLabel]))}</span>
                      ) : (
                        roomText(roomLocale, isAr
                          ? `يمكنك التنبيه مجددًا خلال ${formatDuration(pokeCooldownRemainingSeconds)}`
                          : `Poke again in ${formatDuration(pokeCooldownRemainingSeconds)}`, "Poke again in {0}", [formatDuration(pokeCooldownRemainingSeconds)])
                      )}
                    </Button>
                    {pokeResult ? <p role={pokeResult.error ? "alert" : "status"} className={`mt-2 text-xs ${pokeResult.error ? "text-red-300" : "text-emerald-300"}`}>{currencyText(pokeResult.message)}</p> : null}
                    {!canSendPoke && !pokeBusy ? (
                      <p className="mt-1 text-center text-[11px] text-[#9CA3AF] sm:text-right">
                        {roomText(roomLocale, isAr ? "يتم فرض فترة الانتظار على الخادم." : "The server enforces this cooldown.", "The server enforces this cooldown.")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-2 px-3 pb-3">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#D1D5DB]" aria-label={roomText(roomLocale, isAr ? "طرفا الدردشة" : "Chat participants", "Chat participants")}>
                  <span>{roomText(roomLocale, isAr ? "المشتري" : "Buyer", "Buyer")} · <bdi dir="ltr" className="font-semibold text-[#F5D77B]">{tradeChatPublicId(room, "buyer")}</bdi></span>
                  <span>{roomText(roomLocale, isAr ? "البائع" : "Seller", "Seller")} · <bdi dir="ltr" className="font-semibold text-[#F5D77B]">{tradeChatPublicId(room, "seller")}</bdi></span>
                </div>

                <div
                  ref={chatScrollRef}
                  onScroll={handleChatScroll}
                  data-testid="trade-chat-messages"
                  role="region"
                  aria-label={roomText(roomLocale, isAr ? "رسائل الدردشة" : "Chat messages", "Chat messages")}
                  tabIndex={0}
                  className="h-[clamp(216px,min(48svh,100svh_-_350px),560px)] min-h-0 space-y-2 overflow-y-auto overscroll-y-contain rounded-2xl border border-white/10 bg-black/30 p-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A227]"
                >
                  {chatBubbles}
                </div>
                {hasUnreadChatMessages ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="exchange-secondary"
                    className="w-full"
                    onClick={handleRevealNewChatMessages}
                  >
                    {roomText(roomLocale, isAr ? "رسائل جديدة — عرض" : "New messages — show", "New messages — show")}
                  </Button>
                ) : null}
                {isCardlessAtmTrade && !isSeller && !isOwnerChat && request.status === "accepted" ? (
                  <div className="rounded-xl border border-[#C9A227]/35 bg-[#C9A227]/10 p-3 text-sm text-[#FDE68A]">
                    {roomText(roomLocale, isAr ? "عبّئ رمز السحب ورقم الهوية أو تاريخ الميلاد في قسم بيانات السحب أعلاه، ثم اضغط إرسال البيانات وتأكيدها." : "Enter the withdrawal code and ID number or date of birth in the withdrawal section above, then send and confirm both details.", "Enter the withdrawal code and ID number or date of birth in the withdrawal section above, then send and confirm both details.")}
                  </div>
                ) : null}
                {!isTradeChatOpen(request) ? <p role="status" className="rounded-xl border border-white/10 p-3 text-sm text-gray-300">{request.status === "pending"
                  ? (roomText(roomLocale, isAr ? "بتفتح المحادثة بعد قبول العرض." : "Chat opens when the offer is accepted.", "Chat opens when the offer is accepted."))
                  : (roomText(roomLocale, isAr ? "محادثة هذه الصفقة مغلقة." : "This trade chat is closed.", "This trade chat is closed."))}</p> : (
                <form className="relative z-10 space-y-2" onSubmit={handleSendMessage}>
                  <div className="flex items-end gap-2">
                    <Textarea
                      ref={chatInputRef}
                      rows={1}
                      autoCapitalize={walletDraftPrefix ? "none" : "sentences"}
                      autoCorrect={walletDraftPrefix ? "off" : "on"}
                      spellCheck={walletDraftPrefix ? false : undefined}
                      data-testid="trade-chat-composer"
                      value={chatDraft}
                      dir="auto"
                      aria-label={roomText(roomLocale, isAr ? "رسالة الصفقة" : "Trade message", "Trade message")}
                      onChange={(event) => { setChatNotice(null); handleChatDraftChange(event); }}
                      placeholder={roomText(roomLocale, isAr ? "اكتب رسالة..." : "Type a message...", "Type a message...")}
                      maxLength={isOwnerChat ? OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH : TRADE_CHAT_MESSAGE_MAX_LENGTH}
                      className="trade-chat-input min-h-12 max-h-32 min-w-0 flex-1 resize-none overflow-y-auto py-3 text-base leading-6 [field-sizing:content]"
                      aria-invalid={Boolean(chatErrorMessage)}
                      aria-describedby={chatErrorMessage ? "trade-chat-error trade-chat-safety" : "trade-chat-safety"}
                    />
                    <Button variant="exchange" type="submit" size="icon" data-testid="trade-chat-send"
                      className="size-12 shrink-0 rounded-xl md:size-12"
                      aria-label={chatBusy ? roomText(roomLocale, isAr ? "جاري الإرسال..." : "Sending...", "Sending...") : roomText(roomLocale, isAr ? "إرسال الرسالة" : "Send Message", "Send Message")}
                      aria-busy={chatBusy}
                      disabled={chatBusy || emptyWallet || (!trimmedDraft && !chatImage)}>
                      {chatBusy ? <LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> : <SendHorizontal aria-hidden="true" className="size-5 rtl:-scale-x-100" />}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 [&_button>span]:inline-flex [&_button>span]:items-center [&_button>span]:gap-2" data-testid="trade-chat-tools">
                    {!trimmedDraft ? (
                      <Button type="button" size="sm" variant="exchange-secondary" className="h-11 min-h-11 rounded-xl px-3" disabled={chatBusy}
                        data-testid="trade-chat-wallet" onClick={() => updateWalletDraft((chatNetwork ?? request.network) + ": ")}>
                        <Wallet className="size-4" aria-hidden="true" />
                        {roomLocale === "he" ? "ארנק" : isAr ? "المحفظة" : "Wallet"}
                      </Button>
                    ) : null}
                    {canEditChatNetwork && walletDraftPrefix ? (
                      <select dir="ltr" aria-label={roomLocale === "he" ? "רשת הארנק" : isAr ? "شبكة المحفظة" : "Wallet network"}
                        className="exchange-select min-h-11 max-w-full rounded-xl border border-white/15 bg-neutral-900 px-2 text-base" value={walletDraftPrefix} disabled={chatBusy}
                        onChange={event => {
                          const network = CHAT_WALLET_NETWORKS.find(item => item === event.target.value);
                          if (!network) return;
                          setWalletChoice({ room: request.id, network });
                          updateWalletDraft(network + chatDraft.trimStart().slice(walletDraftPrefix.length));
                        }}>
                        {CHAT_WALLET_NETWORKS.map(network => <option key={network}>{network}</option>)}
                      </select>
                    ) : null}
                    {emptyWallet ? (
                      <>
                        <Button type="button" size="sm" variant="exchange-secondary" className="min-h-11 rounded-xl px-2" disabled={chatBusy}
                          onClick={() => updateWalletDraft(chatNetwork ?? request.network)}>
                          {roomLocale === "he" ? "רשת בלבד" : isAr ? "الشبكة فقط" : "Network only"}
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="min-h-11 min-w-11" disabled={chatBusy}
                          aria-label={roomText(roomLocale, isAr ? "إلغاء" : "Cancel", "Cancel")} onClick={() => updateWalletDraft("")}>
                          <X className="size-5" aria-hidden="true" />
                        </Button>
                      </>
                    ) : trimmedDraft ? (
                      <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2" onClick={() => void handleCopyChatDraft()}>
                        <Copy className="size-4" aria-hidden="true" />{roomText(roomLocale, isAr ? "نسخ" : "Copy", "Copy")}
                      </Button>
                    ) : null}
                    {canShareTradeLocation(request) && (actor.id === request.buyerId || actor.id === request.sellerId) ? (
                      <div className="min-w-0 has-[section]:w-full">
                        <TradeLocationComposer key={request.id} isAr={isAr} disabled={chatBusy || actionBusy}
                          onSend={location => handleSendMessage(undefined, location)} />
                      </div>
                    ) : null}
                    {!isCashTrade ? (
                      <>
                        <Input
                          ref={chatImageInputRef}
                          type="file"
                          tabIndex={-1}
                          accept="image/png,image/jpeg,image/webp"
                          disabled={chatBusy}
                          className="sr-only"
                          aria-label={roomText(roomLocale, isAr ? "اختيار صورة للمحادثة" : "Choose chat image", "Choose chat image")}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            if (file) setChatImage(file);
                          }}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <Button type="button" size="sm" variant="exchange-secondary" className="h-11 min-h-11 rounded-xl px-3" disabled={chatBusy} onClick={() => chatImageInputRef.current?.click()}>
                            <Paperclip className="h-4 w-4" aria-hidden="true" />
                            {chatImage ? (roomText(roomLocale, isAr ? "تغيير الصورة" : "Change Image", "Change Image")) : (roomText(roomLocale, isAr ? "إرفاق صورة" : "Attach Image", "Attach Image"))}
                          </Button>
                          {chatImage ? (
                            <Button type="button" size="sm" variant="ghost" disabled={chatBusy} onClick={() => {
                              setChatImage(null);
                              if (chatImageInputRef.current) chatImageInputRef.current.value = "";
                            }}>
                              {roomText(roomLocale, isAr ? "إزالة" : "Remove", "Remove")}
                            </Button>
                          ) : null}
                        </div>
                        {chatImage ? <p className="min-w-0 break-all text-xs text-[#D1D5DB]"><bdi dir="ltr">{currencyText(chatImage.name)}</bdi></p> : null}
                      </>
                    ) : null}
                  </div>
                  {isDifferentChatNetwork ? <p className="text-xs text-amber-200">
                    {roomLocale === "he" ? `רשת העסקה היא ${request.network}. שיתוף כתובת בצ׳אט אינו משנה את רשת ההעברה.` : isAr ? `شبكة الصفقة هي ${request.network}. مشاركة عنوان في الشات لا تغيّر شبكة التحويل.` : `This trade settles on ${request.network}. Sharing an address in chat does not change the transfer network.`}
                  </p> : null}
                  {emptyWallet ? <p className="text-xs text-gray-300">{roomText(roomLocale, isAr ? "ألصق عنوان المحفظة بعد اسم الشبكة، ثم أرسل الرسالة." : "Paste the wallet address after the network, then send your message.", "Paste the wallet address after the network, then send your message.")}</p> : null}

                  <p id="trade-chat-safety" className="flex items-start gap-2 border-t border-white/10 pt-2 text-xs leading-relaxed text-amber-100">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isOwnerChat
                        ? isCashTrade ? null : (roomLocale === "he" ? "לא שולחים פרטי משיכה בצ׳אט." : isAr ? "لا ترسل بيانات السحب في المحادثة." : "Keep withdrawal credentials out of chat.")
                        : roomText(roomLocale, isAr ? "خلي المحادثة هنا ولا تشارك بيانات التواصل." : "Keep contact details private. Chat inside this trade.", "Keep contact details private. Chat inside this trade.")}
                      {isCardlessAtmTrade ? (roomLocale === "he" ? " פרטי משיכה רק בשלב המוגן. אין לשלוח תמונות או קבלות." : isAr ? " بيانات السحب في الخطوة المحمية فقط، دون صور أو إيصالات." : " Use the protected step for withdrawal details. No photos or receipts.") : null}
                      {isFaceToFaceTrade ? (roomLocale === "he" ? " מאשרים תשלום במזומן בשלב המוגן. אין לשלוח תמונות או קבלות." : isAr ? " أكّد الدفع النقدي في الخطوة المحمية دون صور أو إيصالات." : " Confirm cash payments in the protected step. No photos or receipts.") : null}
                    </span>
                  </p>
                  {chatErrorMessage ? (
                    <ActionFeedback revealKey={chatErrorMessageFeedbackKey} role="alert" id="trade-chat-error"   data-testid="trade-chat-error" className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm leading-5 text-red-100">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{currencyText(chatErrorMessage)}</span>
                    </ActionFeedback>
                  ) : null}
                  {chatNotice ? <p role="status" className="text-xs text-emerald-300">{currencyText(chatNotice)}</p> : null}

                </form>
                )}
              </CardContent>
            </Card>

          </div>
          <div data-testid="trade-supporting-records" className="min-w-0 space-y-2 lg:col-start-1">


            <details data-testid="trade-progress-details" className="alpha-trade-progress rounded-xl border border-white/10 bg-black/65 px-3 backdrop-blur-md">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm text-white">
            <span className="min-w-0 truncate">
              <span className="text-[#9CA3AF]">{roomText(roomLocale, isAr ? "الخطوة الحالية" : "Current step", "Current step")}: </span>
              <span className="font-semibold text-[#FDE68A]">{currencyText(tradeStepLabel(tradeSteps[currentStepIndex], isAr, request.priceMode === "buyer_offer", roomLocale))}</span>
            </span>
            <span className="shrink-0 text-xs text-[#C9A227]"><bdi dir="ltr">{progressPercent}{isAr ? "٪" : "%"}</bdi></span>
            <ChevronDown className="h-4 w-4 text-[#C9A227]" aria-hidden="true" />
          </summary>
          <div className="mt-3 space-y-2">
            <div className="alpha-progress h-1.5 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              <div className="alpha-progress__fill" style={{ width: `${progressPercent}%` }} />
            </div>
            <div className="alpha-trade-step-grid">
              {tradeSteps.map((step, index) => (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => setSelectedStep(step.id)}
                  className="alpha-trade-step"
                  data-state={index === currentStepIndex ? "current" : index < currentStepIndex ? "complete" : "upcoming"}
                  aria-current={index === currentStepIndex ? "step" : undefined}
                  aria-pressed={selectedStep === step.id}
                >
                  <span className="alpha-trade-step__icon" aria-hidden="true">{index < currentStepIndex ? <CheckCircle2 className="h-5 w-5" /> : step.icon}</span>
                  <span>{currencyText(tradeStepLabel(step, isAr, request.priceMode === "buyer_offer", roomLocale))}</span>
                </button>
              ))}
            </div>
            {selectedStepEvent ? <p className="text-xs text-[#9CA3AF]">{currencyText(timelineEventLabel(selectedStepEvent, isAr, roomLocale))}</p> : null}
          </div>
        </details>


            {!isCashTrade ? (
            <details data-testid="trade-evidence-details" open={(canShowBuyerReceipt && !showCurrentReceipt) || sellerEvidenceUploadOpen || Boolean(request.sellerEvidence) || room.hasOpenDispute} className="rounded-xl border border-white/10 bg-[#0B0B0B]/90 px-3">
              <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">{roomText(roomLocale, isAr ? "قسم الإثبات" : "Evidence", "Evidence")}<ChevronDown className="ms-auto h-4 w-4" aria-hidden="true" /></summary>
              <div id={showCurrentReceipt ? undefined : "evidence"} ref={showCurrentReceipt ? undefined : evidenceSectionRef} tabIndex={-1} className="scroll-mt-24 outline-none">
              <CardContent className="grid gap-2 px-0 pb-3 text-sm sm:grid-cols-2">
                {!showCurrentReceipt ? <>
                <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                  <p className="font-medium text-white">{roomText(roomLocale, isAr ? "إيصال دفع المشتري" : "Buyer Payment Receipt", "Buyer Payment Receipt")}</p>
                  {canShowBuyerReceipt ? (
                    <TradeEvidenceViewer key={request.buyerEvidence!.id} requestId={request.id} evidence={request.buyerEvidence!} isAr={isAr} />
                  ) : (
                    <p className="mt-2 text-[#9CA3AF]">
                      {isSeller && request.status === "accepted"
                        ? (roomText(roomLocale, isAr ? "سيظهر إيصال المشتري هنا بعد إرسال الدفع." : "The buyer receipt will appear here after payment is submitted.", "The buyer receipt will appear here after payment is submitted."))
                        : (roomText(roomLocale, isAr ? "لم يتم الرفع بعد." : "Not uploaded yet.", "Not uploaded yet."))}
                    </p>
                  )}
                </div>
                </> : null}
                <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                  <p className="font-medium text-white">{roomText(roomLocale, isAr ? "إثبات البائع" : "Seller Release Proof", "Seller Release Proof")}</p>
                  {request.sellerEvidence ? (
                    <TradeEvidenceViewer key={request.sellerEvidence.id} requestId={request.id} evidence={request.sellerEvidence} isAr={isAr} />
                  ) : (
                    <p className="mt-2 text-[#9CA3AF]">
                      {(roomText(roomLocale, isAr ? "لم يتم الرفع بعد." : "Not uploaded yet.", "Not uploaded yet."))}
                    </p>
                  )}
                  {actorSide === "seller" && sellerEvidenceUploadOpen && primaryAction?.mode !== "upload" ? (
                    <div className="mt-3 space-y-2">
                      <p className="text-xs text-[#9CA3AF]">
                        {currencyText(sellerEvidenceRequired
                          ? (roomText(roomLocale, isAr ? "رفع الإثبات مطلوب قبل تأكيد إرسال USDT." : "Seller evidence is required before marking USDT sent.", "Seller evidence is required before marking USDT sent."))
                          : (roomText(roomLocale, isAr ? "يمكنك رفع إثبات اختياري قبل تأكيد إرسال USDT." : "You may upload optional evidence before marking USDT sent.", "You may upload optional evidence before marking USDT sent.")))}
                      </p>
                      <Input
                        ref={sellerEvidenceInputRef}
                        disabled={actionBusy || Boolean(evidenceBusy)}
                        type="file"
                        tabIndex={-1}
                        accept=".png,.jpg,.jpeg,.webp,.pdf"
                        className="sr-only"
                        aria-label={roomText(roomLocale, isAr ? "اختيار إثبات إرسال USDT" : "Choose USDT release proof", "Choose USDT release proof")}
                        onChange={(event) => setSellerEvidenceFile(event.target.files?.[0] ?? null)}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="exchange-secondary"
                        className="min-h-11 w-full"
                        disabled={actionBusy || Boolean(evidenceBusy)}
                        onClick={() => sellerEvidenceInputRef.current?.click()}
                      >
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        {sellerEvidenceFile
                          ? (roomText(roomLocale, isAr ? "تغيير الملف" : "Change File", "Change File"))
                          : (roomText(roomLocale, isAr ? "اختيار إثبات البائع" : "Choose Seller Proof", "Choose Seller Proof"))}
                      </Button>
                      {sellerEvidenceFile ? (
                        <div className="space-y-2">
                          <p className="text-xs text-[#C9A227]">
                            {roomText(roomLocale, isAr ? "الملف المحدد" : "Selected file", "Selected file")}: <bdi dir="ltr">{currencyText(sellerEvidenceFile.name)}</bdi>
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="exchange-secondary" onClick={() => {
                              setSellerEvidenceFile(null);
                              if (sellerEvidenceInputRef.current) sellerEvidenceInputRef.current.value = "";
                            }}>
                              {roomText(roomLocale, isAr ? "إزالة الملف" : "Remove File", "Remove File")}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#9CA3AF]">
                          {roomText(roomLocale, isAr ? "اختر ملفًا للرفع. يمكنك الاستبدال لاحقًا قبل المتابعة." : "Choose a file to upload. You can replace it before continuing.", "Choose a file to upload. You can replace it before continuing.")}
                        </p>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="exchange-secondary"
                        loading={evidenceBusy === "seller"}
                        loadingLabel={roomText(roomLocale, isAr ? "جارٍ الرفع..." : "Uploading...", "Uploading...")}
                        disabled={!sellerEvidenceFile || actionBusy || Boolean(evidenceBusy)}
                        onClick={() => void handleUploadEvidence("seller")}
                      >
                        {request.sellerEvidence
                          ? (roomText(roomLocale, isAr ? "استبدال الرفع" : "Replace Upload", "Replace Upload"))
                          : (roomText(roomLocale, isAr ? "رفع إثبات البائع" : "Upload Seller Evidence", "Upload Seller Evidence"))}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </CardContent>
              </div>
            </details>
            ) : null}

            <div id={isCashTrade ? "evidence" : undefined} ref={isCashTrade ? evidenceSectionRef : undefined} tabIndex={-1}>
              <details open={!isCashTrade && Boolean(room.releaseDeadlineActive)} className="group rounded-2xl border border-white/10 bg-[#0B0B0B]/90 p-4">
                <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#C9A227]" />
                  {currencyText(isCashTrade ? (roomText(roomLocale, isAr ? "كيفية إتمام الصفقة · لا يلزم رفع صورة" : "How this trade works · No photo required", "How this trade works · No photo required")) : (roomText(roomLocale, isAr ? "مهلة إصدار USDT" : "USDT Release Deadline", "USDT Release Deadline")))}
                  <ChevronDown className="ms-auto h-4 w-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="mt-3 space-y-3 text-sm text-[#D1D5DB]">
                  {isCashTrade ? (
                    <>
                      <p className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-emerald-100">
                        {currencyText(isFaceToFaceTrade
                          ? (roomText(roomLocale, isAr ? "💵 يسلّم المشتري إجمالي النقد ← يؤكد البائع استلامه دون انتظار زر المشتري ← يرسل USDT إلى المحفظة الظاهرة ← ✅ يكمل الصفقة." : "💵 Buyer hands over the full cash total → Seller confirms receipt without waiting for the buyer’s button → Seller sends USDT to the revealed wallet → ✅ Complete trade.", "💵 Buyer hands over the full cash total → Seller confirms receipt without waiting for the buyer’s button → Seller sends USDT to the revealed wallet → ✅ Complete trade."))
                          : roomText(roomLocale, isAr
                          ? "استخدم بيانات السحب المحمية. أكّد فقط بعد استلام كامل النقد، ثم أرسل USDT للمحفظة الظاهرة وأكمل الصفقة."
                          : "Use the protected withdrawal details. Confirm only after collecting the full cash amount. Then send USDT to the revealed wallet and complete the trade.", "Use the protected withdrawal details. Confirm only after collecting the full cash amount. Then send USDT to the revealed wallet and complete the trade."))}
                      </p>
                      <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-amber-100">
                        {roomText(roomLocale, isAr
                          ? "لا يحتاج أي طرف إلى رفع صورة. يظل عنوان محفظة المشتري مخفيًا عن البائع حتى يؤكد البائع استلام النقد فعليًا."
                          : "Neither side uploads a photo. The buyer wallet stays hidden from the seller until the seller confirms actual cash receipt.", "Neither side uploads a photo. The buyer wallet stays hidden from the seller until the seller confirms actual cash receipt.")}
                      </p>
                    </>
                  ) : room.releaseDeadlineActive && timeRemainingSeconds !== null ? (
                    <div className={`rounded-xl border p-4 ${
                      deadlineCritical
                        ? "border-red-500/40 bg-red-500/15 text-red-100"
                        : deadlineWarning
                          ? "border-amber-500/45 bg-amber-500/15 text-amber-100"
                          : "border-[#C9A227]/35 bg-[#C9A227]/10 text-[#FDE68A]"
                    }`}>
                      <p className="text-xs uppercase tracking-[0.14em]">{roomText(roomLocale, isAr ? "الوقت المتبقي" : "Time Remaining", "Time Remaining")}</p>
                      <p className="mt-1 text-3xl font-bold">{currencyText(formatDuration(timeRemainingSeconds))}</p>
                      {(room.releaseDeadlineOverdue || room.isOverdue) ? <p className="mt-2 text-sm text-red-200">{roomText(roomLocale, isAr ? "انتهت المهلة — تم وضع الصفقة كمتأخرة." : "Deadline reached — trade is overdue.", "Deadline reached — trade is overdue.")}</p> : null}
                    </div>
                  ) : (
                    <p>{currencyText(roomText(roomLocale, isAr ? "سيبدأ عداد 45 دقيقة بعد تأكيد استلام الدفع وبدء مرحلة إصدار USDT." : "The 45-minute timer starts when seller confirms funds and enters USDT release stage.", "The 45-minute timer starts when seller confirms funds and enters USDT release stage."))}</p>
                  )}
                  {!isCashTrade ? (
                    <p className="rounded-xl border border-[#6CAEFF]/30 bg-[#6CAEFF]/10 p-3">
                      {currencyText(roomText(roomLocale, isAr ? "تذكير الإرسال: يرسل البائع USDT فقط بعد تأكيد الدفع داخل Alpha Exchange." : "Release reminder: The seller sends USDT only after confirming payment inside Alpha Exchange.", "Release reminder: The seller sends USDT only after confirming payment inside Alpha Exchange."))}
                    </p>
                  ) : null}
                  {!isCashTrade && room.releaseDeadlineActive ? (
                    <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-100">
                      {currencyText(isSeller
                        ? (roomText(roomLocale, isAr
                            ? "يجب إكمال الصفقة قبل انتهاء المؤقت. قد يؤثر التأخير المتكرر أو عدم إرسال الأموال في سمعتك كبائع وعروضك المستقبلية، وقد يؤدي إلى مراجعة إدارية."
                            : "You must complete this trade before the timer expires. Repeated delays or failure to deliver funds may affect your seller reputation, future listings, and may result in administrative review.", "You must complete this trade before the timer expires. Repeated delays or failure to deliver funds may affect your seller reputation, future listings, and may result in administrative review."))
                        : (roomText(roomLocale, isAr
                            ? "تحقق من محفظتك. يجب على البائع تأكيد إرسال USDT وإكمال الصفقة. إذا ظهرت مشكلة، تواصل معه أو افتح نزاعًا."
                            : "Check your wallet. The seller must confirm USDT delivery and complete the trade. If there is a problem, contact the seller or open a dispute.", "Check your wallet. The seller must confirm USDT delivery and complete the trade. If there is a problem, contact the seller or open a dispute.")))}
                    </p>
                  ) : null}
                </div>
              </details>

            </div>


            <details className="group rounded-2xl border border-white/10 bg-[#0B0B0B]/90 p-4">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 font-semibold">
                {roomText(roomLocale, isAr ? "الخط الزمني للصفقة" : "Trade Timeline", "Trade Timeline")}
                <span className="ms-auto text-xs font-normal text-[#9CA3AF]">{formatMoneyNumber(activeTimeline.length)}</span><ChevronDown className="h-4 w-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="mt-3 space-y-2">
                {visibleTimeline.length ? (
                  visibleTimeline.map(({ event, count }) => (
                    <div key={event.id} className="flex gap-3 rounded-xl border border-white/10 bg-black/20 p-3 text-sm">
                      <div className="mt-1 h-2.5 w-2.5 rounded-full bg-[#C9A227]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-white">{currencyText(timelineEventLabel(event, isAr, roomLocale))}</p>
                          {count > 1 ? <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-xs text-[#D1D5DB]">×{formatMoneyNumber(count)}</span> : null}
                        </div>
                        <p className="text-xs text-[#9CA3AF]">{new Date(event.createdAt).toLocaleString(dateLocale)}</p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-[#9CA3AF]">{roomText(roomLocale, isAr ? "لا توجد أحداث بعد." : "No timeline events yet.", "No timeline events yet.")}</p>
                )}
                {activeTimeline.length > 4 ? (
                  <Button type="button" size="sm" variant="exchange-secondary" className="w-full" onClick={() => setShowAllTimeline((value) => !value)}>
                    {currencyText(showAllTimeline
                      ? (roomText(roomLocale, isAr ? "عرض أحدث التحديثات فقط" : "Show Latest Updates Only", "Show Latest Updates Only"))
                      : (roomText(roomLocale, isAr ? `عرض كل التحديثات (${activeTimeline.length})` : `Show All Updates (${activeTimeline.length})`, "Show All Updates ({0})", [activeTimeline.length])))}
                  </Button>
                ) : null}
              </div>
            </details>
            <Card className="border-white/10 bg-[#0B0B0B]/90">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4 text-[#C9A227]" />{roomText(roomLocale, isAr ? "سلامة الصفقة" : "Trade Safety", "Trade Safety")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm text-[#D1D5DB]">
                {isFaceToFaceTrade ? (
                  <>
                    <p>{roomText(roomLocale, isAr ? "التقِ في مكان عام وآمن. يمكن لأي طرف تأكيد استلام البائع كامل النقد لإظهار المحفظة. البائع وحده يُكمل الصفقة." : "Meet in a safe public place. Either participant can confirm that the seller received the full cash total. This reveals the wallet; only the seller can complete the trade.", "Meet in a safe public place. Either participant can confirm that the seller received the full cash total. This reveals the wallet; only the seller can complete the trade.")}</p>
                    <p>{currencyText(roomText(roomLocale, isAr ? "البائع وحده يكمل الصفقة بعد إرسال كامل USDT إلى عنوان المشتري الصحيح." : "Only the seller completes the trade, after sending the full USDT amount to the correct buyer wallet.", "Only the seller completes the trade, after sending the full USDT amount to the correct buyer wallet."))}</p>
                  </>
                ) : isCardlessAtmTrade ? (
                  <>
                    <p>{roomText(roomLocale, isAr ? "احتفظ بالرمز في القسم المحمي ولا ترسله في المحادثة. تظهر المحفظة بعد تأكيد البائع استلام النقد." : "Keep the code in the protected panel. Never send it in chat. The wallet appears after the seller confirms cash collection.", "Keep the code in the protected panel. Never send it in chat. The wallet appears after the seller confirms cash collection.")}</p>
                    <p>{roomText(roomLocale, isAr ? "بعد مشاركة البيانات لا يمكن الإلغاء العادي. افتح نزاعًا إذا ظهرت مشكلة." : "Once the details are shared, normal cancellation is locked. Open a dispute if anything goes wrong.", "Once the details are shared, normal cancellation is locked. Open a dispute if anything goes wrong.")}</p>
                  </>
                ) : (
                  <>
                    <p>{currencyText(roomText(roomLocale, isAr ? "على البائع التأكد بنفسه من وصول كامل المبلغ إلى حسابه، ثم إرسال USDT. تأكيد الدفع هنا لا ينفذ التحويل تلقائيًا." : "The seller must check that the full payment reached their account, then send USDT. Confirming payment here does not transfer USDT automatically.", "The seller must check that the full payment reached their account, then send USDT. Confirming payment here does not transfer USDT automatically."))}</p>
                    <p>{roomText(roomLocale, isAr ? "لا ترسل أي دفعة خارج مسار الصفقة المعتمد." : "Never send payment outside the Alpha Exchange process.", "Never send payment outside the Alpha Exchange process.")}</p>
                  </>
                )}
              </CardContent>
            </Card>

            {room.sellerCommissionDueCount > 0 && isSeller ? (
              <Card className="commission-surface border-amber-500/30 bg-amber-500/10">
                <CardHeader>
                  <CardTitle className="commission-notice flex items-center gap-2 text-base"><AttentionSiren />{roomText(roomLocale, isAr ? "عمولة مستحقة" : "Commission Due", "Commission Due")}</CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-[#FDE68A]">
                  <p className="commission-notice">{currencyText(roomText(roomLocale, isAr ? `عدد العمولات غير المدفوعة: ${room.sellerCommissionDueCount}` : `Pending commissions: ${room.sellerCommissionDueCount}`, "Pending commissions: {0}", [room.sellerCommissionDueCount]))}</p>
                  <p className="mt-1">{currencyText(roomText(roomLocale, isAr ? `المبلغ الإجمالي: ${formatUsdtAmount(room.sellerCommissionDueAmount)}` : `Total due: ${formatUsdtAmount(room.sellerCommissionDueAmount)}`, "Total due: {0}", [formatUsdtAmount(room.sellerCommissionDueAmount)]))}</p>
                  <p className="mt-1">{moneyText(roomText(roomLocale, isAr ? `الدفع الحالي: ${formatUsdtAmount(room.sellerPayableCommissionAmount)}` : `Current payment: ${formatUsdtAmount(room.sellerPayableCommissionAmount)}`, "Current payment: {0}", [formatUsdtAmount(room.sellerPayableCommissionAmount)]))}</p>
                  <p className="mt-1 text-xs text-amber-100">{roomText(roomLocale, isAr ? "سدّد جميع العمولات المستحقة لقبول طلب جديد أو نشر عرض جديد. تبقى الطلبات محفوظة ويمكنك إكمال صفقاتك الحالية." : "Pay all outstanding commission before accepting new requests or creating listings. Requests stay saved and existing trades can continue.", "Pay all outstanding commission before accepting new requests or creating listings. Requests stay saved and existing trades can continue.")}</p>
                  <Button variant="exchange" type="button" size="sm" className="mt-2" disabled={!room.sellerPayableCommissionId} onClick={() => openCommissionPayNow(room.sellerPayableCommissionId)}>
                    <span aria-hidden="true">💳</span>{roomText(roomLocale, isAr ? "ادفع الآن" : "Pay Now", "Pay Now")}
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="exchange-secondary" onClick={() => router.push("/usdt-exchange")}>
                {roomText(roomLocale, isAr ? "العودة إلى السوق" : "Back to Exchange", "Back to Exchange")}
              </Button>
              <Link href="/dashboard" locale={locale} className="exchange-action-secondary inline-flex min-h-11 items-center justify-center rounded-full px-6 text-sm font-medium">
                {roomText(roomLocale, isAr ? "لوحة التحكم" : "Dashboard", "Dashboard")}
              </Link>
            </div>
          </div>
        </div> : null}

        {errorMessage ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-[#FCA5A5]">
            <div className="flex items-center gap-2">
              <Clock3 className="h-4 w-4" />
              <span>{currencyText(errorMessage)}</span>
            </div>
          </div>
        ) : null}
      </div>
      {!showSuccessScreen ? <TradeRoomMobileNavigation
        onAction={() => actionRequiredRef.current && revealTradeRoomDeepLinkTarget(actionRequiredRef.current)}
        onChat={() => chatSectionRef.current && revealTradeRoomDeepLinkTarget(chatSectionRef.current)}
      /> : null}
    </main>
  );
}
