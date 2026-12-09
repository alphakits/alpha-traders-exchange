import { after } from "next/server";
import { listingDestination, sellerListingWorkspaceDestination } from "@/lib/action-destinations";
import { tradeParticipantAlerts } from "@/lib/trade-participant-alerts";
import { accountNameForViewer } from "@/lib/public-account-identity";
import { tradeProposalNotice } from "@/lib/trade-proposal-notice";
import {
  findUserById,
  getListingBroadcastEmailRecipients,
} from "@/lib/alpha-exchange-store";
import {
  sendMarketplaceEmail,
  type MarketplaceEmailEvent,
  type MarketplaceEmailPayload,
} from "@/lib/marketplace-email-delivery";
import type { MarketplaceListing, PurchaseRequest } from "@/types/alpha-exchange";
import { logEvent } from "@/lib/structured-logging";
import { normalizePreferredLocale } from "@/lib/preferred-locale";
import {
  isCardlessAtmPaymentMethod,
  isCashTradePaymentMethod,
  isFaceToFacePaymentMethod,
} from "@/lib/marketplace-payment-methods";

type EmailRecipient = {
  id: string;
  fullName: string;
  email: string;
  preferredLocale?: "ar" | "en";
};

type LifecycleTradeEmailEvent = Extract<
  MarketplaceEmailEvent,
  | "new_buy_request"
  | "trade_accepted"
  | "trade_rejected"
  | "buyer_payment_sent"
  | "seller_funds_received"
  | "seller_usdt_release_started"
  | "seller_usdt_released"
  | "trade_completed"
  | "trade_cancelled"
>;

type TradeRoomConversationEmailEvent = Extract<
  MarketplaceEmailEvent,
  "trade_room_message" | "trade_room_poke"
>;

export { TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS } from "./marketplace-email-outbox";

function tradePath(requestId: string) {
  return `/trade-room/${encodeURIComponent(requestId)}`;
}

function marketplacePath() {
  return "/usdt-exchange";
}

export function tradeEmailEventForStatus(status: PurchaseRequest["status"]) {
  if (status === "accepted") return "trade_accepted" as const;
  if (status === "declined") return "trade_rejected" as const;
  if (status === "payment_sent") return "buyer_payment_sent" as const;
  if (status === "funds_received") return "seller_funds_received" as const;
  if (status === "usdt_release_pending") return "seller_usdt_release_started" as const;
  if (status === "usdt_sent") return "seller_usdt_released" as const;
  if (status === "completed" || status === "review_open" || status === "locked") return "trade_completed" as const;
  if (status === "cancelled") return "trade_cancelled" as const;
  return null;
}

async function deliver(input: Omit<MarketplaceEmailPayload, "recipientName"> & {
  recipient: EmailRecipient;
  idempotencyKey?: string;
  tradeProposal?: Pick<NonNullable<PurchaseRequest["termsProposal"]>, "id" | "status">;
}) {
  const { recipient, idempotencyKey, ...payload } = input;
  const result = await sendMarketplaceEmail({
    ...payload,
    to: recipient.email,
    recipientId: recipient.id,
    recipientName: recipient.fullName,
    recipientLocale: normalizePreferredLocale(recipient.preferredLocale),
    idempotencyKey,
  });
  if (!result.ok) {
    logEvent("error", {
      event: "marketplace_email_delivery",
      targetUserId: recipient.id,
      outcome: "failed",
      reason: payload.event,
      metadata: {
        deliveryReason: result.reason,
        providerStatus: "providerStatus" in result ? result.providerStatus : undefined,
      },
    });
  }
  return result;
}

