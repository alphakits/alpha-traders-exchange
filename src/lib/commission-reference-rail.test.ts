// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, CommissionRecord } from "@/types/alpha-exchange";
import { CANONICAL_BEP20_COMMISSION_WALLET, CANONICAL_TRC20_COMMISSION_WALLET } from "./commission-config";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";
import { commissionReferencesShareReceivingRail } from "./commission-reference-rail";
import { CHECKOUT_ATTEMPT, CHECKOUT_ISSUED, CHECKOUT_SETTLED, createCommissionCheckoutWorkflow, type CheckoutDeposit } from "./commission-checkout-workflow";

const trust = { network: "TRC20", onchainRoute: { version: 2, network: "TRC20", recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 } };
const evm = { network: "BEP20", onchainRoute: { network: "BEP20", recipient: PLATFORM_RECEIVING_ADDRESSES.BEP20 } };
const policy = { version: 3, id: "owner_wallet_usdt_v3" } as const;

describe("receiving-rail amount references", () => {
  it.each([
    ["historical ERC20 amount cannot reserve a TRON transfer", { paymentNetwork: "ERC20" }, trust, false],
    ["same network and Trust recipient competes", { paymentNetwork: "TRC20", recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.TRC20 }, trust, true],
    ["old TRON recipient cannot receive a Trust transfer", { paymentNetwork: "TRC20" }, trust, false],
    ["unsubmitted legacy invoice only owns legacy recipients", {}, trust, false],
    ["unsubmitted legacy invoice still competes on old TRON", {}, { network: "TRC20" }, true],
    ["unsubmitted legacy invoice still competes on old BSC", {}, { network: "BEP20" }, true],
    ["old BSC recipient cannot receive a Trust transfer", { paymentNetwork: "BEP20", recipientWalletAddress: CANONICAL_BEP20_COMMISSION_WALLET }, evm, false],
    ["EVM recipients compare without checksum case", { paymentNetwork: "BEP20", recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.BEP20.toLowerCase() }, evm, true],
    ["identical EVM address on a different chain is disjoint", { paymentNetwork: "ERC20", recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.BEP20 }, evm, false],
    ["address-only EVM reference retains both possible chains", { recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.BEP20 }, evm, true],
    ["address-only TRON reference retains that recipient", { recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.TRC20 }, trust, true],
    ["unknown network cannot release a reference", { paymentNetwork: "unsupported" }, trust, true],
    ["unknown recipient retains the known network", { paymentNetwork: "TRC20", recipientWalletAddress: "invalid" }, trust, true],
    ["malformed issued route cannot release a reference", { onchainRoute: { network: "TRC20", recipient: "invalid" } }, trust, true],
    ["null route cannot release a reference", { onchainRoute: null }, trust, true],
    ["unissued owner fee retains all selectable rails", { checkoutPolicy: policy }, trust, true],
    ["pending owner fee cannot infer a destination from stale payment fields", { checkoutPolicy: policy, paymentNetwork: "ERC20", paymentStatus: "pending" }, trust, true],
    ["verified owner payment uses its recorded network", { checkoutPolicy: policy, paymentNetwork: "ERC20", paymentStatus: "paid", paymentVerificationStatus: "verified" }, trust, false],
    ["paid owner fee missing recipient retains that network", { checkoutPolicy: policy, paymentStatus: "paid", paymentVerificationStatus: "verified", paymentNetwork: "TRC20" }, trust, true],
    ["missing checkout cannot release a reference", { paymentNetwork: "ERC20" }, null, true],
  ])("%s", (_name, reference, checkout, expected) => {
    expect(commissionReferencesShareReceivingRail(reference, checkout)).toBe(expected);
    expect(commissionReferencesShareReceivingRail(checkout, reference)).toBe(expected);
  });
});

