import type { NotificationPriorityLevel, PurchaseRequest, TradeActionReminderState, TradeTimelineEventType } from "@/types/alpha-exchange";
import type { MarketplaceEmailLocalizedText } from "./marketplace-email-delivery";
import { isCardlessAtmPaymentMethod, isCashTradePaymentMethod, isFaceToFacePaymentMethod } from "./marketplace-payment-methods";

type TradeActionReminderSide = "buyer" | "seller";

type TradeActionReminderPlan = {
  stage: TradeActionReminderState["stage"];
  actionStartedAt: string;
  partialDeliveryId?: string;
  recipients: Array<{ side: TradeActionReminderSide; userId: string }>;
  title: MarketplaceEmailLocalizedText;
  message: MarketplaceEmailLocalizedText;
  priority: NotificationPriorityLevel;
};

function validReminderTimestamp(...values: Array<string | null | undefined>) {
  for (const value of values) {
    if (!value) continue;
    const timestamp = new Date(value).getTime();
    if (Number.isFinite(timestamp) && timestamp > 0) return new Date(timestamp).toISOString();
  }
  return null;
}

function latestTradeTimelineTimestamp(request: PurchaseRequest, eventTypes: TradeTimelineEventType[]) {
  const wanted = new Set(eventTypes);
  return [...(request.timeline ?? [])]
    .filter((entry) => wanted.has(entry.type))
    .map((entry) => validReminderTimestamp(entry.createdAt))
    .filter((entry): entry is string => Boolean(entry))
    .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] ?? null;
}

