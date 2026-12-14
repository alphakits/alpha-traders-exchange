import { MAX_SELLER_ACTIVE_TRADES } from "@/lib/requestable-listing";
import { listingAmountIssue } from "@/lib/trade-amount";
import { readTradeChatLocation } from "@alpha-traders/contracts";
import { canBuyerCancelTrade, canSellerCancelTrade, canSellerDeclineTrade } from "@/lib/trade-room-actions";
import { areTradeAmountsLocked } from "@/lib/trade-amount-lock";
import { mobileMarketplaceAccessError } from "@/lib/mobile-api";
import { PrivateContactError } from "@/lib/buyer-contact";
import type {
  MobileApiErrorCode,
  MobileLocale,
  MobileTradeDetail,
  MobileTradeMessage,
  MobileTradeSummary,
} from "@alpha-traders/contracts";
import { canonicalizeNonNegativeTradeAmount, getTradeAmountAdjustmentCount, MAX_TRADE_AMOUNT_ADJUSTMENTS, isNegotiatingQuantityFixed, isTradeChatOpen, localizeCardlessWithdrawalMessage, tradeChatStatus } from "@alpha-traders/contracts";
import { tradeChatPublicId, tradeChatSender, type TradeChatContext } from "@/lib/trade-chat-presentation";
import type { TradeRoomData } from "@/lib/alpha-exchange-store";
import { DIRECT_CONTACT_CONTENT_ERROR } from "@/lib/privacy-redaction";
import {
  isBankTransferPaymentMethod,
  isBankDetailsDisclosureStage,
  isFaceToFacePaymentMethod,
  isCashTradeCompletionAvailable,
  isSellerTradeCompletionAvailable,
  isCashTradePaymentMethod,
  isCashTradeUsdtSentConfirmationAvailable,
} from "@/lib/marketplace-payment-methods";
import { localizeTradeRoomSystemMessage } from "@/lib/trade-room-system-message-localization";
import type { PurchaseRequest, TradeChatMessage } from "@/types/alpha-exchange";

export function isMobileTradeParticipant(request: PurchaseRequest, userId: string) {
  return request.buyerId === userId || request.sellerId === userId;
}

