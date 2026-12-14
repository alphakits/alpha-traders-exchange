import type { PurchaseRequest } from "@/types/alpha-exchange";

/** Shared by the client and server; the server also checks stored evidence. */
export function hasIrreversibleRequestProgress(request: PurchaseRequest) {
  if (request.status !== "pending" && request.status !== "accepted") return true;
  return Boolean(
    request.paymentSentAt
    || request.fundsReceivedAt
    || request.usdtReleaseStartedAt
    || request.usdtSentAt
    || request.completedAt
    || request.buyerEvidence
    || request.sellerEvidence
    // Revealing bank account details is reversible. A disclosed withdrawal
    // credential can already be used to collect cash, even with a stale status.
    || (request.sensitivePaymentKind === "cardless_code" && request.sensitivePaymentSharedAt)
    // New accepted requests keep prepared codes private until buyer confirmation.
    // Legacy acceptance exposed the code, even if its status was later rolled back.
    || (request.cardlessCodeAwaitingBuyerConfirmation !== true
      && (request.status === "accepted" || request.tradeCreatedAt || request.priceOfferAcceptedAt
        || request.timeline?.some(event => event.type === "request_accepted" || event.type === "price_offer_accepted"))
      && request.messages?.some((message) => message.credentialKind === "cardless_code"))
    // Historical records may retain payment history without the newer scalar
    // timestamps or evidence projection. Cancellation must honor that history.
    || request.timeline?.some(event => [
      "payment_sent", "seller_confirmed_funds", "buyer_confirmed_funds", "usdt_release_started",
      "usdt_sent", "trade_completed", "buyer_evidence_uploaded", "seller_evidence_uploaded",
      "buyer_confirmed_receipt", "buyer_confirmation_overdue",
    ].includes(event.type)),
  );
}

/** Only disclosure to the buyer locks their cancellation; it does not prove payment. */
export function hasRevealedBankDetails(request: PurchaseRequest) {
  return Boolean((request.sensitivePaymentKind === "bank_details" && request.sensitivePaymentSharedAt)
    || request.timeline?.some(event => event.type === "bank_details_revealed"
      // Preserve conservative handling of older disclosure events with no actor.
      // Seller/owner inspection must not masquerade as buyer disclosure.
      && (!event.actorUserId || event.actorUserId === request.buyerId)));
}