function tradeEmailContent(
  event: LifecycleTradeEmailEvent,
  request: PurchaseRequest,
) {
  const referenceLabel = request.tradeId ?? request.id;
  const actionPath = tradePath(request.id);
  const common = {
    event,
    actionPath,
    actionLabel: { ar: "فتح غرفة الصفقة", en: "Open Trade Room" },
    referenceLabel,
  };
  if (event === "new_buy_request") {
    if (request.priceMode === "buyer_offer") {
      return {
        ...common,
        title: tradeParticipantAlerts["New price offer"].title,
        message: {
          ar: `قدّم ${request.buyerName} عرضًا لشراء ${request.usdtAmount} USDT بسعر ₪${request.pricePerUsdt} لكل USDT. وافق على العرض أو ارفضه في غرفة الصفقة.`,
          en: `${request.buyerName} offered ₪${request.pricePerUsdt} per USDT for ${request.usdtAmount} USDT. Accept or decline the offer in the Trade Room.`,
        },
      };
    }
    return {
      ...common,
      title: tradeParticipantAlerts["New trade request"].title,
      message: {
        ar: `طلب ${request.buyerName} شراء ${request.usdtAmount} USDT. راجع الطلب في غرفة الصفقة.`,
        en: `${request.buyerName} requested ${request.usdtAmount} USDT. Review the request in your Trade Room.`,
      },
    };
  }
  if (event === "trade_accepted") {
    if (isFaceToFacePaymentMethod(request.paymentMethod)) {
      const title = request.priceMode === "buyer_offer"
        ? { ar: "تم قبول عرض السعر", en: "Price Offer Accepted" }
        : { ar: "تم قبول صفقة اللقاء الشخصي", en: "Face-to-Face Trade Accepted" };
      return {
        ...common,
        title,
        message: {
          ar: "وافق البائع على صفقة اللقاء الشخصي. أكد تسليم النقد؛ لا يلزم رفع صورة. بعد تأكيد أي طرف استلام البائع للنقد تظهر له محفظتك ليرسل كامل USDT ويكمل الصفقة دون انتظار تأكيد آخر منك.",
          en: "The seller accepted the Face-to-Face trade. Confirm handing over the cash; no photo is required. Once either participant confirms the seller received the cash, your wallet is revealed so the seller can send all USDT and complete the trade without another buyer confirmation.",
        },
      };
    }
    if (isCardlessAtmPaymentMethod(request.paymentMethod)) {
      return {
        ...common,
        title: request.priceMode === "buyer_offer"
          ? { ar: "تم قبول عرض السعر", en: "Price Offer Accepted" }
          : { ar: "تم قبول صفقة السحب دون بطاقة", en: "Cardless ATM Trade Accepted" },
        message: request.status === "payment_sent" && request.sensitivePaymentKind === "cardless_code" ? {
          ar: "قبل البائع الطلب وأصبحت بيانات السحب متاحة له. لا ترسل رمزًا آخر. تظهر محفظتك بعد تأكيد استلام النقد.",
          en: "The seller accepted and has your withdrawal details. Do not send another code. Your wallet stays hidden until the seller confirms cash collection.",
        } : {
          ar: "وافق البائع على الصفقة. أرسل رمز السحب واضغط زر التأكيد؛ لا يلزم رفع صورة. بعد سحب البائع للنقد وتأكيده ستظهر له محفظتك ليؤكد إرسال USDT ثم يُكمل الصفقة بزر منفصل.",
          en: "The seller accepted the trade. Send the withdrawal code and use the confirmation button; no photo is required. After the seller collects and confirms the cash, your wallet is revealed so the seller can confirm USDT sent, then complete the trade separately.",
        },
      };
    }
    if (request.priceMode === "buyer_offer") {
      return {
        ...common,
        title: { ar: "تم قبول عرض السعر", en: "Price Offer Accepted" },
        message: {
          ar: `وافق البائع على سعرك البالغ ₪${request.pricePerUsdt} لكل USDT. تابع الصفقة بالسعر المتفق عليه في غرفة التداول.`,
          en: `The seller accepted your ₪${request.pricePerUsdt} per USDT offer. Continue the trade at the agreed price in the Trade Room.`,
        },
      };
    }
    return {
      ...common,
      title: { ar: "تم قبول الصفقة", en: "Trade Accepted" },
      message: {
        ar: "وافق البائع على طلبك. ارفع إيصال الدفع للمتابعة.",
        en: "The seller accepted your request. Upload your payment receipt to continue.",
      },
    };
  }
  if (event === "trade_rejected") {
    if (request.priceMode === "buyer_offer") {
      return {
        ...common,
        title: { ar: "تم رفض عرض السعر", en: "Price Offer Declined" },
        message: {
          ar: `رفض البائع عرضك البالغ ₪${request.pricePerUsdt} لكل USDT. لا يلزم إجراء أي دفع.`,
          en: `The seller declined your ₪${request.pricePerUsdt} per USDT offer. No payment is required.`,
        },
      };
    }
    return {
      ...common,
      title: { ar: "تم رفض الصفقة", en: "Trade Rejected" },
      message: {
        ar: "رفض البائع طلب الصفقة. لا يلزم إجراء أي دفع.",
        en: "The seller rejected this trade request. No payment is required.",
      },
    };
  }
  if (event === "buyer_payment_sent") {
    const cardlessAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
    const faceToFace = isFaceToFacePaymentMethod(request.paymentMethod);
    return {
      ...common,
      title: cardlessAtm
        ? { ar: "رمز السحب جاهز", en: "Withdrawal Code Ready" }
        : faceToFace
          ? { ar: "سلّم المشتري النقد", en: "Buyer Handed Over Cash" }
          : { ar: "أبلغ المشتري بإرسال الدفع", en: "Buyer Marked Payment Sent" },
      message: cardlessAtm
        ? {
            ar: "أكد المشتري إرسال رمز السحب دون بطاقة. اسحب النقد من الصراف ثم أكد الاستلام؛ لا يلزم رفع صورة.",
            en: "The buyer confirmed sending the cardless withdrawal code. Collect the ATM cash, then confirm receipt; no photo is required.",
          }
        : faceToFace
          ? {
              ar: "أكد المشتري تسليم النقد. أكد الاستلام فقط بعد أن يصبح النقد بحوزتك؛ لا يلزم رفع صورة.",
              en: "The buyer confirmed handing over the cash. Confirm receipt only after the cash is in your possession; no photo is required.",
            }
          : {
              ar: "أرسل المشتري إثبات الدفع. تحقّق من وصول الأموال قبل المتابعة.",
              en: "The buyer submitted payment evidence. Verify the funds before continuing.",
            },
    };
  }
  if (event === "seller_funds_received") {
    if (isFaceToFacePaymentMethod(request.paymentMethod) && request.timeline?.some((entry) => entry.type === "buyer_confirmed_funds")) {
      return { ...common,
        title: { ar: "أكد المشتري استلام البائع للنقد", en: "Buyer Confirmed Cash Receipt" },
        message: { ar: "أكد المشتري تسليم كامل النقد للبائع. تحقق من النقد، ثم أرسل USDT إلى المحفظة الظاهرة وأكمل الصفقة.", en: "The buyer confirmed handing the full cash total to the seller. Verify the cash, send USDT to the revealed wallet, then complete the trade." },
      };
    }
    const cashTrade = isCashTradePaymentMethod(request.paymentMethod);
    const faceToFace = isFaceToFacePaymentMethod(request.paymentMethod);
    return {
      ...common,
      title: { ar: "أكد البائع استلام الأموال", en: "Seller Confirmed Funds Received" },
      message: faceToFace
        ? {
            ar: "أكد البائع استلام النقد. ظهرت محفظتك للبائع الآن ليرسل USDT، ثم يُكمل الصفقة دون انتظار تأكيدك.",
            en: "The seller confirmed receiving the cash. Your wallet is now revealed so the seller can send USDT, then complete the trade without waiting for your confirmation.",
          }
        : cashTrade
        ? {
            ar: "أكد البائع استلام النقد. ظهرت محفظتك للبائع الآن ليرسل USDT ويؤكد الإرسال، ثم يُكمل الصفقة بزر منفصل.",
            en: "The seller confirmed receiving the cash. Your wallet is now revealed so the seller can send USDT and confirm it, then complete the trade separately.",
          }
        : {
            ar: "أكد البائع استلام دفعتك. أصبحت خطوة إرسال USDT متاحة للبائع.",
            en: "The seller confirmed your payment was received. The USDT release step is now available to the seller.",
          },
    };
  }
  if (event === "seller_usdt_release_started") {
    return {
      ...common,
      title: { ar: "بدأ البائع إرسال USDT", en: "Seller Started USDT Release" },
      message: {
        ar: "بدأ البائع نافذة إرسال USDT لمدة 45 دقيقة. تابع الحالة مباشرة في غرفة الصفقة.",
        en: "The seller started the 45-minute USDT release window. Follow the live status in the Trade Room.",
      },
    };
  }
  if (event === "seller_usdt_released") {
    const cashTrade = isCashTradePaymentMethod(request.paymentMethod);
    return {
      ...common,
      title: { ar: "أرسل البائع USDT", en: "Seller Released USDT" },
      message: cashTrade
        ? {
            ar: "أكّد البائع إرسال USDT. البائع وحده يُكمل الصفقة دون رفع صورة؛ عند الإكمال تنتقل للمراجعة وتُسجّل العمولة.",
            en: "The seller marked USDT as sent. Only the seller completes the trade, with no photo upload; completion moves it to review and records the commission.",
          }
        : {
            ar: "أكّد البائع إرسال USDT ويمكنه إكمال الصفقة دون انتظارك. تحقق من محفظتك؛ يمكنك أيضًا تأكيد الاستلام.",
            en: "The seller marked USDT as sent and can complete the trade without waiting. Check your wallet; you may also confirm receipt in the Trade Room.",
          },
    };
  }
  if (event === "trade_completed") {
    return {
      ...common,
      title: { ar: "اكتملت الصفقة", en: "Trade Completed" },
      actionPath: `${actionPath}#trade-receipt`,
      actionLabel: { ar: "عرض الإيصال وسجل الصفقة", en: "View receipt and trade history" },
      completionReceipt: request.completionReceipt,
      message: request.completionReceipt ? {
        ar: `اكتملت الصفقة ${referenceLabel}. إيصال صفقتك الخاص موجود أدناه وفي المرفق. افتح الصفقة لعرض الإيصال والمحادثة والسجل المحفوظ.`,
        en: `Trade ${referenceLabel} is complete. Your private trade receipt is included below and attached. Open the trade to view its saved receipt, conversation and history.`,
      } : {
        ar: `اكتملت الصفقة ${referenceLabel}. افتح الصفقة لعرض التفاصيل والسجل المحفوظ.`,
        en: `Trade ${referenceLabel} is complete. Open the trade to view its saved details and history.`,
      },
    };
  }
  return {
    ...common,
    title: { ar: "أُلغيت الصفقة", en: "Trade Cancelled" },
    message: {
      ar: `أُلغيت الصفقة ${referenceLabel}. افتح غرفة الصفقة للاطّلاع على الحالة النهائية.`,
      en: `Trade ${referenceLabel} was cancelled. Open the Trade Room for the final status.`,
    },
  };
}

