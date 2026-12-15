import type { TradeTermsProposal } from "@alpha-traders/contracts";
import type { PurchaseRequest } from "@/types/alpha-exchange";

const buyerAcceptedCounteroffer = {
  en: "Buyer accepted the seller's counteroffer.",
  ar: "وافق المشتري على العرض المقابل الذي قدّمه البائع.",
  he: "הקונה אישר את ההצעה הנגדית של המוכר.",
};

export function buyerCounterofferTimelineLabel(
  event: Pick<PurchaseRequest["timeline"][number], "type" | "actorRole" | "message">,
  locale: keyof typeof buyerAcceptedCounteroffer,
) {
  if (event.type !== "price_offer_accepted") return null;
  // Older buyer-authored records have the seller-acceptance message.
  const buyerAccepted = event.message === buyerAcceptedCounteroffer.en ||
    (event.actorRole === "buyer" && event.message.startsWith("Seller accepted the price offer"));
  return buyerAccepted ? buyerAcceptedCounteroffer[locale] : null;
}

export function tradeProposalNoticeIdentity(
  request: Pick<PurchaseRequest, "id" | "buyerId" | "sellerId">,
  proposal: Pick<TradeTermsProposal, "id" | "status">,
) {
  const sellerActed = proposal.status === "pending" || proposal.status === "withdrawn";
  const recipientId = sellerActed ? request.buyerId : request.sellerId;
  const eventKey = `trade-terms:${request.id}:${proposal.id}:${proposal.status}:${recipientId}`;
  return { recipientId, eventKey };
}

export function tradeProposalNotice(
  request: Pick<PurchaseRequest, "id" | "buyerId" | "sellerId" | "currency">,
  proposal: TradeTermsProposal,
) {
  const counter = proposal.kind === "counter_offer";
  const terms = `${proposal.usdtAmount} USDT · ${request.currency} ${proposal.fiatAmount}`;
  const context = tradeProposalNoticeIdentity(request, proposal);

  if (proposal.partialDelivery && proposal.status === "pending") return {
    ...context,
    title: { en: "Verify your delivery and cash payment", ar: "تحقّق من التسليم والدفع النقدي" },
    message: { en: `Seller reports sending ${proposal.usdtAmount} USDT and receiving ${request.currency} ${proposal.fiatAmount}. Verify both amounts in the Trade Room.`,
      ar: `أفاد البائع بإرسال ${proposal.usdtAmount} USDT واستلام ${request.currency} ${proposal.fiatAmount}. تحقّق من المبلغين في غرفة الصفقة.` },
  };
  switch (proposal.status) {
    case "pending":
      return {
        ...context,
        title: counter
          ? { en: "A counteroffer from your seller 🤝", ar: "عرض مقابل من البائع 🤝" }
          : { en: "Your seller proposed an adjustment", ar: "اقترح البائع تعديل المبلغ" },
        message: {
          en: `The seller proposed ${terms} at ${proposal.pricePerUsdt} per USDT. Review the terms in your Trade Room, then accept or decline.`,
          ar: `اقترح البائع ${terms} بسعر ${proposal.pricePerUsdt} لكل USDT. راجع الشروط في غرفة الصفقة ثم اقبل العرض أو ارفضه.`,
        },
      };
    case "accepted":
      return {
        ...context,
        title: counter
          ? { en: "Your counteroffer was accepted 🤝", ar: "وافق المشتري على عرضك المقابل 🤝" }
          : { en: "Your adjustment was accepted 🤝", ar: "وافق المشتري على تعديل المبلغ 🤝" },
        message: {
          en: `The buyer accepted your proposed terms (${terms}). Open the Trade Room to see your next step.`,
          ar: `وافق المشتري على الشروط التي اقترحتها (${terms}). افتح غرفة الصفقة للاطلاع على الخطوة التالية.`,
        },
      };
    case "declined":
      return {
        ...context,
        title: { en: "The buyer declined your proposal", ar: "رفض المشتري الشروط المقترحة" },
        message: {
          en: "The buyer declined your proposed terms. Open the Trade Room to review the current terms.",
          ar: "رفض المشتري الشروط التي اقترحتها. افتح غرفة الصفقة لمراجعة الشروط الحالية.",
        },
      };
    case "withdrawn":
      return {
        ...context,
        title: { en: "The seller withdrew their proposal", ar: "سحب البائع اقتراحه" },
        message: {
          en: "The seller withdrew the proposed terms. You can review the current terms in the Trade Room.",
          ar: "سحب البائع الشروط التي اقترحها. يمكنك مراجعة الشروط الحالية في غرفة الصفقة.",
        },
      };
  }
}