export function toMobileTradeSummary(request: PurchaseRequest, userId: string): MobileTradeSummary {
  const pricePerUsdt = request.pricePerUsdt || request.listingPriceAtRequest || "0";
  return {
    feePolicyVersion: request.feePolicyVersion,
    commissionCalculationVersion: request.commissionCalculationVersion,
    amountAdjustmentCount: getTradeAmountAdjustmentCount(request),
    counterPrices: request.counterPrices,
    termsProposal: request.termsProposal,
    id: request.id,
    displayNumber: request.displayNumber,
    side: request.buyerId === userId ? "buyer" : "seller",
    status: request.status,
    usdtAmount: request.usdtAmount,
    fiatAmount: request.fiatAmount,
    pricePerUsdt,
    listingPriceAtRequest: request.listingPriceAtRequest || pricePerUsdt,
    priceMode: request.priceMode === "buyer_offer" ? "buyer_offer" : "listing_price",
    currency: request.currency,
    network: request.network,
    paymentMethod: request.paymentMethod,
    bankName: request.bankName,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

export function toMobileTradeMessage(
  message: TradeChatMessage,
  userId: string,
  locale: MobileLocale,
  context?: TradeChatContext,
): MobileTradeMessage {
  const sender = message.kind === "system"
    ? "system"
    : message.senderUserId === userId
      ? "you"
      : "counterparty";
  const identity = context ? tradeChatSender(message, context) : undefined;
  const location = message.deletedAt ? undefined : readTradeChatLocation(message.location);
  return {
    sender,
    ...(context && message.kind !== "system" ? {
      senderPublicId: identity?.publicId,
      // Keep older installed clients compatible with their role-label map.
      participantRole: identity?.role === "owner" ? "support" : identity?.role,
      isOwnerMessage: identity?.role === "owner",
      status: tradeChatStatus(message, context.request),
    } : {}),
    ...(location ? { location } : {}),
    ...(message.credentialKind === "cardless_code" ? { credentialKind: "cardless_code" as const } : {}),
    message: message.kind === "system"
      ? localizeTradeRoomSystemMessage(message.message, locale).text
      : message.credentialKind === "cardless_code"
        ? localizeCardlessWithdrawalMessage(message.message, locale)
        : location ? (locale === "ar" ? "تمت مشاركة نقطة لقاء. افتح غرفة الصفقة على الموقع لعرض الموقع وأزرار الملاحة." : "Meeting location shared. Open this Trade Room on the website to view the location and navigation buttons.") : message.message,
    createdAt: message.createdAt,
  };
}

type MobileTradeActionContext = {
  canOpenDispute: boolean;
  hasOpenDispute: boolean;
  sellerCommissionDueCount?: number;
  listing?: TradeRoomData["listing"];
};

export function toMobileTradeActions(
  request: PurchaseRequest,
  userId: string,
  context: MobileTradeActionContext = { canOpenDispute: false, hasOpenDispute: false },
): MobileTradeDetail["actions"] {
  const isBuyer = request.buyerId === userId;
  const isSeller = request.sellerId === userId;
  const isCashTrade = isCashTradePaymentMethod(request.paymentMethod);
  const canProgress = request.termsProposal?.status !== "pending";
  const listing = context.listing;
  const hasCapacity = (listing?.sellerActiveTradeCount ?? 0) - (request.usdtDemandId ? 1 : 0) < MAX_SELLER_ACTIVE_TRADES;
  const actions: MobileTradeDetail["actions"] = {
    canAccept: isSeller && canProgress && request.status === "pending" && hasCapacity
      && (listing === undefined || Boolean(listing && !listingAmountIssue(listing, request.usdtAmount)))
      && !(context.sellerCommissionDueCount && context.sellerCommissionDueCount > 0),
    canDecline: canSellerDeclineTrade(request, userId),
    canCancel: canBuyerCancelTrade(request, userId) || (request.status !== "pending" && canSellerCancelTrade(request, userId)),
    canAdjustAmounts: (isBuyer || isSeller) && !context.hasOpenDispute && !areTradeAmountsLocked(request),
    canViewBankDetails: isBuyer && canProgress
      && Boolean(request.sellerBankAccountId)
      && isBankTransferPaymentMethod(request.paymentMethod)
      && isBankDetailsDisclosureStage(request.status),
    canMarkPaymentSent: isBuyer && canProgress
      && isCashTrade
      && (request.status === "accepted" || (isFaceToFacePaymentMethod(request.paymentMethod) && request.status === "payment_sent")),
    canConfirmPreparedCardlessCode: isBuyer && canProgress && request.paymentMethod === "Cardless ATM Withdrawal"
      && request.status === "accepted" && request.cardlessCodeAwaitingBuyerConfirmation === true
      && Boolean(request.messages?.some(message => message.credentialKind === "cardless_code")),
    canUploadPaymentEvidence: isBuyer && canProgress
      && request.status === "accepted"
      && !isCashTrade,
    canConfirmFunds: isSeller && canProgress && !context.hasOpenDispute
      && (request.status === "payment_sent" || (isFaceToFacePaymentMethod(request.paymentMethod) && request.status === "accepted")),
    canBeginRelease: isSeller && canProgress
      && request.status === "funds_received"
      && !isCashTrade,
    canMarkUsdtSent: isSeller && canProgress
      && !isSellerTradeCompletionAvailable(request.paymentMethod, request.status)
      && isCashTradeUsdtSentConfirmationAvailable(request.paymentMethod, request.status),
    canUploadReleaseEvidence: isSeller && canProgress
      && request.status === "usdt_release_pending"
      && !isCashTrade,
    // Retain the wire field for installed clients; receipt confirmation must
    // never grant buyers the seller's settlement action.
    canConfirmReceived: false,
    canCompleteTrade: isSeller && canProgress && isSellerTradeCompletionAvailable(request.paymentMethod, request.status),
    canReportPartialCashDelivery: isSeller && !context.hasOpenDispute && canProgress && !request.usdtDemandId && !request.usdtDemandOfferId
      && isFaceToFacePaymentMethod(request.paymentMethod) && isSellerTradeCompletionAvailable(request.paymentMethod, request.status)
      && getTradeAmountAdjustmentCount(request) < MAX_TRADE_AMOUNT_ADJUSTMENTS,
    canCompleteFaceToFace: isSeller && canProgress
      && isCashTradeCompletionAvailable(request.paymentMethod, request.status),
    canOpenDispute: isBuyer && context.canOpenDispute && !context.hasOpenDispute,
    canSubmitReview: isBuyer
      && ["review_open", "completed", "locked"].includes(request.status)
      && !request.buyerReview,
    canReviewBuyer: isSeller && ["completed", "review_open", "locked"].includes(request.status) && !request.sellerBuyerReview,
    canRespondToReview: isSeller
      && Boolean(request.buyerReview)
      && request.buyerReview?.hidden !== true
      && !request.sellerResponse,
  };
  if (request.bankTransferProvider === "wise") return { ...actions, canAccept: false, canDecline: false, canCancel: false, canAdjustAmounts: false,
    canViewBankDetails: false, canMarkPaymentSent: false, canConfirmPreparedCardlessCode: false, canUploadPaymentEvidence: false,
    canConfirmFunds: false, canBeginRelease: false, canMarkUsdtSent: false, canUploadReleaseEvidence: false,
    canCompleteTrade: false, canCompleteFaceToFace: false };
  return actions;
}

export function canExposeBuyerWalletToMobileParticipant(request: PurchaseRequest, userId: string) {
  if (request.buyerId === userId) return true;
  if (request.sellerId !== userId) return false;
  return ["funds_received", "usdt_release_pending", "usdt_sent", "review_open", "completed", "locked"].includes(request.status);
}

export function toMobileTradeDetail(
  room: TradeRoomData,
  userId: string,
  locale: MobileLocale,
): MobileTradeDetail {
  const request = room.request;
  const side = request.buyerId === userId ? "buyer" : "seller";
  const isBuyer = side === "buyer";
  const availableAmount = canonicalizeNonNegativeTradeAmount(room.listing?.availableAmount);
  const maximumTrade = canonicalizeNonNegativeTradeAmount(room.listing?.maximumTrade || room.listing?.availableAmount);
  const liveMaximumCounterUsdt = availableAmount !== null && maximumTrade !== null
    ? String(Math.min(Number(availableAmount), Number(maximumTrade))) : undefined;
  const buyerReview = request.buyerReview
    ? {
        rating: request.buyerReview.rating,
        comment: request.buyerReview.comment,
        createdAt: request.buyerReview.createdAt,
        ...(request.sellerResponse
          ? {
              sellerResponse: {
                message: request.sellerResponse.message,
                createdAt: request.sellerResponse.createdAt,
              },
            }
          : {}),
      }
    : undefined;
  return {
    ...toMobileTradeSummary(request, userId),
    ...(!isBuyer && room.sellerCommissionDueCount > 0 ? { sellerCommissionDue: { count: room.sellerCommissionDueCount, amount: room.sellerCommissionDueAmount } } : {}),
    ...(request.completionReceipt ? { completionReceipt: request.completionReceipt } : {}),
    counterpartyDisplayName: tradeChatPublicId(room, isBuyer ? "seller" : "buyer"),
    participants: { buyerPublicId: tradeChatPublicId(room, "buyer"), sellerPublicId: tradeChatPublicId(room, "seller") },
    chatOpen: isTradeChatOpen(request),
    quantityFixed: isNegotiatingQuantityFixed(request),
    liveListingPrice: room.listing?.price,
    liveMinimumCounterUsdt: canonicalizeNonNegativeTradeAmount(room.listing?.minimumTrade) ?? undefined,
    liveMaximumCounterUsdt,
    receivingWalletAddress: canExposeBuyerWalletToMobileParticipant(request, userId)
      ? request.buyerReceivingWalletAddress
      : undefined,
    timeline: (request.timeline ?? []).map((entry) => ({
      type: entry.type,
      createdAt: entry.createdAt,
    })),
    messages: (["completed", "review_open", "locked"].includes(request.status) ? room.messages : room.messages.slice(-100))
      .map((message) => toMobileTradeMessage(message, userId, locale, room)),
    hasBuyerEvidence: Boolean(request.buyerEvidence),
    hasSellerEvidence: Boolean(request.sellerEvidence),
    deadlineAt: room.deadlineAt,
    timeRemainingSeconds: room.timeRemainingSeconds,
    hasOpenDispute: room.hasOpenDispute,
    ...(buyerReview ? { buyerReview } : {}),
    ...(request.sellerBuyerReview ? { sellerBuyerReview: { rating: request.sellerBuyerReview.rating, comment: request.sellerBuyerReview.comment, createdAt: request.sellerBuyerReview.createdAt } } : {}),
    actions: toMobileTradeActions(request, userId, {
      canOpenDispute: room.canOpenDispute,
      hasOpenDispute: room.hasOpenDispute,
      sellerCommissionDueCount: room.sellerCommissionDueCount,
      listing: room.listing,
    }),
  };
}

export function mobileTradeErrorCode(error: unknown): MobileApiErrorCode | null {
  const access = mobileMarketplaceAccessError(error);
  if (access) return access.code;
  if (error instanceof PrivateContactError) return "PRIVATE_CONTACT_REQUIRED";
  const code = typeof error === "object" && error
    ? String((error as { code?: unknown }).code ?? "")
    : "";
  const isTradeBlocked = error instanceof Error && error.name === "TradeBlockedError";
  if (isTradeBlocked) {
    if (code === "cardless-verification-required" || code === "CARDLESS_DETAILS_REQUIRED" || code === "CARDLESS_PAYMENT_AMOUNT_MISMATCH") return "CARDLESS_DETAILS_REQUIRED";
    if (code === "AWAITING_BUYER_CONFIRMATION") return "AWAITING_BUYER_CONFIRMATION";
    if (code === "ACTIVE_TRADE_EXISTS") return "ACTIVE_TRADE_EXISTS";
    if (code === "PURCHASE_REQUEST_ALREADY_SUBMITTED") return "PURCHASE_REQUEST_ALREADY_SUBMITTED";
    if (code === "PENDING_BUYER_FEEDBACK") return "PENDING_BUYER_FEEDBACK";
    if (code === "commission-due" || code === "SELLER_COMMISSION_DUE") return "COMMISSION_DUE";
    if (code === "LISTING_SELLER_LOCKED" || code === "listing-not-found" || code === "listing-already-matched" || code === "listing-not-open") {
      return "LISTING_UNAVAILABLE";
    }
    if (code === "safety-acknowledgment-required") return "SAFETY_ACKNOWLEDGEMENT_REQUIRED";
    if (code === "PRICE_OFFER_INVALID_FORMAT" || code === "PRICE_OFFER_ABOVE_MAXIMUM" || code === "PRICE_OFFER_BELOW_MINIMUM" || code === "PRICE_OFFERS_ILS_ONLY") {
      return "PRICE_OFFER_INVALID";
    }
    if (code === "trade-chat-pending") return "TRADE_CHAT_PENDING";
    if (code === "purchase-request-not-found") return "TRADE_NOT_FOUND";
    if (code) return "TRADE_ACTION_NOT_ALLOWED";
  }

  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (!message) return null;
  if (message === "you are not allowed to access trade evidence." || message === "you are not allowed to send trade room messages.") {
    return "TRADE_NOT_FOUND";
  }
  if (message === DIRECT_CONTACT_CONTENT_ERROR.toLowerCase()) return "DIRECT_CONTACT_BLOCKED";
  if (message.includes("message is too long") || message.includes("message or image is required") || message.includes("invalid message request id")) {
    return "MESSAGE_INVALID";
  }
  if (message.includes("trade not found") || message.includes("purchase request not found")) return "TRADE_NOT_FOUND";
  if (message.includes("listing not found") || message.includes("listing is not available") || message.includes("seller is currently unavailable") || message.includes("own listing")) {
    return "LISTING_UNAVAILABLE";
  }
  if (message.includes("trade amount") || message.includes("minimum trade") || message.includes("maximum trade") || message.includes("remaining listing quantity")) {
    return "TRADE_AMOUNT_INVALID";
  }
  if (message.includes("wallet") || message.includes("address beginning") || message.includes("solana") || message.includes("tron")) {
    return "WALLET_ADDRESS_INVALID";
  }
  if (message.includes("payment method")) return "PAYMENT_METHOD_INVALID";
  if (message.includes("safety") || message.includes("face-to-face")) return "SAFETY_ACKNOWLEDGEMENT_REQUIRED";
  if (message.includes("offer price") || message.includes("price offer")) return "PRICE_OFFER_INVALID";
  if (message.includes("evidence") || message.includes("file type") || message.includes("file payload")) return "EVIDENCE_INVALID";
  if (message.includes("dispute reason")) return "DISPUTE_INVALID";
  if (message.includes("review comment") || message.includes("rating must") || message.includes("response message")) return "REVIEW_INVALID";
  if (message.includes("open dispute already exists")) return "TRADE_ACTION_NOT_ALLOWED";
  if (message.includes("review already submitted") || message.includes("response already submitted") || message.includes("cannot reply")) {
    return "TRADE_ACTION_NOT_ALLOWED";
  }
  if (message.includes("not allowed") || message.includes("only after") || message.includes("bank details are available only") || message.includes("only the")) return "TRADE_ACTION_NOT_ALLOWED";
  return null;
}

export function mobileTradeErrorStatus(code: MobileApiErrorCode) {
  if (code === "TRADE_NOT_FOUND") return 404;
  if (code === "WHATSAPP_VERIFICATION_REQUIRED") return 403;
  if (
    code === "TRADE_ACTION_NOT_ALLOWED" || code === "TRADE_CHAT_PENDING"
    || code === "ACTIVE_TRADE_EXISTS"
    || code === "PURCHASE_REQUEST_ALREADY_SUBMITTED"
    || code === "PENDING_BUYER_FEEDBACK"
    || code === "AWAITING_BUYER_CONFIRMATION"
    || code === "COMMISSION_DUE"
    || code === "LISTING_UNAVAILABLE"
    || code === "TRADE_PARTICIPANT_UNAVAILABLE"
  ) return 409;
  return 400;
}