export async function prepareTradeEventEmails(input: {
  event: LifecycleTradeEmailEvent | "trade_terms_updated";
  request: PurchaseRequest;
}) {
  if (input.event === "trade_terms_updated") {
    const proposal = input.request.termsProposal;
    if (!proposal) return async () => [];
    const notice = tradeProposalNotice(input.request, proposal);
    const recipient = await findUserById(notice.recipientId);
    if (!recipient || recipient.disabled) return async () => [];
    const payload = {
      event: input.event, recipient, title: notice.title, message: notice.message,
      actionPath: tradePath(input.request.id), actionLabel: { ar: "فتح غرفة الصفقة", en: "Open Trade Room" },
      referenceLabel: input.request.tradeId ?? input.request.id,
      tradeProposal: { id: proposal.id, status: proposal.status },
      idempotencyKey: notice.eventKey,
    };
    return () => Promise.all([deliver(payload)]);
  }
  const event = input.event;
  // Trade lifecycle messages are transactional safety notices and are sent
  // independently of the optional marketplace-listing email preference.
  const [buyer, seller] = await Promise.all([
    findUserById(input.request.buyerId),
    findUserById(input.request.sellerId),
  ]);
  const recipientIds = input.event === "trade_completed"
    || input.event === "trade_cancelled"
    || (input.event === "seller_usdt_released" && isCashTradePaymentMethod(input.request.paymentMethod))
    ? [input.request.buyerId, input.request.sellerId]
    : input.event === "new_buy_request" || input.event === "buyer_payment_sent"
      || (input.event === "seller_funds_received" && isFaceToFacePaymentMethod(input.request.paymentMethod) && input.request.timeline?.some((entry) => entry.type === "buyer_confirmed_funds"))
      ? [input.request.sellerId]
      : [input.request.buyerId];
  const recipients = [buyer, seller].filter(
    (user): user is NonNullable<typeof user> => Boolean(user && recipientIds.includes(user.id)),
  );
  return () => Promise.all(recipients.map((recipient) => deliver({
    ...tradeEmailContent(event, { ...input.request, buyerName: accountNameForViewer(buyer ?? { id: input.request.buyerId }, recipient) }),
    recipient,
    idempotencyKey: `trade-lifecycle:${input.request.id}:${input.event}:${recipient.id}`,
  })));
}

