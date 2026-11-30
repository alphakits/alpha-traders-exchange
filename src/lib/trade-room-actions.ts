import type { PurchaseRequest } from "@/types/alpha-exchange";
import { hasIrreversibleRequestProgress, hasRevealedBankDetails } from "@/lib/trade-cancellation";
import { isKnownTradeRoomStatus, matchesTradeRoomFinancialTerms } from "@/lib/smart-trade-guidance";

export type TradeRoomMutationLock = { current: string | null };

/** Match the server's existing content-derived evidence identity, not its display filename. */
export async function tradeRoomEvidenceId(input: {
  requestId: string; actorId: string; side: "buyer" | "seller"; mimeType: string; fileData: string;
}) {
  const marker = ";base64,";
  const offset = input.fileData.indexOf(marker);
  if (offset < 0) throw new Error("Invalid evidence encoding.");
  const content = atob(input.fileData.slice(offset + marker.length));
  const prefix = new TextEncoder().encode(`${input.requestId}\0${input.actorId}\0${input.side}\0${input.mimeType}\0`);
  const bytes = new Uint8Array(prefix.length + content.length);
  bytes.set(prefix);
  for (let index = 0; index < content.length; index += 1) bytes[prefix.length + index] = content.charCodeAt(index);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `evidence-${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 32)}`;
}

export function confirmsTradeRoomEvidence(
  current: PurchaseRequest,
  received: PurchaseRequest | undefined,
  expected: { id: string; side: "buyer" | "seller"; mimeType: string; sizeBytes: number },
): received is PurchaseRequest {
  if (!received || received.id !== current.id || received.buyerId !== current.buyerId || received.sellerId !== current.sellerId
    || !isKnownTradeRoomStatus(received.status) || !matchesTradeRoomFinancialTerms(current, received)) return false;
  const evidence = expected.side === "buyer" ? received.buyerEvidence : received.sellerEvidence;
  const states = expected.side === "buyer"
    ? ["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "completed", "review_open", "locked"]
    : ["usdt_sent", "completed", "review_open", "locked"];
  return Boolean(evidence && states.includes(received.status) && evidence.id === expected.id
    && evidence.purchaseRequestId === current.id && evidence.side === expected.side
    && evidence.uploadedByUserId === (expected.side === "buyer" ? current.buyerId : current.sellerId)
    && evidence.mimeType === expected.mimeType && evidence.sizeBytes === expected.sizeBytes
    && Number.isFinite(Date.parse(evidence.uploadedAt)));
}

/** Consent belongs to the displayed trade terms, not to chat/read timestamps. */
export function tradeActionConfirmationKey(request: PurchaseRequest) {
  return JSON.stringify([
    request.id, request.status, request.listingId, request.buyerId, request.sellerId,
    request.usdtAmount, request.fiatAmount, request.pricePerUsdt, request.currency,
    request.network, request.paymentMethod, request.feePolicyVersion,
    request.buyerReceivingWalletAddress, request.bankName, request.sellerBankAccountId,
    request.bankTransferProvider, request.sellerWiseAccountId, request.buyerWiseAccountId,
    request.termsProposal ?? null,
    request.buyerEvidence?.id, request.sellerEvidence?.id,
    hasIrreversibleRequestProgress(request), hasRevealedBankDetails(request),
  ]);
}

/**
 * React state disables the visible control after a render, but two different
 * controls can still fire in the same frame. This synchronous lock permits one
 * Trade Room mutation at a time, independent of render timing.
 */
export function acquireTradeRoomMutation(lock: TradeRoomMutationLock, mutationKey: string) {
  if (lock.current) return false;
  lock.current = mutationKey;
  return true;
}

/** Only the mutation that acquired the lock may release it. */
export function releaseTradeRoomMutation(lock: TradeRoomMutationLock, mutationKey: string) {
  if (lock.current === mutationKey) lock.current = null;
}

export function canBuyerCancelTrade(request: PurchaseRequest, actorUserId: string) {
  return request.buyerId === actorUserId && !hasRevealedBankDetails(request) && !hasIrreversibleRequestProgress(request);
}

export function canSellerCancelTrade(request: PurchaseRequest, actorUserId: string) {
  return request.sellerId === actorUserId && !hasIrreversibleRequestProgress(request);
}

export function canSellerDeclineTrade(request: PurchaseRequest, actorUserId: string) {
  return request.status === "pending" && canSellerCancelTrade(request, actorUserId);
}
