// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";
import { createCommissionCheckoutWorkflow, type CheckoutDeposit } from "./commission-checkout-workflow";
import { commissionPaymentNotice, lastCommissionPayment, materializeCommissionShortfalls, recordCommissionShortfall } from "./commission-shortfall-ledger";
import { EVM_USDT_CHECKOUT_NETWORKS } from "./commission-evm-route";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";

const issuedAt = "2026-11-27T17:31:52.412Z";
const confirmedAt = "2026-11-27T17:38:05.000Z";
async function paymentFixture(network: "BEP20" | "TRC20" = "BEP20", verified = true) {
  let clock = Date.parse(issuedAt);
  let db = { users: [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" }],
    commissionRecords: [{ id: "admin-fee", sellerId: "seller", source: "admin_manual", rate: 0, grossAmount: 0,
      commissionAmount: 42, paymentStatus: "pending", createdAt: issuedAt, updatedAt: issuedAt,
      checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" } }],
    auditLogs: [], notifications: [] } as unknown as AlphaExchangeDb;
  recordCommissionShortfall(db, { settlementId: "earlier-payment", sellerId: "seller",
    shortfallMicros: 5748, excessMicros: 0, createdAt: "2026-11-27T03:00:00.000Z" });
  const route = network === "BEP20"
    ? { version: 3 as const, network, ...EVM_USDT_CHECKOUT_NETWORKS.BEP20,
      recipient: PLATFORM_RECEIVING_ADDRESSES.BEP20, fromBlock: 100, fromBlockHash: "0x" + "f".repeat(64) }
    : { version: 2 as const, network, recipient: "TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z" };
  const verify = vi.fn(async () => ({ verified, pending: !verified }));
  const workflow = createCommissionCheckoutWorkflow({
    legacyRetiredAt: clock - 3_600_000, now: () => clock, random: () => 17,
    ownerNetworks: async () => [network], prepareOwnerRoute: async () => route, verify,
    read: async () => structuredClone(db),
    atomic: async mutate => { const next = structuredClone(db); const result = mutate(next); db = next; return result; },
    destination: () => { throw new Error("Legacy destination must not be used"); },
  });
  const checkout = await workflow.issue({ sellerId: "seller", network });
  clock = Date.parse(confirmedAt);
  const signature = network === "BEP20" ? "0x" + "a".repeat(64) : "a".repeat(64);
  const receipt: CheckoutDeposit = { network, signature, recipient: route.recipient,
    amountMicros: 42_000_000, timestamp: Date.parse("2026-11-27T17:32:30.000Z"),
    ...(route.version === 3 ? { chainId: route.chainId, receiptKey: "evm:56:" + "a".repeat(64),
      coverage: { scope: [3, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":") } as CheckoutDeposit["coverage"] } : {}) };
  const result = await workflow.reconcile({ deposits: [receipt], deadline: clock + 60_000 });
  return { workflow, checkout, receipt, result, verify, get db() { return db; } };
}
describe("verified commission payment confirmation", () => {
  it.each(["BEP20", "TRC20"] as const)("confirms actual 42 received on %s, carries 0.005748, and keeps selling unlocked", async network => {
    const fixture = await paymentFixture(network);
    expect(fixture.checkout.dueMicros).toBe(42_005_748);
    expect(fixture.checkout.commissions).toHaveLength(2);
    expect(fixture.result).toMatchObject({ verified: 1, errors: 0, review: 0 });
    expect(fixture.verify).toHaveBeenCalledOnce();
    expect(await fixture.workflow.state("seller")).toMatchObject({
      status: "paid", pendingCount: 0, totalDueUsdt: 0, checkout: null,
      carriedShortfallUsdt: 0.005748,
      lastPayment: { dueUsdt: 42.005748, receivedUsdt: 42, carriedUsdt: 0.005748,
        confirmation: { source: "automatic_blockchain", network, confirmedAt } },
    });
    expect(fixture.db.commissionRecords).toHaveLength(2);
    expect(fixture.db.commissionRecords.every(row => row.paymentStatus === "paid" && row.paymentVerificationStatus === "verified")).toBe(true);
    const after = structuredClone(fixture.db);
    expect(materializeCommissionShortfalls(fixture.db, confirmedAt, "seller")).toBe(false);
    expect(fixture.db).toEqual(after);
    const notice = fixture.db.notifications[0];
    expect(notice.id).toBe(fixture.checkout.id + ":notification");
    expect(notice.message).toContain("Payment received and confirmed automatically by the blockchain. Received: 42 USDT.");
    expect(notice.message).toContain("0.005748 USDT will be added to your next commission");
    expect(notice.message).toContain("You can continue selling.");
    expect(notice.messageAr).toContain("تم استلام الدفعة وتأكيدها تلقائيًا عبر البلوكشين");
    expect(notice.messageAr).toContain("يمكنك متابعة البيع");
    expect(notice.message).not.toContain("Received: 42.005748");
    expect(await fixture.workflow.reconcile({ deposits: [fixture.receipt], deadline: Date.parse(confirmedAt) + 60_000 }))
      .toMatchObject({ verified: 0, errors: 0 });
    expect(fixture.db.notifications).toHaveLength(1);
    expect(await fixture.workflow.state("seller")).toMatchObject({ status: "paid", pendingCount: 0, totalDueUsdt: 0, carriedShortfallUsdt: 0.005748 });
  });
  it("does not create a successful confirmation or notification from a pending receipt", async () => {
    const fixture = await paymentFixture("BEP20", false);
    expect(fixture.result).toMatchObject({ verified: 0, pending: 1, errors: 0 });
    expect(lastCommissionPayment(fixture.db, "seller")).toBeNull();
    expect(fixture.db.notifications).toHaveLength(0);
    expect(await fixture.workflow.state("seller")).toMatchObject({ status: "waiting", pendingCount: 2, totalDueUsdt: 42.005748 });
  });
  it.each(["missing-issuance", "manual-actor", "unverified-member", "wrong-receipt-network", "wrong-received-amount", "wrong-wallet", "legacy-route"] as const)(
    "does not claim automatic blockchain confirmation with %s evidence", async flaw => {
      const fixture = await paymentFixture();
      const db = structuredClone(fixture.db);
      const event = db.auditLogs.find(row => row.id === fixture.checkout.id + ":settled")!;
      const value = event.newValue as Record<string, unknown>;
      const receipt = value.receipt as Record<string, unknown>;
      if (flaw === "missing-issuance") db.auditLogs = db.auditLogs.filter(row => row.id !== fixture.checkout.id + ":issued");
      if (flaw === "manual-actor") event.actorUserId = "owner";
      if (flaw === "unverified-member") db.commissionRecords[0].paymentVerificationStatus = "pending_verification";
      if (flaw === "wrong-receipt-network") receipt.network = "ERC20";
      if (flaw === "wrong-received-amount") receipt.amountMicros = 42_005_748;
      if (flaw === "wrong-wallet") receipt.recipient = "0x" + "b".repeat(40);
      if (flaw === "legacy-route") delete (value.checkout as Record<string, unknown>).onchainRoute;
      expect(lastCommissionPayment(db, "seller")).toMatchObject({ receivedUsdt: 42, carriedUsdt: 0.005748 });
      expect(lastCommissionPayment(db, "seller")?.confirmation).toBeUndefined();
    });
  it("keeps manual and legacy notification wording neutral and does not announce selling unlocked with another debt", () => {
    const neutral = commissionPaymentNotice(42_000_000, 5748, false);
    expect(neutral.message).not.toContain("blockchain");
    expect(neutral.messageAr).not.toContain("البلوكشين");
    const outstanding = commissionPaymentNotice(42_000_000, 5748, true, true);
    expect(outstanding.message).toContain("View your remaining balance");
    expect(outstanding.message).not.toContain("continue selling");
    expect(outstanding.messageAr).not.toContain("يمكنك متابعة البيع");
  });
});