/** Schedule only from a route's after() callback, once the trade mutation has committed. */
export async function deliverCommittedTradeProposalEmail(request: PurchaseRequest) {
  try {
    const send = await prepareTradeEventEmails({ event: "trade_terms_updated", request });
    await send();
  } catch (error) {
    logEvent("error", {
      event: "trade_proposal_email_schedule", resourceId: request.id, outcome: "failed",
      reason: "post_commit_schedule_failed", metadata: { errorType: error instanceof Error ? error.name : typeof error },
    });
  }
}

export async function prepareTradeRoomConversationEmail(input: {
  event: TradeRoomConversationEmailEvent;
  request: Pick<PurchaseRequest, "id" | "tradeId">;
  recipientUserId: string;
  senderUserId: string;
  senderRole: "buyer" | "seller" | "owner";
  idempotencyKey: string;
}) {
  // All recipient identity and routing are resolved server-side. The caller
  // cannot supply an email address, message preview, or external destination.
  if (!input.recipientUserId || input.recipientUserId === input.senderUserId) {
    return async () => {};
  }
  const recipient = await findUserById(input.recipientUserId);
  if (!recipient) return async () => {};

  const actionPath = `${tradePath(input.request.id)}#chat`;
  const referenceLabel = input.request.tradeId ?? input.request.id;
  const content = input.event === "trade_room_message"
    ? {
        event: input.event,
        title: tradeParticipantAlerts["New Trade Room message"].title,
        message: tradeParticipantAlerts["New Trade Room message"].prompt,
      }
    : {
        event: input.event,
        title: { ar: "تذكير من غرفة الصفقة", en: "Trade Room reminder" },
        message: input.senderRole === "buyer"
          ? {
              ar: "المشتري ينتظرك في صفقة نشطة.",
              en: "Your Buyer is waiting for you in an active trade.",
            }
          : {
              ar: "البائع ينتظرك في صفقة نشطة.",
              en: "Your Seller is waiting for you in an active trade.",
            },
      };

  return async () => {
    await deliver({
      ...content,
      recipient,
      actionLabel: { ar: "فتح غرفة الصفقة", en: "Open Trade Room" },
      actionPath,
      referenceLabel,
      idempotencyKey: input.idempotencyKey,
    });
  };
}

