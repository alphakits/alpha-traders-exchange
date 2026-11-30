// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";
import { applyOwnerCommissionResolution } from "./commission-owner-resolution";
import { CHECKOUT_TOLERANCE, CHECKOUT_SETTLED, CommissionCheckoutError, createCommissionCheckoutWorkflow, getCommissionCheckouts, type CheckoutNetwork, type CheckoutRoute } from "./commission-checkout-workflow";
import { EVM_USDT_CHECKOUT_NETWORKS } from "./commission-evm-route";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";

function harness(removedAmount: number, remainingAmount: number) {
  let now = Date.parse("2026-11-28T02:00:00.000Z");
  const createdAt = new Date(now - 60_000).toISOString();
  let snapshot = { users: [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" },
    { id: "owner", role: "owner", roles: ["owner"] }],
    commissionRecords: [removedAmount, remainingAmount].map((commissionAmount, i) => ({
      id: "fee-" + (i + 1), sellerId: "seller", source: "trade", commissionAmount, paymentStatus: "pending",
      paymentVerificationStatus: "unverified", createdAt, updatedAt: createdAt, checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" },
    })), auditLogs: [], notifications: [] } as unknown as AlphaExchangeDb;
  const route = (network: CheckoutNetwork): CheckoutRoute => network === "TRC20"
    ? { version: 2, network, recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 }
    : { version: 3, network, ...EVM_USDT_CHECKOUT_NETWORKS[network], recipient: PLATFORM_RECEIVING_ADDRESSES[network],
      fromBlock: 100, fromBlockHash: "0x" + "a".repeat(64) };
  const verify = vi.fn(async () => ({ verified: true }));
  const service = createCommissionCheckoutWorkflow({
    read: async () => snapshot,
    atomic: async operation => { const next = structuredClone(snapshot); const result = operation(next); snapshot = next; return result; },
    now: () => now, random: () => 0, destination: network => PLATFORM_RECEIVING_ADDRESSES[network],
    legacyRetiredAt: now - 120_000, ownerNetworkChangesEnabled: true,
    ownerNetworks: async () => ["TRC20", "BEP20", "ERC20"],
    prepareOwnerRoute: async network => route(network), verify,
  });
  return { service, verify, get snapshot() { return snapshot; }, get now() { return now; },
    waive() {
      now += 1000;
      const result = applyOwnerCommissionResolution(snapshot, { commissionId: "fee-1", actorUserId: "owner",
        operationId: "132c82f1-4992-486c-b4b8-836c1fb5f4db", outcome: "waived", reason: "Synthetic owner waiver" },
        new Date(now).toISOString());
      now += 1000;
      return result;
    },
  };
}

describe("independent owner partial-group successor safeguards", () => {
  it.each([0.5, 0.000001])("issues and settles a safe remaining balance after a %s USDT waiver without accepting the old receipt", async removed => {
    const h = harness(removed, 40 - removed);
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const manual = h.waive();
    const remaining = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(remaining.commissions.map(member => member.id)).toEqual(["fee-2"]);
    expect(remaining.expectedMicros).toBeGreaterThan(0);
    expect(Math.abs(remaining.expectedMicros - remaining.dueMicros)).toBeLessThanOrEqual(CHECKOUT_TOLERANCE);
    expect(Math.abs(remaining.expectedMicros - original.dueMicros)).toBeGreaterThan(CHECKOUT_TOLERANCE);
    expect(Date.parse(remaining.createdAt)).toBeGreaterThanOrEqual(Date.parse(manual.resolution.recordedAt));
    if (remaining.roundedMicros !== undefined) {
      expect(Math.abs(remaining.roundedMicros - original.dueMicros)).toBeGreaterThan(CHECKOUT_TOLERANCE);
    }
    expect(getCommissionCheckouts(h.snapshot).find(checkout => checkout.id === original.id)).toEqual(original);
    const late = { network: "TRC20" as const, recipient: original.onchainRoute!.recipient,
      signature: "b".repeat(64), amountMicros: original.expectedMicros, timestamp: h.now };
    expect(await h.service.reconcile({ deposits: [late], deadline: h.now + 60_000 })).toMatchObject({ verified: 0 });
    expect(h.snapshot.commissionRecords.find(row => row.id === "fee-2")?.paymentStatus).toBe("pending");
    const payment = { ...late, signature: "c".repeat(64), amountMicros: remaining.expectedMicros };
    expect(await h.service.reconcile({ deposits: [late, payment], deadline: h.now + 60_000 })).toMatchObject({ verified: 1 });
    expect(h.snapshot.commissionRecords.find(row => row.id === "fee-1")?.ownerResolution).toEqual(manual.resolution);
    expect(h.snapshot.commissionRecords.find(row => row.id === "fee-1")?.paymentStatus).toBe("waived");
    expect(h.snapshot.commissionRecords.find(row => row.id === "fee-2")?.paymentStatus).toBe("paid");
    const state = await h.service.state("seller");
    expect(state.lastPayment).toMatchObject({ dueUsdt: remaining.dueMicros / 1e6, receivedUsdt: remaining.expectedMicros / 1e6,
      carriedUsdt: Math.max(0, remaining.dueMicros - remaining.expectedMicros) / 1e6 });
    const events = h.snapshot.auditLogs.filter(row => (row.newValue as { kind?: string })?.kind === CHECKOUT_SETTLED);
    expect(events).toHaveLength(1);
    expect(await h.service.reconcile({ deposits: [late, payment], deadline: h.now + 60_000 })).toMatchObject({ verified: 0 });
  });

  it("fails closed when no positive same-network reference exists and permits an untouched network", async () => {
    const h = harness(0.5, 1);
    await h.service.issue({ sellerId: "seller", network: "TRC20" });
    h.waive();
    const before = structuredClone(h.snapshot);
    await expect(h.service.issue({ sellerId: "seller", network: "TRC20" })).rejects.toBeInstanceOf(CommissionCheckoutError);
    expect(h.snapshot).toEqual(before);
    const remaining = await h.service.issue({ sellerId: "seller", network: "ERC20" });
    expect(remaining.network).toBe("ERC20");
    expect(remaining.commissions.map(member => member.id)).toEqual(["fee-2"]);
    expect(remaining.dueMicros).toBe(1_000_000);
  });
});
