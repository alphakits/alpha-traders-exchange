import type { CommissionRecord, PurchaseRequest } from "@/types/alpha-exchange";

/** Attribute the current assessment to its original fee. Payments and later collections have their own ledger. */
export function assessedCommissions(records: CommissionRecord[], requests: PurchaseRequest[]) {
  const corrected = new Map(requests
    .filter(request => request.ownerCorrectedFees && request.completionReceipt?.totalPlatformFeeUsdt != null)
    .map(request => [request.id, Number(request.completionReceipt!.totalPlatformFeeUsdt)]));
  return records.filter(record => record.source !== "tolerance_carry_forward" && !record.correctionForRequestId)
    .map(record => ({
      createdAt: record.createdAt,
      historical: record.ownerSettlementAttestation?.source === "owner_attestation",
      amount: (record.purchaseRequestId ? corrected.get(record.purchaseRequestId) : undefined) ?? record.commissionAmount,
    }));
}