async function deliverListingEmail(input: Parameters<typeof deliver>[0]) {
  try {
    await deliver(input);
  } catch {
    // A single recipient must not prevent the remaining jobs from reaching the outbox.
    logEvent("error", {
      event: "marketplace_email_delivery", targetUserId: input.recipient.id, resourceId: input.referenceLabel,
      outcome: "failed", reason: "listing_email_enqueue_failed", metadata: { emailEvent: input.event },
    });
  }
}

async function deliverListingBroadcast(listing: MarketplaceListing, seller: EmailRecipient, recipients: EmailRecipient[]) {
  // Serialize enqueue/send calls to respect the provider rate limit.
  for (const recipient of recipients) {
    const sellerName = accountNameForViewer(seller, recipient);
    await deliverListingEmail({
      event: "new_listing_published",
      recipient,
      title: { ar: "نُشر إعلان USDT جديد", en: "New USDT Listing Published" },
      message: {
        ar: `نشر ${sellerName} كمية ${listing.availableAmount} USDT على شبكة ${listing.network} بسعر ${listing.price} ${listing.currency}/USDT.`,
        en: `${sellerName} published ${listing.availableAmount} USDT on ${listing.network} at ${listing.price} ${listing.currency}/USDT.`,
      },
      actionLabel: { ar: "عرض الإعلان", en: "View listing" },
      actionPath: listingDestination(listing),
      referenceLabel: listing.id,
      idempotencyKey: `listing-published:${listing.id}:${recipient.id}`,
    });
  }
}

