import { describe, expect, it } from "vitest";
import type { AlphaExchangeDb, CommissionRecord, PurchaseRequest } from "@/types/alpha-exchange";
import { applyCompletedTradeFees, planCompletedTradeFees, type CorrectionFeeInput } from "./completed-trade-correction-fees";
import { tradeCorrectionCreditMicros } from "./trade-correction-credit";
import { validOwnerCommissionResolution } from "./commission-owner-resolution";

const at = "2026-12-04T08:03:00.000Z";
const op = (n: number) => "10000000-0000-4000-8000-" + n.toString().padStart(12, "0");

function fixture(status: CommissionRecord["paymentStatus"] = "pending") {
  const request = { id: "request", tradeId: "trade", displayNumber: 337, listingId: "listing", sellerId: "seller", buyerId: "buyer",
    usdtAmount: "10000", pricePerUsdt: "3.49", fiatAmount: "35249.00", feePolicyVersion: "buyer_seller_1pct_v1",
    commissionCalculationVersion: "usdt_6dp_v2", status: "review_open", completedAt: at } as PurchaseRequest;
  const fee: CommissionRecord = { id: "fee", purchaseRequestId: "request", source: "trade", sellerId: "seller", buyerId: "buyer",
    grossAmount: 35249, commissionAmount: 200, buyerFeeCollectedAmount: 100, sellerFeeAmount: 100, rate: .01, paymentStatus: status,
    paymentExpectedAmount: 200.000005, paymentExpectedAmountMode: "unique_v1", paymentExpectedAmountAssignedAt: at,
    dueAt: at, updatedAt: at, createdAt: at };
  const db = { purchaseRequests: [request], commissionRecords: [fee], auditLogs: [], users: [{ id: "owner", role: "owner" }] } as unknown as AlphaExchangeDb;
  const correct = (input: CorrectionFeeInput, operation = 1) => {
    const plan = planCompletedTradeFees(db, request, input);
    applyCompletedTradeFees(db, request, plan, { actorUserId: "owner", operationId: op(operation), at });
    request.fiatAmount = plan.financials.fiatAmount;
    request.usdtAmount = plan.usdtAmount;
    request.completionReceipt = { ...request.completionReceipt, buyerFeeFiat: plan.financials.buyerFiatFee, baseFiatAmount: plan.financials.subtotal,
      sellerFeeUsdt: plan.financials.sellerFeeUsdt, buyerFeeUsdt: plan.financials.buyerFeeUsdt,
      totalPlatformFeeUsdt: plan.financials.totalCommissionUsdt } as PurchaseRequest["completionReceipt"];
    return plan;
  };
  return { request, fee, db, correct };
}

