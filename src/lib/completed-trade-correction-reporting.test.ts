import { describe, expect, it } from "vitest";
import { calculateTradeFinancialBreakdown, tradeReceiptRows } from "@alpha-traders/contracts";
import { receiptCommission, receiptRequest } from "@/test-utils/trade-receipt";
import { buildTradeReceipt } from "./trade-receipt";
import { assessedCommissions } from "./assessed-commissions";
import { calculateSellerMarketplaceInsights } from "./marketplace-insights";

function correctedTrade() {
  const request = receiptRequest({ usdtAmount: "100", pricePerUsdt: "3.25", fiatAmount: "325.00" });
  const receipt = buildTradeReceipt(request, receiptCommission)!;
  request.completionReceipt = {
    ...receipt, baseFiatAmount: "325.00", buyerFeeFiat: "0.00", sellerFeeUsdt: "2.5", buyerFeeUsdt: "0", totalPlatformFeeUsdt: "2.5",
    history: [...receipt.history, { event: "completed_trade_corrected", at: request.updatedAt, actor: "owner" }],
  };
  request.ownerCorrectedFees = {
    buyerFee: { mode: "fixed", value: "0" }, sellerFee: { mode: "fixed", value: "2.5" }, creditUsdt: "0", closedPayableIds: [],
  };
  return request;
}

describe("financial displays after a completed trade correction", () => {
  it("uses the corrected assessment even for a zero buyer fee, rather than recalculating the default rate", () => {
    const trade = correctedTrade();
    expect(calculateTradeFinancialBreakdown({ ...trade, pricePerUsdt: "3.25" })).toEqual({
      subtotal: "325.00", fiatAmount: "325.00", buyerFiatFee: "0.00", buyerFeeUsdt: "0", sellerFeeUsdt: "2.5", totalCommissionUsdt: "2.5",
    });
    expect(tradeReceiptRows(trade.completionReceipt!, "en")).toContainEqual(["Corrected trade total", "325.00 ILS"]);
    const insight = calculateSellerMarketplaceInsights({ requests: [trade], listings: [] });
    expect(insight.revenueGenerated).toBe(325);
    expect(insight.estimatedEarnings).toBe(316.875);
  });

  it("counts an assessment once on the original date, across prior payments and supplemental collection", () => {
    const request = correctedTrade();
    const original = { ...receiptCommission, paymentStatus: "paid" as const, commissionAmount: 2, createdAt: "2026-10-30" };
    const delta = { ...original, id: "supplement", source: "admin_manual" as const, purchaseRequestId: undefined, correctionForRequestId: request.id, commissionAmount: 0.5 };
    const manual = { ...original, id: "manual", source: "admin_manual" as const, purchaseRequestId: undefined, commissionAmount: 4 };
    expect(assessedCommissions([original, delta, manual], [request])).toEqual([
      { createdAt: original.createdAt, historical: false, amount: 2.5 },
      { createdAt: manual.createdAt, historical: false, amount: 4 },
    ]);
    expect(original.commissionAmount).toBe(2);
  });
});