export async function prepareListingPublicationEmails(listing: MarketplaceListing) {
  const seller = await findUserById(listing.sellerId);
  if (!seller || seller.disabled) return async () => {};
  const recipients = await getListingBroadcastEmailRecipients(seller.id, listing.id);
  return async () => {
    await deliverListingEmail({
      event: "listing_published",
      recipient: seller,
      title: { ar: "تم نشر إعلانك", en: "Listing published" },
      message: {
        ar: "تم نشر إعلان USDT الخاص بك. يمكنك إدارة الكمية والسعر وحالة الإعلان من لوحة البائع.",
        en: "Your USDT listing has been published. You can manage its amount, price and status in your seller workspace.",
      },
      actionLabel: { ar: "إدارة الإعلان", en: "Manage listing" },
      actionPath: sellerListingWorkspaceDestination(listing),
      referenceLabel: listing.id,
      idempotencyKey: `listing-published:${listing.id}:${seller.id}`,
    });
    await deliverListingBroadcast(listing, seller, recipients);
  };
}

/** Called only after the listing transaction has committed. */
export function scheduleListingPublicationEmails(listing: MarketplaceListing) {
  try {
    after(async () => {
      try {
        const send = await prepareListingPublicationEmails(listing);
        await send();
      } catch {
        logEvent("error", { event: "listing_publication_email", outcome: "failed", reason: "preparation_failed", resourceId: listing.id });
      }
    });
  } catch {
    logEvent("error", { event: "listing_publication_email", outcome: "failed", reason: "scheduling_failed", resourceId: listing.id });
  }
}

export async function prepareListingReviewEmails(input: {
  decision: "approve" | "reject";
  listing: MarketplaceListing;
  reason?: string;
}) {
  const seller = await findUserById(input.listing.sellerId);
  if (!seller) return async () => {};

  const approved = input.decision === "approve";
  const sellerDelivery = {
    event: approved ? "listing_approved" : "listing_rejected",
    recipient: seller,
    title: approved
      ? { ar: "تمت الموافقة على الإعلان", en: "Listing Approved" }
      : { ar: "تم رفض الإعلان", en: "Listing Rejected" },
    message: approved
      ? {
          ar: "تمت الموافقة على إعلانك، وهو متاح الآن في سوق Alpha Exchange.",
          en: "Your listing has been approved and is now live in the Alpha Exchange marketplace.",
        }
      : {
          ar: `تم رفض إعلانك.${input.reason ? ` السبب: ${input.reason}` : ""}`,
          en: `Your listing was rejected.${input.reason ? ` Reason: ${input.reason}` : ""}`,
        },
    actionLabel: approved
      ? { ar: "عرض الإعلان المباشر", en: "View Live Listing" }
      : { ar: "مراجعة الإعلان", en: "Review Listing" },
    actionPath: marketplacePath(),
    referenceLabel: input.listing.id,
    idempotencyKey: `listing-review:${input.listing.id}:${input.decision}:${seller.id}`,
  } as const;

  const recipients = approved
    ? await getListingBroadcastEmailRecipients(input.listing.sellerId, input.listing.id)
    : [];
  return async () => {
    await deliverListingEmail(sellerDelivery);
    await deliverListingBroadcast(input.listing, seller, recipients);
  };
}