export function tradeActionReminderPlan(request: PurchaseRequest): TradeActionReminderPlan | null {
  if (request.timedOutAt || request.closedAt || request.completedAt) return null;

  const referenceLabel = request.tradeId ?? request.id;
  const title = {
    ar: "إجراء مطلوب في صفقتك",
    en: "Action Required on Your Trade",
  };
  const stageTimestamp = (primary: string | undefined, timelineTypes: TradeTimelineEventType[]) =>
    validReminderTimestamp(
      primary,
      latestTradeTimelineTimestamp(request, timelineTypes),
      request.updatedAt,
      request.createdAt,
    );

  const proposal = request.termsProposal;
  // Reporting an actual delivery does not advance the underlying trade stage.
  // Never resume the original transfer instructions from a delivery report.
  if (proposal?.partialDelivery !== undefined) {
    const stage = request.status;
    if (!isFaceToFacePaymentMethod(request.paymentMethod)
      || (stage !== "funds_received" && stage !== "usdt_release_pending" && stage !== "usdt_sent")
      || proposal.kind !== "amount_correction" || !proposal.partialDelivery
      || typeof proposal.partialDelivery !== "object" || Array.isArray(proposal.partialDelivery)
      || typeof proposal.id !== "string" || !proposal.id.trim()
      || (proposal.status !== "pending" && proposal.status !== "accepted")) return null;

    const pending = proposal.status === "pending";
    const createdAt = typeof proposal.createdAt === "string" && validReminderTimestamp(proposal.createdAt);
    if (!createdAt || (pending && proposal.resolvedAt !== undefined)) return null;
    const decisionAt = pending ? createdAt : typeof proposal.resolvedAt === "string" && validReminderTimestamp(proposal.resolvedAt);
    if (!decisionAt || decisionAt < createdAt) return null;
    // A later sent confirmation starts a new completion step and resets the claim.
    const sentAt = !pending && stage === "usdt_sent"
      ? validReminderTimestamp(request.usdtSentAt, latestTradeTimelineTimestamp(request, ["usdt_sent"]))
      : null;
    const actionStartedAt = sentAt && sentAt > decisionAt ? sentAt : decisionAt;
    return {
      stage, actionStartedAt, partialDeliveryId: proposal.id,
      recipients: pending ? [{ side: "buyer", userId: request.buyerId }] : [{ side: "seller", userId: request.sellerId }],
      title: { ar: "مراجعة التسليم الجزئي", en: "Partial delivery review" },
      message: pending ? {
        ar: `أبلغ البائع عن تسليم جزئي في الصفقة ${referenceLabel}. راجع المبلغين المذكورين في غرفة الصفقة وقارنهما بما استلمته وما دفعته.`,
        en: `The seller reported a partial delivery for trade ${referenceLabel}. Review both reported amounts in the Trade Room against what you received and paid.`,
      } : {
        ar: `أكّد المشتري المبلغين في الصفقة ${referenceLabel}. راجع التفاصيل في غرفة الصفقة قبل إتمام الصفقة.`,
        en: `The buyer confirmed both amounts for trade ${referenceLabel}. Review the details in the Trade Room before completing the trade.`,
      },
      priority: "normal",
    };
  }

  if ((request.status === "pending" || request.status === "accepted") && proposal?.status === "pending") {
    const actionStartedAt = validReminderTimestamp(proposal.createdAt);
    if (!actionStartedAt || (proposal.kind === "counter_offer" && request.status !== "pending")) return null;
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "buyer", userId: request.buyerId }],
      title: { ar: "تذكير بمراجعة شروط الصفقة", en: "Trade terms to review" },
      message: proposal.kind === "counter_offer" ? {
        ar: `قدّم البائع عرضاً مقابلاً للطلب ${referenceLabel}. يمكنك مراجعة السعر والرد في غرفة الصفقة.`,
        en: `The seller made a counteroffer on request ${referenceLabel}. You can review the price and respond in the Trade Room.`,
      } : {
        ar: `اقترح البائع تعديل المبلغ للطلب ${referenceLabel}. يمكنك مراجعة التعديل وقبوله أو رفضه في غرفة الصفقة.`,
        en: `The seller proposed a different amount for request ${referenceLabel}. You can review and accept or decline it in the Trade Room.`,
      },
      priority: "normal",
    };
  }

  // A resolved proposal returns the next step to the underlying request. Its
  // clock starts when the terms were settled, even if the request is older.
  const resolvedAt = validReminderTimestamp(proposal?.resolvedAt);
  const resumedStageStart = (start: string | null) => resolvedAt && (!start || resolvedAt > start) ? resolvedAt : start;

  if (request.status === "pending") {
    const actionStartedAt = resumedStageStart(validReminderTimestamp(request.createdAt, request.updatedAt));
    if (!actionStartedAt) return null;
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "seller", userId: request.sellerId }],
      title: { ar: "تذكير بمراجعة طلب الصفقة", en: "Trade request to review" },
      message: {
        ar: `يمكنك مراجعة الطلب ${referenceLabel} وقبوله أو رفضه في غرفة الصفقة.`,
        en: `You can review request ${referenceLabel} and accept or decline it in the Trade Room.`,
      },
      priority: "normal",
    };
  }

  if (request.status === "accepted") {
    const actionStartedAt = resumedStageStart(stageTimestamp(request.tradeCreatedAt, ["request_accepted", "price_offer_accepted"]));
    if (!actionStartedAt) return null;
    const faceToFace = isFaceToFacePaymentMethod(request.paymentMethod);
    const cardlessAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "buyer", userId: request.buyerId }],
      title,
      message: faceToFace
        ? {
            ar: `الصفقة ${referenceLabel} بانتظار تأكيدك أنك سلّمت النقد للبائع. لا يلزم رفع صورة. افتح غرفة الصفقة الآن.`,
            en: `Trade ${referenceLabel} is waiting for you to confirm that you handed the cash to the seller. No photo is required. Open the Trade Room now.`,
          }
        : cardlessAtm
          ? {
              ar: `الصفقة ${referenceLabel} بانتظار تأكيدك أنك أرسلت رمز السحب دون بطاقة. لا يلزم رفع صورة. افتح غرفة الصفقة الآن.`,
              en: `Trade ${referenceLabel} is waiting for you to confirm that you sent the cardless withdrawal code. No photo is required. Open the Trade Room now.`,
            }
        : {
            ar: `الصفقة ${referenceLabel} بانتظار رفع إثبات الدفع وتأكيد إرسال الدفعة منك. افتح غرفة الصفقة الآن.`,
            en: `Trade ${referenceLabel} is waiting for you to upload payment proof and mark payment sent. Open the Trade Room now.`,
          },
      priority: "high",
    };
  }

  if (request.status === "payment_sent") {
    const actionStartedAt = stageTimestamp(request.paymentSentAt, ["payment_sent"]);
    if (!actionStartedAt) return null;
    const cardlessAtm = isCardlessAtmPaymentMethod(request.paymentMethod);
    const faceToFace = isFaceToFacePaymentMethod(request.paymentMethod);
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "seller", userId: request.sellerId }],
      title,
      message: cardlessAtm
        ? {
            ar: `الصفقة ${referenceLabel} بانتظار سحبك للنقد من الصراف وتأكيد الاستلام. لا يلزم رفع صورة.`,
            en: `Trade ${referenceLabel} is waiting for you to collect the ATM cash and confirm receipt. No photo is required.`,
          }
        : faceToFace
          ? {
              ar: `الصفقة ${referenceLabel} بانتظار تأكيدك أن النقد بحوزتك فعليًا. لا يلزم رفع صورة.`,
              en: `Trade ${referenceLabel} is waiting for you to confirm that the cash is physically in your possession. No photo is required.`,
            }
          : {
              ar: `الصفقة ${referenceLabel} بانتظار تحققك من وصول الأموال وتأكيد الاستلام. افتح غرفة الصفقة الآن.`,
              en: `Trade ${referenceLabel} is waiting for you to verify the funds and confirm receipt. Open the Trade Room now.`,
            },
      priority: "critical",
    };
  }

  if (request.status === "funds_received") {
    const actionStartedAt = stageTimestamp(request.fundsReceivedAt, ["seller_confirmed_funds", "buyer_confirmed_funds"]);
    if (!actionStartedAt) return null;
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "seller", userId: request.sellerId }],
      title,
      message: isCashTradePaymentMethod(request.paymentMethod)
        ? {
            ar: `تم فتح عنوان محفظة المشتري في الصفقة ${referenceLabel}. أرسل USDT ثم اضغط زر تأكيد الإرسال الآن.`,
            en: `The buyer wallet is now revealed in trade ${referenceLabel}. Send USDT, then confirm that it was sent.`,
          }
        : {
            ar: `الصفقة ${referenceLabel} بانتظار بدء إرسال USDT منك. افتح غرفة الصفقة الآن وأكمل الخطوة التالية.`,
            en: `Trade ${referenceLabel} is waiting for you to start the USDT release. Open the Trade Room and complete the next step now.`,
          },
      priority: "critical",
    };
  }

  if (request.status === "usdt_release_pending") {
    const actionStartedAt = stageTimestamp(request.usdtReleaseStartedAt, ["usdt_release_started"]);
    if (!actionStartedAt) return null;
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "seller", userId: request.sellerId }],
      title,
      message: isCashTradePaymentMethod(request.paymentMethod)
        ? {
            ar: `الصفقة ${referenceLabel} بانتظار تأكيدك أنك أرسلت USDT. بعد التأكيد يمكنك إكمال الصفقة. لا يلزم رفع صورة.`,
            en: `Trade ${referenceLabel} is waiting for you to confirm that you sent USDT. You can complete it immediately afterward. No photo is required.`,
          }
        : {
            ar: `الصفقة ${referenceLabel} بانتظار إتمام إرسال USDT ورفع إثبات الإرسال منك. افتح غرفة الصفقة الآن.`,
            en: `Trade ${referenceLabel} is waiting for you to finish sending USDT and upload release evidence. Open the Trade Room now.`,
          },
      priority: "critical",
    };
  }

  if (request.status === "usdt_sent") {
    const actionStartedAt = stageTimestamp(request.usdtSentAt, ["usdt_sent"]);
    if (!actionStartedAt) return null;
    return {
      stage: request.status,
      actionStartedAt,
      recipients: [{ side: "seller", userId: request.sellerId }],
      title,
      message: {
        ar: `تم تسجيل إرسال USDT في الصفقة ${referenceLabel}. أكمل الصفقة الآن لفتح التقييم وتسجيل العمولة.`,
        en: `USDT was marked sent for trade ${referenceLabel}. Complete the trade now to open review and record the commission.`,
      },
      priority: "critical",
    };
  }

  return null;
}

export function tradeActionReminderEmailKey(requestId: string, plan: TradeActionReminderPlan, side: TradeActionReminderSide, count: number) {
  const key = ["trade-action-reminder", requestId, plan.stage, Date.parse(plan.actionStartedAt), side, count].join(":");
  // An old seller instruction can have the same stage, timestamp and recipient.
  return plan.partialDeliveryId ? `${key}:partial:${plan.partialDeliveryId}` : key;
}

export function isCurrentTradeActionReminderEmail(request: PurchaseRequest, userId: string, key: string) {
  const plan = tradeActionReminderPlan(request);
  const state = request.actionReminderState;
  if (!plan || !state || state.stage !== plan.stage || state.actionStartedAt !== plan.actionStartedAt) return false;
  const recipient = plan.recipients.find(item => item.userId === userId);
  if (!recipient) return false;
  const marker = state[recipient.side];
  if (!marker || marker.userId !== userId || !Number.isSafeInteger(marker.reminderCount) || marker.reminderCount < 1) return false;
  if (plan.priority !== "critical" && marker.reminderCount !== 1) return false;
  return key === tradeActionReminderEmailKey(request.id, plan, recipient.side, marker.reminderCount);
}
