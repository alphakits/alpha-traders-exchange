// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";
import { EVM_USDT_CHECKOUT_NETWORKS } from "./commission-evm-route";
import { CHECKOUT_ATTEMPT, CHECKOUT_RECOVERY, CHECKOUT_SETTLED, createCommissionCheckoutWorkflow, getCommissionCheckouts, type CheckoutNetwork, type CheckoutRoute } from "./commission-checkout-workflow";

function harness(enabled = true) {
  const now = Date.parse("2026-11-28T00:00:00.000Z");
  const createdAt = new Date(now - 60_000).toISOString();
  let snapshot = { users: [{ id: "seller", role: "approved_seller", sellerStatus: "approved_seller" }],
    commissionRecords: [{ id: "fee", sellerId: "seller", source: "trade", commissionAmount: 40,
      paymentStatus: "pending", paymentVerificationStatus: "unverified", createdAt, updatedAt: createdAt,
      checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" } }],
    auditLogs: [], notifications: [] } as unknown as AlphaExchangeDb;
  const route = (network: CheckoutNetwork): CheckoutRoute => network === "TRC20"
    ? { version: 2, network, recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 }
    : { version: 3, network, ...EVM_USDT_CHECKOUT_NETWORKS[network], recipient: PLATFORM_RECEIVING_ADDRESSES[network],
      fromBlock: 100, fromBlockHash: "0x" + "a".repeat(64) };
  const prepareOwnerRoute = vi.fn(async (network: CheckoutNetwork) => route(network));
  const ownerNetworks = vi.fn(async (): Promise<CheckoutNetwork[]> => ["TRC20", "BEP20", "ERC20"]);
  const verify = vi.fn(async () => ({ verified: true }));
  const service = createCommissionCheckoutWorkflow({
    read: async () => snapshot,
    atomic: async operation => { const next = structuredClone(snapshot); const result = operation(next); snapshot = next; return result; },
    legacyRetiredAt: now - 120_000, ownerNetworkChangesEnabled: enabled, ownerNetworks, prepareOwnerRoute,
    now: () => now, random: () => 0, destination: network => PLATFORM_RECEIVING_ADDRESSES[network], verify,
  });
  return { service, get snapshot() { return snapshot; }, prepareOwnerRoute, ownerNetworks, verify, now };
}

describe("owner commission network selection", () => {
  it("offers operational choices and preserves/reuses immutable instructions when switching", async () => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.service.state("seller")).toMatchObject({ canChangeNetwork: true,
      allowedNewNetworks: ["TRC20", "BEP20", "ERC20"] });
    const alternative = await h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id });
    expect(alternative.onchainRoute).toMatchObject({ version: 3, network: "BEP20" });
    expect(alternative.commissions).toEqual(original.commissions);
    expect(alternative.expectedMicros).not.toBe(original.expectedMicros);
    expect(await h.service.state("seller")).toMatchObject({ checkout: { id: alternative.id, network: "BEP20" } });
    expect((await h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id })).id).toBe(alternative.id);
    expect((await h.service.issue({ sellerId: "seller", network: "TRC20", currentCheckoutId: alternative.id })).id).toBe(original.id);
    expect(await h.service.state("seller")).toMatchObject({ checkout: { id: original.id, network: "TRC20" } });
    expect(getCommissionCheckouts(h.snapshot)).toHaveLength(2);
    expect(getCommissionCheckouts(h.snapshot).find(row => row.id === original.id)).toEqual(original);
  });

  it("fails closed before the durable switch migration is installed", async () => {
    const h = harness(false);
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.service.state("seller")).toMatchObject({ canChangeNetwork: false, allowedNewNetworks: ["TRC20"] });
    await expect(h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id }))
      .rejects.toMatchObject({ code: "payment_in_progress" });
    expect(getCommissionCheckouts(h.snapshot)).toEqual([original]);
  });

  it("requires the current checkout ID and refuses a stale cross-network change", async () => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    await expect(h.service.issue({ sellerId: "seller", network: "BEP20" })).rejects.toMatchObject({ code: "checkout_already_issued" });
    await expect(h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: "wrong" })).rejects.toMatchObject({ code: "checkout_changed" });
    await h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id });
    await expect(h.service.issue({ sellerId: "seller", network: "ERC20", currentCheckoutId: original.id })).rejects.toMatchObject({ code: "checkout_changed" });
  });

  it.each([CHECKOUT_ATTEMPT, CHECKOUT_RECOVERY, CHECKOUT_SETTLED])("keeps instructions locked after %s on any group member", async kind => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const alternative = await h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id });
    h.snapshot.auditLogs.unshift({ id: original.id + ":diagnostic", action: "commission_recorded",
      actorUserId: "seller", targetUserId: "seller", createdAt: new Date(h.now).toISOString(), details: "Synthetic discovery",
      newValue: { kind, checkoutId: original.id, code: "receipt_pending" } });
    expect((await h.service.state("seller")).canChangeNetwork).toBe(false);
    await expect(h.service.issue({ sellerId: "seller", network: "ERC20", currentCheckoutId: alternative.id }))
      .rejects.toMatchObject({ code: "payment_in_progress" });
  });

  it.each([["TRC20", "ERC20"], ["BEP20", "TRC20"]] as const)("keeps %s instructions usable and permits its sole ready alternative %s", async (current, alternative) => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: current });
    h.ownerNetworks.mockResolvedValue([]);
    expect(await h.service.state("seller")).toMatchObject({ checkout: { id: original.id }, allowedNewNetworks: [current] });
    h.ownerNetworks.mockResolvedValue([alternative]);
    expect(await h.service.state("seller")).toMatchObject({ canChangeNetwork: true, allowedNewNetworks: [current, alternative] });
    const selected = await h.service.issue({ sellerId: "seller", network: alternative, currentCheckoutId: original.id });
    expect(selected.network).toBe(alternative);
    expect(getCommissionCheckouts(h.snapshot).find(row => row.id === original.id)).toEqual(original);
  });

  it("does not offer unavailable alternatives or change instructions after a provider failure", async () => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    h.ownerNetworks.mockResolvedValue(["TRC20", "ERC20"]);
    expect((await h.service.state("seller")).allowedNewNetworks).toEqual(["TRC20", "ERC20"]);
    h.prepareOwnerRoute.mockRejectedValueOnce(new Error("Provider unavailable"));
    await expect(h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id })).rejects.toThrow("Provider unavailable");
    expect((await h.service.state("seller")).checkout?.id).toBe(original.id);
  });

  it("accepts the original TRC20 amount on the newly selected EVM network and settles the group once", async () => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const selected = await h.service.issue({ sellerId: "seller", network: "ERC20", currentCheckoutId: original.id });
    expect(original.expectedMicros).toBe(40_000_000);
    expect(selected.expectedMicros).not.toBe(original.expectedMicros);
    const signature = "0x" + "d".repeat(64);
    const route = selected.onchainRoute!;
    if (route.version !== 3) throw Error("Expected an EVM route");
    const receipt = { ...route, receiptKey: "evm:1:" + signature.slice(2),
      signature, amountMicros: original.expectedMicros, timestamp: h.now,
      coverage: { scope: [3, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":"),
        throughBlock: route.fromBlock, throughHash: route.fromBlockHash } };
    expect(await h.service.reconcile({ deposits: [receipt], deadline: h.now + 60_000 })).toMatchObject({ verified: 1 });
    expect(h.verify).toHaveBeenCalledWith(expect.objectContaining(receipt), expect.any(Number), selected.onchainRoute);
    expect(await h.service.state("seller")).toMatchObject({ status: "paid", pendingCount: 0, totalDueUsdt: 0 });
    expect(await h.service.reconcile({ deposits: [{ network: "TRC20", signature: "e".repeat(64),
      recipient: original.onchainRoute!.recipient, amountMicros: selected.expectedMicros, timestamp: h.now }],
      deadline: h.now + 60_000 })).toMatchObject({ verified: 0 });
    expect(h.snapshot.notifications).toHaveLength(1);
  });

  it("accepts a late original-chain payment equal to its sibling network reference", async () => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const selected = await h.service.issue({ sellerId: "seller", network: "ERC20", currentCheckoutId: original.id });
    const receipt = { network: "TRC20" as const, signature: "f".repeat(64), recipient: original.onchainRoute!.recipient,
      amountMicros: selected.expectedMicros, timestamp: h.now };
    expect(await h.service.reconcile({ deposits: [receipt], deadline: h.now + 60_000 })).toMatchObject({ verified: 1 });
    expect(h.verify).toHaveBeenCalledWith(expect.objectContaining(receipt), expect.any(Number), original.onchainRoute);
    expect(await h.service.state("seller")).toMatchObject({ status: "paid", pendingCount: 0 });
    expect(h.snapshot.notifications).toHaveLength(1);
  });

  it("accepts a verified payment when another seller reference belongs to a different receiving network", async () => {
    const h = harness();
    h.snapshot.users.push({ ...h.snapshot.users[0], id: "other" });
    h.snapshot.commissionRecords.push({ ...h.snapshot.commissionRecords[0], id: "other-fee", sellerId: "other" });
    const other = await h.service.issue({ sellerId: "other", network: "TRC20" });
    const current = await h.service.issue({ sellerId: "seller", network: "ERC20" });
    expect(current.expectedMicros).not.toBe(other.expectedMicros);
    const route = current.onchainRoute!;
    if (route.version !== 3) throw Error("Expected an EVM route");
    const receipt = { ...route, receiptKey: "evm:1:" + "9".repeat(64),
      signature: "0x" + "9".repeat(64), amountMicros: other.expectedMicros, timestamp: h.now,
      coverage: { scope: [3, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":"),
        throughBlock: route.fromBlock, throughHash: route.fromBlockHash } };
    expect(await h.service.reconcile({ deposits: [receipt], deadline: h.now + 60_000 })).toMatchObject({ verified: 1, review: 0, errors: 0 });
    expect(h.verify).toHaveBeenCalledWith(expect.objectContaining(receipt), Date.parse(current.createdAt), current.onchainRoute);
    expect(h.snapshot.commissionRecords.find(record => record.id === "fee")?.paymentStatus).toBe("paid");
    expect(h.snapshot.commissionRecords.find(record => record.id === "other-fee")?.paymentStatus).toBe("pending");
    expect(h.snapshot.notifications).toHaveLength(1);
    expect(await h.service.reconcile({ deposits: [receipt], deadline: h.now + 60_000 })).toMatchObject({ verified: 0 });
    expect(h.verify).toHaveBeenCalledTimes(1);
  });

  it("still refuses another seller reference on the same receiving network and recipient", async () => {
    const h = harness();
    h.snapshot.users.push({ ...h.snapshot.users[0], id: "other" });
    h.snapshot.commissionRecords.push({ ...h.snapshot.commissionRecords[0], id: "other-fee", sellerId: "other" });
    const other = await h.service.issue({ sellerId: "other", network: "ERC20" });
    const current = await h.service.issue({ sellerId: "seller", network: "ERC20" });
    expect(current.expectedMicros).not.toBe(other.expectedMicros);
    // Prioritize the currently unattempted checkout in this one-checkout pass.
    // The other seller's issued amount must remain protected during that pass.
    h.snapshot.auditLogs.unshift({ id: other.id + ":attempt", action: "commission_recorded",
      actorUserId: "other", targetUserId: "other", createdAt: new Date(h.now).toISOString(), details: "Synthetic prior check",
      newValue: { kind: CHECKOUT_ATTEMPT, checkoutId: other.id, code: "receipt_pending" } });
    const route = current.onchainRoute!;
    if (route.version !== 3) throw Error("Expected an EVM route");
    const receipt = { ...route, receiptKey: "evm:1:" + "8".repeat(64),
      signature: "0x" + "8".repeat(64), amountMicros: other.expectedMicros, timestamp: h.now,
      coverage: { scope: [3, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":"),
        throughBlock: route.fromBlock, throughHash: route.fromBlockHash } };
    expect(await h.service.reconcile({ deposits: [receipt], deadline: h.now + 60_000, limit: 1 }))
      .toMatchObject({ verified: 0, review: 1, reviewReasons: { payment_reference_conflict: 1 } });
    expect(h.verify).not.toHaveBeenCalled();
    expect(h.snapshot.commissionRecords.every(record => record.paymentStatus === "pending")).toBe(true);
    expect(h.snapshot.notifications).toHaveLength(0);
  });

  it.each(["recipient", "network"] as const)("does not accept an EVM observation with the wrong %s", async mismatch => {
    const h = harness();
    const current = await h.service.issue({ sellerId: "seller", network: "ERC20" });
    const route = current.onchainRoute!;
    if (route.version !== 3) throw Error("Expected an EVM route");
    const receipt = { ...route, receiptKey: "evm:1:" + "7".repeat(64),
      signature: "0x" + "7".repeat(64), amountMicros: current.expectedMicros, timestamp: h.now,
      coverage: { scope: [3, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":"),
        throughBlock: route.fromBlock, throughHash: route.fromBlockHash },
      ...(mismatch === "recipient" ? { recipient: "0x" + "1".repeat(40) } : { network: "BEP20" as const }) };
    expect(await h.service.reconcile({ deposits: [receipt], deadline: h.now + 60_000 })).toMatchObject({ checked: 0, verified: 0 });
    expect(h.verify).not.toHaveBeenCalled();
    expect(h.snapshot.commissionRecords[0].paymentStatus).toBe("pending");
    expect(h.snapshot.notifications).toHaveLength(0);
  });

  it.each([-2, 0, 2])("still credits original-chain payment once with %+d USDT tolerance after switching", async delta => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    await h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id });
    const payment = { network: "TRC20" as const, signature: "b".repeat(64), recipient: original.onchainRoute!.recipient,
      amountMicros: original.dueMicros + delta * 1e6, timestamp: h.now };
    expect(await h.service.reconcile({ deposits: [payment], deadline: h.now + 60_000 })).toMatchObject({ verified: 1 });
    expect(await h.service.state("seller")).toMatchObject({ status: "paid", pendingCount: 0, totalDueUsdt: 0,
      carriedShortfallUsdt: Math.max(0, -delta) });
    expect(await h.service.reconcile({ deposits: [payment], deadline: h.now + 60_000 })).toMatchObject({ verified: 0 });
    expect(h.snapshot.notifications).toHaveLength(1);
    const verificationCount = h.verify.mock.calls.length;
    expect(await h.service.reconcile({ deposits: [{ ...payment, network: "BEP20", signature: "0x" + "c".repeat(64),
      recipient: PLATFORM_RECEIVING_ADDRESSES.BEP20 }], deadline: h.now + 60_000 })).toMatchObject({ verified: 0 });
    expect(h.verify).toHaveBeenCalledTimes(verificationCount);
    expect(h.snapshot.notifications).toHaveLength(1);
  });

  it("only one simultaneous cross-network change can consume the current checkout selection", async () => {
    const h = harness();
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    const results = await Promise.allSettled([
      h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id }),
      h.service.issue({ sellerId: "seller", network: "ERC20", currentCheckoutId: original.id }),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ code: "checkout_changed" }) }),
    ]);
    expect(getCommissionCheckouts(h.snapshot)).toHaveLength(2);
  });

  it("never converts earlier fixed-recipient fees to a different policy", async () => {
    const h = harness();
    const row = h.snapshot.commissionRecords[0];
    row.checkoutPolicy = undefined;
    row.onchainRoute = { version: 2, network: "TRC20", recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 };
    const original = await h.service.issue({ sellerId: "seller", network: "TRC20" });
    expect(await h.service.state("seller")).toMatchObject({ canChangeNetwork: false, allowedNewNetworks: ["TRC20"] });
    await expect(h.service.issue({ sellerId: "seller", network: "BEP20", currentCheckoutId: original.id }))
      .rejects.toMatchObject({ code: "payment_in_progress" });
  });
});