function harness() {
  let clock = Date.parse("2026-11-29T17:25:24.495Z");
  const createdAt = new Date(clock - 60_000).toISOString();
  let snapshot = { users: [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" }],
    commissionRecords: [{ id: "current", sellerId: "seller", source: "trade", commissionAmount: 6.988934,
      paymentStatus: "pending", paymentVerificationStatus: undefined, createdAt, updatedAt: createdAt, checkoutPolicy: policy }],
    auditLogs: [], notifications: [] } as unknown as AlphaExchangeDb;
  let commitFailure: Error | undefined;
  const verify = vi.fn(async (): Promise<{ verified: boolean; pending?: boolean }> => ({ verified: true }));
  const service = createCommissionCheckoutWorkflow({ read: async () => snapshot,
    atomic: async operation => {
      const next = structuredClone(snapshot); const result = operation(next);
      if (commitFailure) { const error = commitFailure; commitFailure = undefined; throw error; }
      snapshot = next; return result;
    },
    ownerNetworks: async () => ["TRC20"], prepareOwnerRoute: async () => ({ version: 2, network: "TRC20", recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 }),
    ownerNetworkChangesEnabled: true, legacyRetiredAt: clock - 120_000,
    now: () => clock, random: () => 0, destination: () => PLATFORM_RECEIVING_ADDRESSES.TRC20, verify,
  });
  function other(fields: Partial<CommissionRecord> = {}) {
    snapshot.commissionRecords.push({ id: "historical", sellerId: "another-seller", source: "trade", commissionAmount: 7,
      paymentStatus: "paid", paymentVerificationStatus: "verified", paymentNetwork: "ERC20",
      createdAt: "2026-09-10T00:00:00.000Z", updatedAt: "2026-09-10T00:00:00.000Z", paidAt: "2026-09-10T00:00:00.000Z", ...fields } as CommissionRecord);
  }
  const receipt = (changes: Partial<CheckoutDeposit> = {}): CheckoutDeposit => ({ network: "TRC20", recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20,
    signature: "a".repeat(64), amountMicros: 7_000_000, timestamp: clock + 83_505, ...changes });
  async function reconcile(deposit = receipt()) {
    clock = Math.max(clock, deposit.timestamp + 1_000);
    return service.reconcile({ deposits: [deposit], deadline: clock + 60_000 });
  }
  return { service, verify, other, receipt, reconcile, get snapshot() { return snapshot; },
    failNextCommit(error: Error) { commitFailure = error; } };
}

describe("Trust commission payment attribution", () => {
  it("credits the observed 7 USDT for 6.988934 due despite unrelated paid ERC20 7, once only", async () => {
    const h = harness(); h.other();
    const checkout = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const receipt = h.receipt();
    expect(checkout.dueMicros).toBe(6_988_934);
    expect(await h.reconcile(receipt)).toMatchObject({ checked: 1, verified: 1, errors: 0, review: 0 });
    expect(h.verify).toHaveBeenCalledWith(receipt, Date.parse(checkout.createdAt), checkout.onchainRoute);
    expect(h.snapshot.commissionRecords.find(row => row.id === "current")).toMatchObject({ paymentStatus: "paid", paymentVerificationStatus: "verified",
      paymentBatchSettlement: { groupReceivedMicros: 7_000_000, groupDueMicros: 6_988_934, excessMicros: 11_066 } });
    expect(h.snapshot.commissionRecords.find(row => row.id === "historical")?.paymentNetwork).toBe("ERC20");
    expect(await h.reconcile(receipt)).toMatchObject({ verified: 0, errors: 0 });
    expect(h.snapshot.auditLogs.filter(row => (row.newValue as { kind?: string })?.kind === CHECKOUT_SETTLED)).toHaveLength(1);
    expect(h.snapshot.notifications).toHaveLength(1);
  });

  it.each([
    ["legacy TRON recipient", { paymentNetwork: "TRC20", recipientWalletAddress: CANONICAL_TRC20_COMMISSION_WALLET }],
    ["verified owner ERC20 payment", { checkoutPolicy: policy, paymentNetwork: "ERC20", recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.ERC20 }],
  ] as const)("does not block on a proven different rail: %s", async (_name, historical) => {
    const h = harness(); h.other(historical);
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.reconcile()).toMatchObject({ verified: 1, review: 0, errors: 0 });
  });

  it.each([
    ["same recipient", { paymentNetwork: "TRC20", recipientWalletAddress: PLATFORM_RECEIVING_ADDRESSES.TRC20 }],
    ["unknown recipient", { paymentNetwork: "TRC20", recipientWalletAddress: "invalid" }],
    ["unissued submitted owner policy", { checkoutPolicy: policy, paymentStatus: "pending", paymentVerificationStatus: "pending_verification" }],
  ] as const)("keeps a genuine or unknown rail reference conflict unpaid: %s", async (_name, historical) => {
    const h = harness(); h.other(historical);
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.reconcile()).toMatchObject({ verified: 0, review: 1, reviewReasons: { payment_reference_conflict: 1 } });
    expect(h.verify).not.toHaveBeenCalled();
    expect(h.snapshot.commissionRecords.find(row => row.id === "current")?.paymentStatus).toBe("pending");
  });

  it("does not reserve an amount for a pristine unissued owner fee, or allow later receipt reuse", async () => {
    const h = harness();
    h.other({ paymentStatus: "pending", paymentVerificationStatus: undefined, paymentNetwork: undefined,
      paidAt: undefined, checkoutPolicy: policy });
    h.snapshot.users.push({ ...h.snapshot.users[0], id: "another-seller" });
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const receipt = h.receipt();
    expect(await h.reconcile(receipt)).toMatchObject({ verified: 1, errors: 0 });
    await h.service.issue({ sellerId: "another-seller", network: "TRC20" });
    expect(await h.reconcile({ ...receipt, timestamp: receipt.timestamp + 2_000 })).toMatchObject({ verified: 0 });
    expect(h.snapshot.commissionRecords.find(row => row.id === "historical")?.paymentStatus).toBe("pending");
    expect(h.verify).toHaveBeenCalledTimes(1);
  });

  it.each(["TRC20", "BEP20"] as const)("binds a pending owner fee to its issued %s route", async network => {
    const h = harness();
    const current = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    h.other({ paymentStatus: "pending", paymentVerificationStatus: undefined, paymentNetwork: undefined,
      paidAt: undefined, checkoutPolicy: policy });
    const other = h.snapshot.commissionRecords.find(row => row.id === "historical")!;
    // Legacy instructions are valid immutable checkout records too. This owner
    // fee fixture uses a v3 EVM route when selecting BEP20.
    const route = network === "TRC20" ? current.onchainRoute : {
      version: 3, network, chainId: 56, tokenContract: "0x55d398326f99059ff775485246999027b3197955", decimals: 18,
      recipient: PLATFORM_RECEIVING_ADDRESSES.BEP20, fromBlock: 100, fromBlockHash: "0x" + "b".repeat(64) };
    const checkout = { ...current, id: "checkout-owner-other", sellerId: other.sellerId, network, onchainRoute: route,
      dueMicros: 7_000_000, expectedMicros: 7_000_001, requestedMicros: 7_000_000, roundedMicros: undefined,
      commissions: [{ id: other.id, createdAt: other.createdAt, dueMicros: 7_000_000 }] };
    h.snapshot.auditLogs.push({ id: checkout.id + ":issued", actorUserId: checkout.sellerId, targetUserId: checkout.sellerId,
      createdAt: checkout.createdAt, action: "commission_recorded", details: "Synthetic immutable owner instruction", newValue: { kind: CHECKOUT_ISSUED, checkout } });
    const result = await h.reconcile();
    if (network === "BEP20") expect(result).toMatchObject({ verified: 1, errors: 0 });
    else expect(result).toMatchObject({ verified: 0, reviewReasons: { payment_reference_conflict: 1 } });
  });

  it("still refuses an overlapping unpaid checkout at the same Trust recipient", async () => {
    const h = harness();
    const first = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    h.other({ id: "competing", commissionAmount: 6.5, paymentStatus: "pending", paymentVerificationStatus: undefined, paymentNetwork: undefined, checkoutPolicy: policy });
    const competing = h.snapshot.commissionRecords.find(row => row.id === "competing")!;
    const checkout = { ...first, id: "checkout-competitor", sellerId: competing.sellerId, dueMicros: 6_500_000,
      expectedMicros: 6_500_001, requestedMicros: 6_500_000, roundedMicros: undefined,
      commissions: [{ id: competing.id, createdAt: competing.createdAt, dueMicros: 6_500_000 }] };
    h.snapshot.auditLogs.push({ id: checkout.id + ":issued", actorUserId: checkout.sellerId, targetUserId: checkout.sellerId,
      createdAt: checkout.createdAt, action: "commission_recorded", details: "Synthetic competing instruction", newValue: { kind: CHECKOUT_ISSUED, checkout } });
    expect(await h.reconcile(h.receipt({ amountMicros: 6_900_000 }))).toMatchObject({ verified: 0, reviewReasons: { ambiguous_payment_amount: 1 } });
    expect(h.verify).not.toHaveBeenCalled();
  });

  it("leaves the fee unpaid when canonical proof remains pending", async () => {
    const h = harness(); h.other(); h.verify.mockResolvedValue({ verified: false, pending: true });
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.reconcile()).toMatchObject({ verified: 0, pending: 1 });
    expect(h.snapshot.commissionRecords.find(row => row.id === "current")?.paymentStatus).toBe("pending");
    expect(h.snapshot.notifications).toHaveLength(0);
  });

  it("records a safe settlement stage and SQLSTATE after rollback, without claiming payment", async () => {
    const h = harness(); h.other();
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    h.failNextCommit(Object.assign(new Error("private database payload must not be recorded"), { code: "23505" }));
    expect(await h.reconcile()).toMatchObject({ verified: 0, errors: 1, failureStages: { settlement: 1 } });
    expect(h.snapshot.commissionRecords.find(row => row.id === "current")?.paymentStatus).toBe("pending");
    expect(h.snapshot.notifications).toHaveLength(0);
    const attempt = h.snapshot.auditLogs.find(row => (row.newValue as { kind?: string })?.kind === CHECKOUT_ATTEMPT);
    expect(attempt?.newValue).toMatchObject({ code: "verification_unavailable", failureStage: "settlement", sqlState: "23505" });
    expect(JSON.stringify(attempt)).not.toContain("private database payload");
  });

  it("distinguishes unavailable finality proof from database settlement", async () => {
    const h = harness(); h.other();
    h.verify.mockRejectedValue(Object.assign(new Error("private provider details"), { code: "23505" }));
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.reconcile()).toMatchObject({ verified: 0, errors: 1, failureStages: { proof: 1 } });
    const attempt = h.snapshot.auditLogs.find(row => (row.newValue as { kind?: string })?.kind === CHECKOUT_ATTEMPT)?.newValue;
    expect(attempt).toMatchObject({ code: "verification_unavailable", failureStage: "proof" });
    expect(attempt).not.toHaveProperty("sqlState");
    expect(JSON.stringify(attempt)).not.toContain("private provider details");
  });

  it.each([-2_000_000, 2_000_000])("preserves the inclusive tolerance boundary %i micros", async delta => {
    const h = harness(); await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.reconcile(h.receipt({ amountMicros: 6_988_934 + delta }))).toMatchObject({ verified: 1, errors: 0 });
    expect(h.snapshot.commissionRecords.find(row => row.id === "current")).toMatchObject({ paymentBatchSettlement: {
      groupReceivedMicros: 6_988_934 + delta, carriedMicros: Math.max(0, -delta), excessMicros: Math.max(0, delta) } });
  });

  it.each([-2_000_001, 2_000_001])("refuses the first micro outside tolerance %i", async delta => {
    const h = harness(); await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.reconcile(h.receipt({ amountMicros: 6_988_934 + delta }))).toMatchObject({ checked: 0, verified: 0 });
    expect(h.verify).not.toHaveBeenCalled();
  });
});
