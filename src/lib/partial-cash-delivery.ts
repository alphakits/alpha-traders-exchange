import { randomUUID } from "node:crypto";
import { actualDeliveryPreview, canonicalizeTradeAmount, getTradeAmountAdjustmentCount, MAX_TRADE_AMOUNT_ADJUSTMENTS } from "@alpha-traders/contracts";
import { isFaceToFacePaymentMethod, isSellerTradeCompletionAvailable } from "./marketplace-payment-methods";
import type { PurchaseRequest } from "@/types/alpha-exchange";

export type DeliveryAction = "report_partial_delivery" | "confirm_partial_delivery" | "decline_terms" | "withdraw_terms";
export class PartialDeliveryError extends Error {}

function requireState(allowed: unknown, message: string): asserts allowed {
  if (!allowed) throw new PartialDeliveryError(message);
}

/** Both participants attest to performed delivery before settlement can use the revised amounts. */
export function recordPartialCashDelivery(
  request: PurchaseRequest,
  input: { action: DeliveryAction; actorUserId: string; value?: string; actualCash?: string; expectedUpdatedAt?: string; proposalId?: string },
  now: string,
): string | null {
  const reporting = input.action === "report_partial_delivery";
  const requiredActor = reporting || input.action === "withdraw_terms" ? request.sellerId : request.buyerId;
  requireState(request.sellerId !== request.buyerId && input.actorUserId === requiredActor, "This confirmation belongs to the other trade participant.");
  requireState(isFaceToFacePaymentMethod(request.paymentMethod) && !request.usdtDemandId && !request.usdtDemandOfferId
    && !request.bankTransferProvider && !request.completedAt && !request.lockedAt
    && isSellerTradeCompletionAvailable(request.paymentMethod, request.status), "This trade requires owner review for a delivery discrepancy.");

  const current = request.termsProposal;
  const amount = canonicalizeTradeAmount(input.value);
  const cash = canonicalizeTradeAmount(input.actualCash);
  const matchesReport = Boolean(current && amount && cash && amount === current.usdtAmount && cash === canonicalizeTradeAmount(current.fiatAmount));
  const staleMessage = "The trade changed. Refresh and verify the actual amounts again.";

  if (reporting) {
    if (current?.partialDelivery?.reportedAgainst && current.status === "pending"
      && current.partialDelivery.reportedAgainst === input.expectedUpdatedAt && matchesReport) return null;
    requireState(input.expectedUpdatedAt === request.updatedAt, staleMessage);
    requireState(current?.status !== "pending", "Resolve the pending proposal first.");
    const count = getTradeAmountAdjustmentCount(request);
    requireState(count < MAX_TRADE_AMOUNT_ADJUSTMENTS, "This trade has reached its adjustment limit. Contact the owner.");
    const quote = actualDeliveryPreview(request, amount ?? "");
    requireState(quote.partial && quote.breakdown && amount && request.pricePerUsdt, "Enter a positive delivered amount below the agreed quantity.");
    requireState(cash === canonicalizeTradeAmount(quote.breakdown.fiatAmount), "Confirm the cash actually exchanged matches the revised total. Contact the owner if there is a difference.");
    request.amountAdjustmentCount = count + 1;
    request.termsProposal = {
      id: randomUUID(), status: "pending", kind: "amount_correction", createdAt: now,
      pricePerUsdt: request.pricePerUsdt, usdtAmount: amount, fiatAmount: quote.breakdown.fiatAmount,
      partialDelivery: { originalUsdtAmount: request.usdtAmount, originalFiatAmount: request.fiatAmount, currency: request.currency, reportedAgainst: request.updatedAt },
    };
    return `Seller reports delivering ${amount} USDT and receiving ${request.currency} ${quote.breakdown.fiatAmount} instead of the agreed ${request.usdtAmount} USDT for ${request.currency} ${request.fiatAmount}. Buyer confirmation of both amounts is required.`;
  }

  requireState(current?.partialDelivery && current.id === input.proposalId, "The delivery report changed. Refresh the trade.");
  const confirming = input.action === "confirm_partial_delivery";
  const status = confirming ? "accepted" : input.action === "withdraw_terms" ? "withdrawn" : "declined";
  if (current.status === status && (!confirming || matchesReport)) return null;
  requireState(current.status === "pending" && input.expectedUpdatedAt === request.updatedAt, staleMessage);

  if (confirming) {
    const quote = actualDeliveryPreview(request, amount ?? "");
    requireState(matchesReport && quote.partial && quote.breakdown?.fiatAmount === current.fiatAmount
      && current.partialDelivery.originalUsdtAmount === request.usdtAmount && current.partialDelivery.originalFiatAmount === request.fiatAmount
      && current.partialDelivery.currency === request.currency && current.pricePerUsdt === request.pricePerUsdt,
      "The cash or delivery does not match the report. Refresh and verify both amounts.");
    request.usdtAmount = current.usdtAmount;
    request.fiatAmount = current.fiatAmount;
  }
  current.status = status;
  current.resolvedAt = now;
  return confirming
    ? `Buyer confirmed receiving ${current.usdtAmount} USDT and paying ${request.currency} ${current.fiatAmount}. Original terms: ${current.partialDelivery.originalUsdtAmount} USDT for ${request.currency} ${current.partialDelivery.originalFiatAmount}. Seller can now complete the verified sale.`
    : `Partial delivery report ${status}. The agreed sale remains ${request.usdtAmount} USDT for ${request.currency} ${request.fiatAmount}.`;
}
