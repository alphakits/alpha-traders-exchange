// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createCommissionCheckoutWorkflow } from "./commission-checkout-workflow";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";
import { commissionShortfallBalances, materializeCommissionShortfalls, recordCommissionShortfall } from "./commission-shortfall-ledger";
const now = "2026-10-17T10:00:00.000Z";
const empty = () => ({ commissionRecords: [], auditLogs: [] } as unknown as AlphaExchangeDb);
const settle = (db: AlphaExchangeDb, id = "payment-1", shortfall = 2_000_000, excess = 0, sellerId = "seller") =>
  recordCommissionShortfall(db, { settlementId: id, sellerId, shortfallMicros: shortfall, excessMicros: excess, createdAt: now });
const due = (db: AlphaExchangeDb, sellerId = "seller") => db.commissionRecords.push({ id: `new-${sellerId}`, sellerId,
  rate: .01, grossAmount: 2000, commissionAmount: 40, paymentStatus: "pending", createdAt: now, updatedAt: now });
describe("future commission shortfalls", () => {
  it("preserves historical settled waivers and original paid records", () => {
    const db = empty(); due(db); db.commissionRecords[0].paymentStatus = "paid";
    db.auditLogs.push({ id: "historical:settled", action: "commission_paid", actorUserId: "seller", targetUserId: "seller", createdAt: now,
      details: "Historical waiver", newValue: { kind: "commission_checkout_settled_v1", plan: { waivedMicros: 2_000_000 } } });
    const historical = structuredClone(db);
    expect(materializeCommissionShortfalls(db, now)).toBe(false);
    expect(db).toEqual(historical); expect(commissionShortfallBalances(db).size).toBe(0);
  });
  it("persists a single deferred balance and applies it once when another commission becomes payable", () => {
    let db = empty(); settle(db); settle(db);
    expect(materializeCommissionShortfalls(db, now)).toBe(false);
    db = JSON.parse(JSON.stringify(db)); due(db);
    expect(materializeCommissionShortfalls(db, now)).toBe(true);
    expect(materializeCommissionShortfalls(db, now)).toBe(false);
    expect(db.commissionRecords.map(row => row.commissionAmount)).toEqual([40, 2]);
    expect(db.commissionRecords[1]).toMatchObject({ source: "tolerance_carry_forward", rate: 0, grossAmount: 0 });
    expect(commissionShortfallBalances(db).get("seller")).toBe(0);
  });
  it("does not leave concurrent pre-issued shortfalls accumulating above the allowance", () => {
    const db = empty(); settle(db); settle(db, "payment-2");
    expect(materializeCommissionShortfalls(db, now)).toBe(true);
    expect(db.commissionRecords).toHaveLength(1);
    expect(db.commissionRecords[0].commissionAmount).toBe(4);
    expect(commissionShortfallBalances(db).get("seller")).toBe(0);
  });
  it("uses excess against an existing deferred balance without creating a negative credit or double offset", () => {
    const db = empty(); settle(db);
    expect(settle(db, "payment-2", 0, 3_000_000)).toBe(2_000_000);
    expect(settle(db, "payment-2", 0, 3_000_000)).toBe(2_000_000);
    expect(commissionShortfallBalances(db).get("seller")).toBe(0);
    expect(materializeCommissionShortfalls(db, now)).toBe(false);
  });
  it("keeps a one-micro-USDT balance and separates sellers", () => {
    const db = empty(); settle(db, "a", 1); settle(db, "b", 2_000_000, 0, "other"); due(db);
    materializeCommissionShortfalls(db, now);
    expect(db.commissionRecords[1].commissionAmount).toBe(.000001);
    expect(commissionShortfallBalances(db).get("other")).toBe(2_000_000);
    expect(db.commissionRecords.every(row => row.sellerId === "seller")).toBe(true);
  });
  it("rejects changed settlement retries and invalid precision before mutation", () => {
    const db = empty(); settle(db); const before = structuredClone(db);
    expect(() => settle(db, "payment-1", 1)).toThrow("changed");
    expect(() => settle(db, "bad", .5)).toThrow("Invalid");
    expect(db).toEqual(before);
  });
});

