import { describe, expect, it } from "vitest";
import { actualDeliveryPreview } from "@alpha-traders/contracts";
import { recordPartialCashDelivery } from "./partial-cash-delivery";
import type { PurchaseRequest } from "@/types/alpha-exchange";

const now = "2026-12-04T08:00:00.000Z";
const later = "2026-12-04T08:01:00.000Z";
const makeRequest = (): PurchaseRequest => ({
  id: "request", tradeId: "trade", listingId: "listing", buyerId: "buyer", sellerId: "seller", buyerName: "Buyer",
  status: "funds_received", paymentMethod: "Face-to-Face (Meet in Person)", pricePerUsdt: "3.49",
  feePolicyVersion: "buyer_seller_1pct_v1", commissionCalculationVersion: "usdt_6dp_v2",
  usdtAmount: "10000", fiatAmount: "35249.00", currency: "ILS", network: "TRC20",
  createdAt: now, updatedAt: now, timeline: [],
});
const report = { action: "report_partial_delivery", actorUserId: "seller", value: "5390", actualCash: "18999.21", expectedUpdatedAt: now } as const;

describe("partial face-to-face delivery", () => {
  it("preserves agreed terms until both parties attest, then uses their exact amounts and permits a harmless repeat", () => {
    const req = makeRequest();
    const quote = actualDeliveryPreview(req, report.value);
    expect(quote).toMatchObject({ partial: true, breakdown: { fiatAmount: "18999.21", buyerFeeUsdt: "53.9", sellerFeeUsdt: "53.9", totalCommissionUsdt: "107.8" } });
    recordPartialCashDelivery(req, report, now);
    expect(req).toMatchObject({ status: "funds_received", usdtAmount: "10000", fiatAmount: "35249.00", amountAdjustmentCount: 1, termsProposal: { status: "pending" } });
    req.updatedAt = later;
    expect(recordPartialCashDelivery(req, report, later)).toBeNull();
    expect(req.amountAdjustmentCount).toBe(1);
    const accept = { ...report, action: "confirm_partial_delivery", actorUserId: "buyer", expectedUpdatedAt: later, proposalId: req.termsProposal!.id } as const;
    expect(() => recordPartialCashDelivery(req, { ...accept, actorUserId: "seller" }, later)).toThrow();
    expect(() => recordPartialCashDelivery(req, { ...accept, actualCash: "18999.20" }, later)).toThrow();
    expect(() => recordPartialCashDelivery(req, { ...accept, value: "5390.01" }, later)).toThrow();
    expect(() => recordPartialCashDelivery(req, { ...accept, proposalId: "other" }, later)).toThrow();
    expect(recordPartialCashDelivery(req, accept, later)).toContain("Buyer confirmed");
    expect(req).toMatchObject({ status: "funds_received", usdtAmount: "5390", fiatAmount: "18999.21", termsProposal: { status: "accepted", partialDelivery: { originalUsdtAmount: "10000", originalFiatAmount: "35249.00" } } });
    expect(recordPartialCashDelivery(req, accept, later)).toBeNull();
  });

  it.each([
    { paymentMethod: "Cardless ATM Withdrawal" }, { paymentMethod: "Bank Transfer" }, { usdtDemandId: "demand" },
    { completedAt: now }, { lockedAt: now }, { status: "review_open" }, { amountAdjustmentCount: 2 },
  ])("holds protected trade state for owner review %o", patch => {
    const req = Object.assign(makeRequest(), patch);
    const before = structuredClone(req);
    expect(() => recordPartialCashDelivery(req, report, later)).toThrow();
    expect(req).toEqual(before);
  });

  it.each([{ value: "10000" }, { value: "10001" }, { value: "0" }, { value: "5390.0000001" },
    { actorUserId: "buyer" }, { actorUserId: "outside" }, { actualCash: "20000" }, { expectedUpdatedAt: later }])("refuses ambiguous or unconfirmed reports %o", fields => {
    const req = makeRequest();
    expect(() => recordPartialCashDelivery(req, { ...report, ...fields }, later)).toThrow();
    expect(req.termsProposal).toBeUndefined();
  });

  it.each([["withdraw_terms", "seller", "withdrawn"], ["decline_terms", "buyer", "declined"]] as const)("returns to original terms on %s", (action, actorUserId, status) => {
    const req = makeRequest();
    recordPartialCashDelivery(req, report, now);
    recordPartialCashDelivery(req, { action, actorUserId, proposalId: req.termsProposal!.id, expectedUpdatedAt: now }, later);
    expect(req).toMatchObject({ usdtAmount: "10000", fiatAmount: "35249.00", amountAdjustmentCount: 1, termsProposal: { status } });
  });
});