describe("completed trade fee corrections", () => {
  it("reconciles an unsubmitted fee and permanently retains issued amounts", () => {
    const { db, fee, correct } = fixture();
    db.commissionRecords.push({ ...fee, purchaseRequestId: "other", id: "other", paymentExpectedAmount: 107.800001, paymentReservedExpectedAmounts: [107.800002] });
    const result = correct({ usdtAmount: "5390" });
    expect(result.financials).toEqual({ subtotal: "18811.10", buyerFiatFee: "188.11", fiatAmount: "18999.21",
      sellerFeeUsdt: "53.9", buyerFeeUsdt: "53.9", totalCommissionUsdt: "107.8" });
    expect(fee).toMatchObject({ commissionAmount: 107.8, paymentExpectedAmount: 107.800003, paymentReservedExpectedAmounts: [200.000005],
      buyerFeeCollectedAmount: 53.9, sellerFeeAmount: 53.9, paymentStatus: "pending", grossAmount: 18999.21 });
    expect(db.commissionRecords[1]?.paymentExpectedAmount).toEqual(107.800001);
  });
  it.each(["pending", "paid"] as const)("skips permanent checkout reservations when assigning a %s correction reference", status => {
    const { db, request } = fixture(status);
    const plan = planCompletedTradeFees(db, request, { usdtAmount: status === "paid" ? "11000" : "5390" });
    const first = status === "paid" ? 20000001 : 107800001;
    applyCompletedTradeFees(db, request, plan, { actorUserId: "owner", operationId: op(1), at,
      durableReservedMicros: new Set([first, first + 1]) });
    expect(db.commissionRecords.at(-1)?.paymentExpectedAmount).toBe((first + 2) / 1e6);
  });
  it("reuses explicit percentage and fixed rules and resets to original policy on demand", () => {
    const { correct } = fixture();
    const first = correct({ usdtAmount: "5390", buyerFee: { mode: "percent", value: "0.5" }, sellerFee: { mode: "fixed", value: "12.5" } });
    expect(first.financials).toMatchObject({ buyerFeeUsdt: "26.95", sellerFeeUsdt: "12.5", totalCommissionUsdt: "39.45", buyerFiatFee: "94.06", fiatAmount: "18905.16" });
    expect(correct({ usdtAmount: "200" }, 2).financials).toMatchObject({ buyerFeeUsdt: "1", sellerFeeUsdt: "12.5" });
    expect(correct({ usdtAmount: "200", buyerFee: { mode: "default" }, sellerFee: { mode: "default" } }, 3).financials).toMatchObject({ buyerFeeUsdt: "2", sellerFeeUsdt: "2" });
  });
  it("recovers a missing legacy split only when established by issued policy and amount", () => {
    const { fee, request, db } = fixture();
    delete fee.sellerFeeAmount; delete fee.buyerFeeCollectedAmount;
    const plan = planCompletedTradeFees(db, request, { usdtAmount: "5390" });
    expect(plan.beforeFinancials).toMatchObject({ buyerFeeUsdt: "100", sellerFeeUsdt: "100" });
    expect(plan.financials).toMatchObject({ buyerFeeUsdt: "53.9", sellerFeeUsdt: "53.9" });
    fee.commissionAmount = 42;
    expect(() => planCompletedTradeFees(db, request, { usdtAmount: "5390" })).toThrow(/split is missing/);
  });
  it("preserves seller-only legacy rounding on original trades", () => {
    const { request, fee, correct } = fixture();
    delete request.feePolicyVersion; delete request.commissionCalculationVersion;
    request.fiatAmount = "34900.00"; fee.commissionAmount = 100; fee.buyerFeeCollectedAmount = 0;
    expect(correct({ usdtAmount: "0.1" }).financials).toEqual({ subtotal: "0.35", buyerFiatFee: "0.00", fiatAmount: "0.35", sellerFeeUsdt: "0.01", buyerFeeUsdt: "0", totalCommissionUsdt: "0.01" });
  });
  it("rejects submitted or issued fee changes and has no preview side effects", () => {
    const s = fixture();
    s.fee.paymentSubmittedAt = at;
    const before = structuredClone(s.db);
    expect(() => planCompletedTradeFees(s.db, s.request, { usdtAmount: "5390" })).toThrow(/progress/);
    expect(s.db).toEqual(before);
    delete s.fee.paymentSubmittedAt;
    s.db.auditLogs.push({ id: "invoice:issued", createdAt: at, actorUserId: "seller", targetUserId: "seller", action: "commission_recorded",
      details: "", newValue: { kind: "commission_checkout_issued_v1", checkout: { id: "invoice", createdAt: at, sellerId: "seller",
        network: "TRC20", expectedMicros: 200000100, requestedMicros: 200000100, dueMicros: 200000000,
        commissions: [{ id: "fee", dueMicros: 200000000, createdAt: at }] } } });
    expect(() => planCompletedTradeFees(s.db, s.request, { usdtAmount: "5390" })).toThrow(/progress/);
  });
  it("keeps all settled fields immutable and journals credits only once per revision", () => {
    const { db, fee, correct } = fixture("paid");
    Object.assign(fee, { paymentSignature: "immutable hash", paidAt: at, paymentVerificationStatus: "verified" });
    const original = structuredClone(fee);
    const lower = correct({ usdtAmount: "5390" });
    expect(lower).toMatchObject({ creditUsdt: "92.2", outstandingUsdt: "0" });
    expect(db.commissionRecords).toEqual([original]);
    expect(tradeCorrectionCreditMicros(db, "seller")).toBe(92200000);
    const up = correct({ usdtAmount: "11000" }, 2);
    expect(up).toMatchObject({ creditUsdt: "0", outstandingUsdt: "20" });
    expect(tradeCorrectionCreditMicros(db, "seller")).toBe(0);
    expect(db.commissionRecords[0]).toEqual(original);
    expect(db.commissionRecords[1]).toMatchObject({ source: "admin_manual", correctionForRequestId: "request", commissionAmount: 20, paymentStatus: "pending" });
    expect(db.commissionRecords[1]?.purchaseRequestId).toBeUndefined();
    expect(correct({ usdtAmount: "10500" }, 3).outstandingUsdt).toBe("10");
    const extra = db.commissionRecords[1]!;
    expect(extra.paymentReservedExpectedAmounts).toEqual([20.000001]);
    extra.paymentStatus = "paid"; extra.paidAt = at;
    const oldExtra = structuredClone(extra);
    const last = correct({ usdtAmount: "10000" }, 4);
    expect(last).toMatchObject({ creditUsdt: "10", outstandingUsdt: "0" });
    expect(extra).toEqual(oldExtra);
  });
  it.each([
    { receivedMicros: 198000000, shortfallPolicy: "carry_forward_v1", carriedMicros: 2000000, creditUsdt: "100" },
    { receivedMicros: 198000000, shortfallPolicy: undefined, carriedMicros: undefined, creditUsdt: "98" },
    { receivedMicros: 202000000, shortfallPolicy: "carry_forward_v1", carriedMicros: 0, creditUsdt: "100" },
  ])("separates the revised assessment from historical tolerance settlement $receivedMicros/$shortfallPolicy", sample => {
    const { db, fee, correct } = fixture("paid");
    Object.assign(fee, { paymentBatchSettlement: { commissionId: "fee", amountDueMicros: 200000000,
      receivedMicros: sample.receivedMicros, waivedMicros: Math.max(0, 200000000 - sample.receivedMicros),
      shortfallPolicy: sample.shortfallPolicy, carriedMicros: sample.carriedMicros } });
    const previousFee = structuredClone(fee);
    if (sample.carriedMicros) db.commissionRecords.push({ ...fee, purchaseRequestId: undefined, id: "carried",
      source: "tolerance_carry_forward", commissionAmount: 2, paymentStatus: "pending" });
    expect(correct({ usdtAmount: "5000" })).toMatchObject({ outstandingUsdt: "0", creditUsdt: sample.creditUsdt });
    expect(fee).toEqual(previousFee);
    if (sample.carriedMicros) expect(db.commissionRecords[1]).toMatchObject({ id: "carried", commissionAmount: 2, paymentStatus: "pending" });
  });
  it("preserves owner-paid attestation as an accounting settlement and never treats test writeoffs as cash", () => {
    const { fee, correct } = fixture("paid");
    Object.assign(fee, { ownerSettlementAttestation: { source: "owner_attestation", operationId: "historical" } });
    const before = structuredClone(fee);
    expect(correct({ usdtAmount: "5000" }).creditUsdt).toBe("100");
    expect(fee).toEqual(before);
    const reset = fixture("paid");
    reset.fee.paymentProvider = "qa_reset";
    expect(reset.correct({ usdtAmount: "5000" })).toMatchObject({ creditUsdt: "0", outstandingUsdt: "0" });
  });
  it("waives zero payable via the existing resolution journal without giving cash credit or fictitious cash coverage on a later revision", () => {
    const { db, fee, correct } = fixture();
    correct({ usdtAmount: "10000", sellerFee: { mode: "fixed", value: "0" }, buyerFee: { mode: "fixed", value: "0" } });
    expect(validOwnerCommissionResolution(db, fee)).toBe(true);
    expect(fee.paymentStatus).toBe("waived");
    expect(tradeCorrectionCreditMicros(db, "seller")).toBe(0);
    const revived = correct({ usdtAmount: "5390", buyerFee: { mode: "default" }, sellerFee: { mode: "default" } }, 2);
    expect(revived).toMatchObject({ outstandingUsdt: "107.8", creditUsdt: "0" });
    expect(db.commissionRecords[1]?.commissionAmount).toBe(107.8);
  });
  it("preserves a separately granted waiver without creating a cash credit", () => {
    const { db, correct } = fixture("waived");
    expect(correct({ usdtAmount: "5390" })).toMatchObject({ outstandingUsdt: "0", creditUsdt: "0" });
    expect(db.commissionRecords).toHaveLength(1);
  });
});
