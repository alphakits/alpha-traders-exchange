import { normalizeMarketplacePaymentMethod } from "@/lib/marketplace-payment-methods";
import type { PurchaseRequest, PurchaseRequestStatus } from "@/types/alpha-exchange";

export type TradeGuidePhase = "agreement" | "payment" | "receipt" | "delivery" | "completion" | "finished" | "closed";
export type TradeGuideActor = "buyer" | "seller" | "observer";
export type TradeGuideNextActor = "buyer" | "seller" | "participants" | "support" | "sync" | "none";
export type TradeGuideBlock = "checking" | "offline" | "dispute" | "proposal" | "observer" | "unknown" | "commission" | null;

const phases: Record<PurchaseRequestStatus, TradeGuidePhase> = {
  pending: "agreement",
  accepted: "payment",
  payment_sent: "receipt",
  funds_received: "delivery",
  usdt_release_pending: "delivery",
  usdt_sent: "completion",
  review_open: "finished",
  completed: "finished",
  locked: "finished",
  declined: "closed",
  cancelled: "closed",
};

export function isKnownTradeRoomStatus(value: unknown): value is PurchaseRequestStatus {
  return typeof value === "string" && Object.hasOwn(phases, value);
}

export type SmartTradeGuidance = {
  status: PurchaseRequestStatus | null;
  phase: TradeGuidePhase | "unknown";
  actor: TradeGuideActor;
  nextActor: TradeGuideNextActor;
  method: ReturnType<typeof normalizeMarketplacePaymentMethod>;
  block: TradeGuideBlock;
  blocksProgress: boolean;
  blocksTerms: boolean;
  terminal: boolean;
  overdue: boolean;
  hasRecordedPayment: boolean;
};

/** Presentation only. The server still authorizes every command at commit time. */
export function getSmartTradeGuidance(input: {
  request: Pick<PurchaseRequest, "status" | "paymentMethod" | "buyerId" | "sellerId" | "termsProposal">;
  actorId: string;
  synchronized: boolean;
  online: boolean;
  hasOpenDispute: boolean;
  sellerCommissionDueCount?: number;
  overdue?: boolean;
  hasRecordedPayment?: boolean;
}): SmartTradeGuidance {
  const { request } = input;
  const actor = input.actorId === request.buyerId ? "buyer" : input.actorId === request.sellerId ? "seller" : "observer";
  const method = normalizeMarketplacePaymentMethod(request.paymentMethod);
  const phase = isKnownTradeRoomStatus(request.status) ? phases[request.status] : "unknown";
  const terminal = phase === "finished" || phase === "closed";
  const face = method === "Face-to-Face (Meet in Person)";
  const pendingProposal = request.termsProposal?.status === "pending";
  let nextActor: TradeGuideNextActor = terminal ? "none"
    : pendingProposal ? "buyer"
    : request.status === "pending" ? "seller"
    : request.status === "accepted" ? (face ? "participants" : "buyer")
    : request.status === "payment_sent" && face ? "participants"
    : "seller";
  let block: TradeGuideBlock = null;
  if (phase === "unknown" || !method) { block = "unknown"; nextActor = "support"; }
  else if (!input.online) { block = "offline"; nextActor = "sync"; }
  else if (!input.synchronized) { block = "checking"; nextActor = "sync"; }
  else if (input.hasOpenDispute) { block = "dispute"; nextActor = "support"; }
  else if (actor === "observer") block = "observer";
  else if (!terminal && pendingProposal) block = "proposal";
  else if (actor === "seller" && request.status === "pending" && (input.sellerCommissionDueCount ?? 0) > 0) block = "commission";
  return {
    status: isKnownTradeRoomStatus(request.status) ? request.status : null,
    phase, actor, method, nextActor, block, terminal,
    blocksProgress: block !== null || terminal,
    blocksTerms: block !== null && block !== "proposal" && block !== "commission",
    overdue: input.overdue === true && !terminal,
    hasRecordedPayment: input.hasRecordedPayment === true && (request.status === "pending" || request.status === "accepted"),
  };
}

/** Both steps are committed together only for a buyer-authorized ATM acceptance. */
export function isCardlessAcceptanceRelease(request: PurchaseRequest) {
  return request.status === "payment_sent"
    && normalizeMarketplacePaymentMethod(request.paymentMethod) === "Cardless ATM Withdrawal"
    && request.sensitivePaymentKind === "cardless_code" && request.cardlessCodeAwaitingBuyerConfirmation === false
    && Boolean(request.tradeCreatedAt && Number.isFinite(Date.parse(request.tradeCreatedAt)))
    && request.tradeCreatedAt === request.paymentSentAt && request.paymentSentAt === request.sensitivePaymentSharedAt;
}

export function confirmsTradeRoomStatus(
  current: PurchaseRequest,
  received: PurchaseRequest | undefined,
  expected: PurchaseRequestStatus,
): received is PurchaseRequest {
  return Boolean(received && received.id === current.id
    && received.buyerId === current.buyerId && received.sellerId === current.sellerId
    && matchesTradeRoomFinancialTerms(current, received)
    && isKnownTradeRoomStatus(received.status)
    && (received.status === expected
      || (expected === "accepted" && current.status === "pending" && current.listingId === received.listingId
        && isCardlessAcceptanceRelease(received))
      || (expected === "completed" && ["review_open", "completed", "locked"].includes(received.status))));
}

export function matchesTradeRoomFinancialTerms(current: PurchaseRequest, received: PurchaseRequest) {
  const required = ["usdtAmount", "fiatAmount", "currency", "network", "paymentMethod"] as const;
  const frozen = [...required, "pricePerUsdt", "feePolicyVersion", "commissionCalculationVersion"] as const;
  return required.every(field => typeof received[field] === "string" && received[field].length > 0)
    && frozen.every(field => current[field] === received[field]);
}
