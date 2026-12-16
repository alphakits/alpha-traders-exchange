import { isCardlessAtmPaymentMethod, isCashTradePaymentMethod, isFaceToFacePaymentMethod } from "./marketplace-payment-methods";

// Email creation and each retry must agree on both the action and its audience.
const stages = {
  new_buy_request: ["pending"],
  trade_accepted: ["accepted"],
  trade_rejected: ["declined"],
  buyer_payment_sent: ["payment_sent"],
  seller_funds_received: ["funds_received"],
  seller_usdt_release_started: ["usdt_release_pending"],
  seller_usdt_released: ["usdt_sent"],
  trade_completed: ["completed", "review_open", "locked"],
  trade_cancelled: ["cancelled"],
};

export type LifecycleTradeEmailEvent = keyof typeof stages;

export function isLifecycleTradeEmail(event: string): event is LifecycleTradeEmailEvent {
  return Object.prototype.hasOwnProperty.call(stages, event);
}

export function lifecycleTradeEmailStages(event: LifecycleTradeEmailEvent, preparedWithdrawal = false) {
  // A pre-shared ATM code changes the acceptance message. Never reuse the
  // earlier instructions to submit a code after it has already been shared.
  return event === "trade_accepted" && preparedWithdrawal ? ["payment_sent"] : stages[event];
}

type Audience = { buyerId: string; sellerId: string; paymentMethod: string; buyerConfirmedFunds: boolean };

export function tradeEmailRecipientIds(event: LifecycleTradeEmailEvent, trade: Audience) {
  if (event === "trade_completed" || event === "trade_cancelled"
    || (event === "seller_usdt_released" && isCashTradePaymentMethod(trade.paymentMethod))) {
    return [trade.buyerId, trade.sellerId];
  }
  if (event === "new_buy_request" || event === "buyer_payment_sent"
    || (event === "seller_funds_received" && isFaceToFacePaymentMethod(trade.paymentMethod) && trade.buyerConfirmedFunds)) {
    return [trade.sellerId];
  }
  return [trade.buyerId];
}

export type CurrentTradeEmailContext = Audience & {
  stage: string;
  hasWithdrawalCode: boolean;
  hasPartialDelivery: boolean;
  proposalStatus: string | null;
};

export function currentTradeEmailMatches(
  trade: CurrentTradeEmailContext,
  event: LifecycleTradeEmailEvent | "trade_terms_updated",
  recipientId: string,
  requiredStages: string[] | null,
) {
  if (event === "trade_terms_updated") {
    if (trade.hasPartialDelivery) {
      return isFaceToFacePaymentMethod(trade.paymentMethod)
        && ["funds_received", "usdt_release_pending", "usdt_sent"].includes(trade.stage);
    }
    return trade.stage === "pending" || trade.stage === "accepted";
  }
  // Negotiation can change the next action without advancing the trade.
  // An existing proposal means the seller has already handled the initial request.
  if (event === "new_buy_request" && trade.proposalStatus) return false;
  if (event === "trade_accepted" && trade.proposalStatus === "pending") return false;
  // A reported delivery requires buyer review. Once confirmed, instructions
  // to send the original full amount could prompt a second transfer.
  if (event === "seller_funds_received" && trade.hasPartialDelivery
    && (trade.proposalStatus === "pending" || trade.proposalStatus === "accepted")) return false;
  // Old jobs allowed both stages. Do not treat them as specifically
  // prepared for a code that was subsequently shared.
  const preparedWithdrawal = requiredStages?.length === 1 && requiredStages[0] === "payment_sent"
    && trade.hasWithdrawalCode && isCardlessAtmPaymentMethod(trade.paymentMethod);
  return lifecycleTradeEmailStages(event, preparedWithdrawal).includes(trade.stage)
    && tradeEmailRecipientIds(event, trade).includes(recipientId);
}
