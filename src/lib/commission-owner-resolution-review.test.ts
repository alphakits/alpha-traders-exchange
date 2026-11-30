// @vitest-environment node
import { describe, expect, it } from "vitest";
import { applyOwnerCommissionResolution, checkoutRetiredByOwner, commissionIsResolved, validOwnerCommissionResolution } from "@/lib/commission-owner-resolution";
import type { AlphaExchangeDb, CommissionRecord } from "@/types/alpha-exchange";
const now = "2026-11-28T02:00:00.000Z";
const operationId = "e4f7c053-b151-41c0-9317-1dce57fd5ad4";
const reason = "Owner reviewed the actual payment outside automatic checkout.";
const fee = (id = "fee-1"): CommissionRecord => ({ id, sellerId: "seller-1", commissionAmount: 40, paymentStatus: "pending",
  paymentVerificationStatus: "pending_verification", createdAt: "2026-11-27T00:00:00.000Z", updatedAt: "2026-11-27T00:00:00.000Z",
  paymentProvider: "manual", paymentNetwork: "TRC20", paymentSignature: "a".repeat(64), recipientWalletAddress: "synthetic-wallet",
  checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" } } as unknown as CommissionRecord);
const snapshot = (): AlphaExchangeDb => ({ users: [
  { id: "owner-1", role: "owner", roles: ["owner"], disabled: false },
  { id: "admin-1", role: "admin", roles: ["admin"], disabled: false },
], commissionRecords: [fee(), fee("fee-2")], auditLogs: [] } as unknown as AlphaExchangeDb);
const apply = (db: AlphaExchangeDb, extra = {}) => applyOwnerCommissionResolution(db, {
  commissionId: "fee-1", actorUserId: "owner-1", operationId, outcome: "paid", reason, ...extra,
}, now);
function issued(db: AlphaExchangeDb, id: string, ids: string[], sellerId = "seller-1") {
  db.auditLogs.push({ id: id + ":issued", actorUserId: sellerId, targetUserId: sellerId, createdAt: "2026-11-27T01:00:00.000Z",
    action: "commission_recorded", details: "Synthetic issuance", newValue: { kind: "commission_checkout_issued_v1",
      checkout: { id, sellerId, commissions: ids.map(id => ({ id, dueMicros: 40_000_000, createdAt: "2026-11-27T00:00:00.000Z" })) } } });
}
describe("independent owner commission resolution invariants", () => {
  it("records owner-paid provenance and retains prior payment evidence only in its immutable audit", () => {
    const db = snapshot();
    const previous = structuredClone(db.commissionRecords[0]);
    const result = apply(db);
    expect(result.changed).toBe(true);
    expect(result.commission).toMatchObject({ paymentStatus: "paid", paymentVerificationStatus: "verified", paymentProvider: "owner_manual", paidAt: now });
    expect(result.commission.paymentSignature).toBeUndefined();
    expect(result.commission.paymentNetwork).toBeUndefined();
    expect(result.commission.recipientWalletAddress).toBeUndefined();
    expect(result.resolution.previousPayment).toMatchObject({ paymentSignature: previous.paymentSignature, paymentNetwork: "TRC20" });
    expect(result.commission.checkoutPolicy).toEqual(previous.checkoutPolicy);
    expect(validOwnerCommissionResolution(db, result.commission)).toBe(true);
    expect(db.auditLogs).toHaveLength(1);
  });

  it("waives the fee without inventing received payment or blockchain verification", () => {
    const db = snapshot();
    const result = apply(db, { outcome: "waived", reason: "Owner waived this fee." });
    expect(result.commission.paymentStatus).toBe("waived");
    expect(commissionIsResolved(result.commission)).toBe(true);
    expect(result.commission.paymentProvider).toBeUndefined();
    expect(result.commission.paymentVerificationStatus).toBeUndefined();
    expect(result.commission.paidAt).toBeUndefined();
    expect(result.commission.paymentSignature).toBeUndefined();
    expect(validOwnerCommissionResolution(db, result.commission)).toBe(true);
    expect(db.auditLogs[0].details).toContain("no payment received");
  });

  it("retires every original and sibling invoice containing the resolved member without resolving its sibling fee", () => {
    const db = snapshot(), untouched = structuredClone(db.commissionRecords[1]);
    issued(db, "checkout-trc", ["fee-1", "fee-2"]);
    issued(db, "checkout-erc", ["fee-1", "fee-2"]);
    issued(db, "unrelated", ["fee-2"]);
    issued(db, "other-seller", ["fee-1"], "seller-2");
    const result = apply(db);
    expect(result.resolution.retiredCheckoutIds).toEqual(["checkout-erc", "checkout-trc"]);
    expect(checkoutRetiredByOwner(db, "checkout-trc")).toBe(true);
    expect(checkoutRetiredByOwner(db, "checkout-erc")).toBe(true);
    expect(checkoutRetiredByOwner(db, "unrelated")).toBe(false);
    expect(checkoutRetiredByOwner(db, "other-seller")).toBe(false);
    expect(db.commissionRecords[1]).toEqual(untouched);
  });

  it("returns the same canonical receipt for an exact retry and rejects changed operation terms", () => {
    const db = snapshot(), first = apply(db), committed = structuredClone(db);
    expect(apply(db)).toEqual({ commission: first.commission, resolution: first.resolution, changed: false });
    for (const change of [{ reason: "Changed reason" }, { outcome: "waived" }, { commissionId: "fee-2" }]) {
      expect(() => apply(db, change)).toThrow(/already been resolved/i);
      expect(db).toEqual(committed);
    }
  });

  it.each(["admin", "disabled", "revoked"])("checks canonical owner access for the %s case", access => {
    const db = snapshot();
    const actor = db.users[0];
    if (access === "disabled") actor.disabled = true;
    if (access === "revoked") { actor.role = "admin"; actor.roles = ["admin"]; }
    const before = structuredClone(db);
    expect(() => apply(db, { actorUserId: access === "admin" ? "admin-1" : "owner-1" })).toThrow(/active owner/i);
    expect(db).toEqual(before);
  });

  it.each(["paid", "verified", "batch"])("cannot overwrite a previously settled %s fee", kind => {
    const db = snapshot(), record = db.commissionRecords[0];
    if (kind === "paid") record.paymentStatus = "paid";
    if (kind === "verified") record.paymentVerificationStatus = "verified";
    if (kind === "batch") Object.assign(record, { paymentBatchSettlement: { batchId: "settled-checkout" } });
    const before = structuredClone(db);
    expect(() => apply(db)).toThrow(/settled commission/i);
    expect(db).toEqual(before);
  });

  it("requires the matching journal before treating a checkout as retired", () => {
    const db = snapshot();
    issued(db, "checkout-trc", ["fee-1"]);
    const result = apply(db);
    db.auditLogs = db.auditLogs.filter(entry => entry.id !== result.resolution.id);
    expect(validOwnerCommissionResolution(db, result.commission)).toBe(false);
    expect(checkoutRetiredByOwner(db, "checkout-trc")).toBe(false);
  });

  it("rejects replay if the fee identity was changed after the recorded owner decision", () => {
    const db = snapshot();
    apply(db);
    db.commissionRecords[0].commissionAmount = 41;
    expect(validOwnerCommissionResolution(db, db.commissionRecords[0])).toBe(false);
    expect(() => apply(db)).toThrow(/already been resolved/i);
  });
});