describe("carried balance checkout policy", () => {
  const ownerPolicy = { version: 3, id: "owner_wallet_usdt_v3" } as const;
  const ownerNow = "2026-11-27T16:00:00.000Z";
  function ownerDue(db: AlphaExchangeDb, source: "trade" | "admin_manual" = "admin_manual") {
    due(db);
    Object.assign(db.commissionRecords[0], { source, commissionAmount: 84, grossAmount: 4200,
      createdAt: ownerNow, updatedAt: ownerNow, checkoutPolicy: { ...ownerPolicy } });
  }
  it.each(["trade", "admin_manual"] as const)("inherits the approved %s fee policy only for the new ledger-backed balance", source => {
    const db = empty(); settle(db, "original-receipt", 5748); ownerDue(db, source);
    const originalFee = structuredClone(db.commissionRecords[0]);
    const originalLedger = structuredClone(db.auditLogs);
    expect(materializeCommissionShortfalls(db, ownerNow, "seller")).toBe(true);
    expect(db.commissionRecords[0]).toEqual(originalFee);
    expect(db.commissionRecords[1]).toMatchObject({ source: "tolerance_carry_forward",
      commissionAmount: 0.005748, rate: 0, grossAmount: 0, paymentStatus: "pending", checkoutPolicy: ownerPolicy });
    expect(db.commissionRecords[1].onchainRoute).toBeUndefined();
    expect(db.auditLogs.slice(1)).toEqual(originalLedger);
    expect(db.auditLogs[0].newValue).toMatchObject({ kind: "commission_shortfall_applied_v1",
      commissionId: db.commissionRecords[1].id, sellerId: "seller", deltaMicros: -5748 });
    const after = structuredClone(db);
    expect(materializeCommissionShortfalls(db, ownerNow, "seller")).toBe(false);
    expect(db).toEqual(after);
  });
  it.each([84, 42])("issues and verifies the full %s-USDT admin commission plus carried balance without leaving a held balance", async amount => {
    let db = empty(); settle(db, "verified-previous-payment", 5748); ownerDue(db); db.commissionRecords[0].commissionAmount = amount;
    db.users = [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" }] as AlphaExchangeDb["users"];
    db.notifications = [];
    const timestamp = Date.parse(ownerNow);
    const route = { version: 2, network: "TRC20", recipient: "TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z" } as const;
    const workflow = createCommissionCheckoutWorkflow({
      legacyRetiredAt: timestamp - 3600000, now: () => timestamp, random: () => 17,
      ownerNetworks: async () => ["TRC20"], prepareOwnerRoute: async () => route,
      read: async () => structuredClone(db),
      atomic: async mutation => { const next = structuredClone(db); const result = mutation(next); db = next; return result; },
      verify: async () => ({ verified: true }), destination: () => { throw new Error("Legacy destination must not be used"); },
    });
    const before = structuredClone(db);
    expect(await workflow.state("seller")).toMatchObject({ status: "ready", pendingCount: 2,
      totalDueUsdt: amount + 0.005748, allowedNewNetworks: ["TRC20"] });
    expect(db).toEqual(before); // A GET projects the carry without persisting it.
    const checkout = await workflow.issue({ sellerId: "seller", network: "TRC20" });
    expect(checkout.checkoutPolicy).toEqual(ownerPolicy);
    expect(checkout.onchainRoute).toEqual(route);
    expect(checkout.dueMicros).toBe(amount * 1e6 + 5748);
    expect(checkout.commissions.map(row => row.dueMicros).sort((a, b) => a - b)).toEqual([5748, amount * 1e6]);
    expect(db.commissionRecords.every(row => row.paymentStatus === "pending")).toBe(true);
    const receipt = { signature: "a".repeat(64), network: "TRC20" as const, recipient: route.recipient,
      amountMicros: checkout.expectedMicros, timestamp };
    expect(await workflow.reconcile({ deposits: [receipt], deadline: timestamp + 60000 })).toMatchObject({ verified: 1, errors: 0 });
    expect(await workflow.state("seller")).toMatchObject({ status: "paid", pendingCount: 0, totalDueUsdt: 0 });
    expect(db.commissionRecords.every(row => row.paymentStatus === "paid")).toBe(true);
    expect((await workflow.reconcile({ deposits: [receipt], deadline: timestamp + 60000 })).verified).toBe(0);
  });
  it.each(["legacy", "mixed", "malformed", "pinned", "extra-fields"] as const)("does not invent owner-wallet routing for a %s cohort", variant => {
    const db = empty(); settle(db, "previous", 5748); ownerDue(db);
    const first = db.commissionRecords[0];
    if (variant === "legacy") delete first.checkoutPolicy;
    if (variant === "mixed") db.commissionRecords.push({ ...first, id: "legacy-peer", checkoutPolicy: undefined });
    if (variant === "malformed") first.checkoutPolicy = { version: 2, id: "other" } as unknown as typeof ownerPolicy;
    if (variant === "extra-fields") first.checkoutPolicy = { ...ownerPolicy, unexpected: true } as typeof ownerPolicy;
    if (variant === "pinned") first.onchainRoute = { version: 2, network: "TRC20", recipient: "TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z" };
    const original = structuredClone(db.commissionRecords);
    expect(materializeCommissionShortfalls(db, ownerNow)).toBe(true);
    expect(db.commissionRecords.at(-1)?.checkoutPolicy).toBeUndefined();
    expect(db.commissionRecords.slice(0, -1)).toEqual(original);
  });
  it("does not retrofit existing carried rows or previously issued payment evidence", () => {
    const db = empty(); settle(db, "old-receipt", 5748); due(db);
    materializeCommissionShortfalls(db, ownerNow);
    db.commissionRecords[0].checkoutPolicy = { ...ownerPolicy };
    db.commissionRecords[0].paymentSignature = "b".repeat(64);
    db.commissionRecords[0].paymentVerificationStatus = "pending_verification";
    db.commissionRecords[0].paymentReservedExpectedAmounts = [40.000001];
    const before = structuredClone(db);
    expect(materializeCommissionShortfalls(db, ownerNow)).toBe(false);
    expect(db).toEqual(before);
    expect(db.commissionRecords[1].checkoutPolicy).toBeUndefined();
  });
  it("never inherits another seller's payment policy", () => {
    const db = empty(); settle(db, "seller-receipt", 5748); due(db);
    db.commissionRecords.push({ ...db.commissionRecords[0], id: "other-fee", sellerId: "other", checkoutPolicy: ownerPolicy });
    materializeCommissionShortfalls(db, ownerNow, "seller");
    expect(db.commissionRecords.at(-1)?.sellerId).toBe("seller");
    expect(db.commissionRecords.at(-1)?.checkoutPolicy).toBeUndefined();
  });
  async function verifiedOwnerShortfall(tag: "a" | "b") {
    let db = empty(); ownerDue(db);
    db.commissionRecords[0].id = "paid-owner-fee-" + tag;
    db.users = [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" }] as AlphaExchangeDb["users"];
    db.notifications = [];
    const timestamp = Date.parse(ownerNow);
    const route = { version: 2, network: "TRC20", recipient: "TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z" } as const;
    const workflow = createCommissionCheckoutWorkflow({
      legacyRetiredAt: timestamp - 3600000, now: () => timestamp, random: () => 29,
      ownerNetworks: async () => ["TRC20"], prepareOwnerRoute: async () => route,
      read: async () => structuredClone(db),
      atomic: async mutation => { const next = structuredClone(db); const result = mutation(next); db = next; return result; },
      verify: async () => ({ verified: true }), destination: () => { throw new Error("Unexpected legacy destination"); },
    });
    const checkout = await workflow.issue({ sellerId: "seller", network: "TRC20" });
    expect(await workflow.reconcile({ deposits: [{
      signature: tag.repeat(64), network: "TRC20", recipient: route.recipient,
      amountMicros: checkout.dueMicros - 2000000, timestamp,
    }], deadline: timestamp + 60000 })).toMatchObject({ verified: 1, errors: 0 });
    expect(commissionShortfallBalances(db).get("seller")).toBe(2000000);
    expect(db.commissionRecords).toHaveLength(1);
    return db;
  }
  async function pooledOwnerShortfalls() {
    const first = await verifiedOwnerShortfall("a"), second = await verifiedOwnerShortfall("b");
    return { ...first, commissionRecords: [...first.commissionRecords, ...second.commissionRecords],
      auditLogs: [...first.auditLogs, ...second.auditLogs] };
  }
  it("keeps a standalone pooled owner-payment shortfall payable without guessing from an unrelated fee", async () => {
    const db = await pooledOwnerShortfalls();
    const historical = structuredClone(db.commissionRecords);
    expect(materializeCommissionShortfalls(db, new Date(Date.parse(ownerNow) + 3_600_000).toISOString(), "seller")).toBe(true);
    expect(db.commissionRecords.slice(0, -1)).toEqual(historical);
    expect(db.commissionRecords.at(-1)).toMatchObject({ commissionAmount: 4, source: "tolerance_carry_forward",
      checkoutPolicy: ownerPolicy, paymentStatus: "pending" });
    expect(commissionShortfallBalances(db).get("seller")).toBe(0);
  });
  it.each(["legacy-source", "missing-issuance", "different-seller", "changed-amount", "invalid-signature"] as const)(
    "keeps a standalone balance on review when owner-payment provenance has %s", async flaw => {
      const db = await pooledOwnerShortfalls();
      const paid = db.commissionRecords[0];
      if (flaw === "legacy-source") delete paid.checkoutPolicy;
      if (flaw === "missing-issuance") db.auditLogs = db.auditLogs.filter(row =>
        (row.newValue as { kind?: string })?.kind !== "commission_checkout_issued_v1");
      if (flaw === "different-seller") paid.sellerId = "other";
      if (flaw === "changed-amount") paid.commissionAmount += 1;
      if (flaw === "invalid-signature") paid.paymentSignature = "";
      const history = structuredClone(db.commissionRecords);
      expect(materializeCommissionShortfalls(db, ownerNow, "seller")).toBe(true);
      expect(db.commissionRecords.at(-1)?.checkoutPolicy).toBeUndefined();
      expect(db.commissionRecords.slice(0, -1)).toEqual(history);
    });

  function rawPooledCheckout(seed: AlphaExchangeDb) {
    let db = seed;
    let atomicCalls = 0;
    const timestamp = Date.parse(ownerNow) + 3_600_000;
    const route = { version: 2, network: "TRC20", recipient: "TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z" } as const;
    const prepareOwnerRoute = vi.fn(async () => route);
    const assertRouteStorageReady = vi.fn();
    const afterCommit = vi.fn();
    const verify = vi.fn(async () => ({ verified: true }));
    const workflow = createCommissionCheckoutWorkflow({
      legacyRetiredAt: timestamp - 3_600_000, now: () => timestamp, random: () => 31,
      ownerNetworks: async () => ["TRC20"], prepareOwnerRoute, assertRouteStorageReady, afterCommit, verify,
      // Return the cached object itself so a pre-read mutation cannot be hidden by the fixture.
      read: async () => db,
      atomic: async mutation => {
        atomicCalls++;
        const next = structuredClone(db);
        const result = mutation(next);
        db = next;
        return result;
      },
      destination: () => { throw new Error("Legacy destination must not be used"); },
    });
    return { workflow, prepareOwnerRoute, assertRouteStorageReady, afterCommit, verify, timestamp, route,
      get current() { return db; }, get atomicCalls() { return atomicCalls; } };
  }
  it("issues a raw pooled owner balance after a read-only state projection and preserves old paid evidence", async () => {
    const fixture = rawPooledCheckout(await pooledOwnerShortfalls());
    const original = structuredClone(fixture.current);
    expect(await fixture.workflow.state("seller")).toMatchObject({ status: "ready", pendingCount: 1,
      totalDueUsdt: 4, allowedNewNetworks: ["TRC20"] });
    expect(fixture.current).toEqual(original);
    expect(fixture.prepareOwnerRoute).not.toHaveBeenCalled();
    const checkout = await fixture.workflow.issue({ sellerId: "seller", network: "TRC20" });
    expect(checkout).toMatchObject({ dueMicros: 4_000_000, checkoutPolicy: ownerPolicy,
      onchainRoute: fixture.route, createdAt: new Date(fixture.timestamp).toISOString() });
    expect(checkout.commissions).toHaveLength(1);
    expect(fixture.current.commissionRecords.at(-1)).toMatchObject({
      id: checkout.commissions[0].id, source: "tolerance_carry_forward", commissionAmount: 4,
      checkoutPolicy: ownerPolicy, createdAt: new Date(fixture.timestamp).toISOString(),
    });
    expect(fixture.current.commissionRecords.slice(0, -1)).toEqual(original.commissionRecords);
    expect(fixture.current.auditLogs.filter(row => original.auditLogs.some(prior => prior.id === row.id))).toEqual(original.auditLogs);
    expect(fixture.prepareOwnerRoute).toHaveBeenCalledOnce();
    expect(fixture.assertRouteStorageReady).toHaveBeenCalled();
    expect(fixture.atomicCalls).toBe(1);
    expect(fixture.afterCommit).toHaveBeenCalledOnce();
    expect(fixture.verify).not.toHaveBeenCalled();
    const issued = structuredClone(fixture.current);
    expect(await fixture.workflow.issue({ sellerId: "seller", network: "TRC20" })).toEqual(checkout);
    expect(fixture.current).toEqual(issued);
    expect(fixture.prepareOwnerRoute).toHaveBeenCalledOnce();
    expect(await fixture.workflow.reconcile({ deposits: [{
      signature: "c".repeat(64), network: "TRC20", recipient: fixture.route.recipient,
      amountMicros: checkout.expectedMicros, timestamp: fixture.timestamp,
    }], deadline: fixture.timestamp + 60_000 })).toMatchObject({ verified: 1, errors: 0 });
    expect(await fixture.workflow.state("seller")).toMatchObject({ status: "paid", pendingCount: 0, totalDueUsdt: 0 });
    expect(fixture.current.commissionRecords.slice(0, -1)).toEqual(original.commissionRecords);
  });
  it.each(["missing", "disabled"] as const)("authorizes the seller before projecting a raw balance when the account is %s", async failure => {
    const fixture = rawPooledCheckout(await pooledOwnerShortfalls());
    if (failure === "missing") fixture.current.users = [];
    else fixture.current.users[0].disabled = true;
    const before = structuredClone(fixture.current);
    await expect(fixture.workflow.issue({ sellerId: "seller", network: "TRC20" })).rejects.toThrow("seller_required");
    expect(fixture.prepareOwnerRoute).not.toHaveBeenCalled();
    expect(fixture.atomicCalls).toBe(0);
    expect(fixture.current).toEqual(before);
  });
  it.each(["provider", "storage"] as const)("does not persist a projected carry when the %s gate rejects issuance", async gate => {
    const fixture = rawPooledCheckout(await pooledOwnerShortfalls());
    if (gate === "provider") fixture.prepareOwnerRoute.mockRejectedValueOnce(new Error("provider unavailable"));
    else fixture.assertRouteStorageReady.mockImplementationOnce(() => { throw new Error("storage unavailable"); });
    const before = structuredClone(fixture.current);
    await expect(fixture.workflow.issue({ sellerId: "seller", network: "TRC20" })).rejects.toThrow(gate + " unavailable");
    expect(fixture.current).toEqual(before);
    expect(fixture.atomicCalls).toBe(gate === "provider" ? 0 : 1);
    expect(fixture.afterCommit).not.toHaveBeenCalled();
    expect(fixture.verify).not.toHaveBeenCalled();
  });
  it.each(["pre-read", "canonical"] as const)("rejects an invalid %s shortfall ledger without saving projected records", async phase => {
    const fixture = rawPooledCheckout(await pooledOwnerShortfalls());
    const corrupt = () => {
      const event = fixture.current.auditLogs.find(row =>
        (row.newValue as { kind?: string })?.kind === "commission_shortfall_balance_v1")!;
      (event.newValue as { deltaMicros: number }).deltaMicros = 0.5;
    };
    if (phase === "pre-read") corrupt();
    let before = structuredClone(fixture.current);
    if (phase === "canonical") fixture.prepareOwnerRoute.mockImplementationOnce(async () => {
      corrupt(); before = structuredClone(fixture.current); return fixture.route;
    });
    await expect(fixture.workflow.issue({ sellerId: "seller", network: "TRC20" })).rejects.toThrow("Invalid commission shortfall ledger");
    expect(fixture.current).toEqual(before);
    expect(fixture.atomicCalls).toBe(phase === "pre-read" ? 0 : 1);
    expect(fixture.afterCommit).not.toHaveBeenCalled();
  });
  it("revalidates a changed canonical cohort instead of applying a prepared owner route to legacy debt", async () => {
    const fixture = rawPooledCheckout(await pooledOwnerShortfalls());
    let before = structuredClone(fixture.current);
    fixture.prepareOwnerRoute.mockImplementationOnce(async () => {
      fixture.current.commissionRecords.push({ id: "late-legacy", sellerId: "seller", rate: .01,
        grossAmount: 100, commissionAmount: 1, paymentStatus: "pending", createdAt: ownerNow, updatedAt: ownerNow });
      before = structuredClone(fixture.current);
      return fixture.route;
    });
    await expect(fixture.workflow.issue({ sellerId: "seller", network: "TRC20" })).rejects.toThrow("legacy_payment_instructions_retired");
    expect(fixture.current).toEqual(before);
    expect(fixture.atomicCalls).toBe(1);
    expect(fixture.prepareOwnerRoute).toHaveBeenCalledOnce();
    expect(fixture.afterCommit).not.toHaveBeenCalled();
  });

  it("uses the canonical corrected admin amount after a stale 84-USDT pre-read without changing the carry", async () => {
    const db = empty(); settle(db, "verified-previous-payment", 5748); ownerDue(db);
    db.users = [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" }] as AlphaExchangeDb["users"];
    db.notifications = [];
    Object.assign(db.commissionRecords[0], { paymentExpectedAmount: 84.000001, paymentExpectedAmountMode: "unique_v1" });
    const fixture = rawPooledCheckout(db);
    fixture.prepareOwnerRoute.mockImplementationOnce(async () => {
      const canonical = fixture.current.commissionRecords[0];
      expect(canonical.commissionAmount).toBe(84);
      Object.assign(canonical, { commissionAmount: 42, paymentExpectedAmount: 42.000001 });
      return fixture.route;
    });
    const checkout = await fixture.workflow.issue({ sellerId: "seller", network: "TRC20" });
    expect(checkout).toMatchObject({ dueMicros: 42_005_748, requestedMicros: 42_005_748, expectedMicros: 42_005_748,
      checkoutPolicy: ownerPolicy, onchainRoute: fixture.route });
    expect(checkout.commissions.map(row => row.dueMicros).sort((a, b) => a - b)).toEqual([5748, 42_000_000]);
    expect(fixture.current.commissionRecords[0]).toMatchObject({ commissionAmount: 42, paymentExpectedAmount: 42.000001 });
    expect(fixture.current.commissionRecords[1]).toMatchObject({ commissionAmount: 0.005748, source: "tolerance_carry_forward" });
    expect(await fixture.workflow.state("seller")).toMatchObject({ pendingCount: 2, totalDueUsdt: 42.005748 });
  });

});
