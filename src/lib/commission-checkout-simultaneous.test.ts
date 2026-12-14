// @vitest-environment node
import { expect, it } from "vitest";
import type { AlphaExchangeDb, CommissionRecord } from "@/types/alpha-exchange";
import {
  CHECKOUT_TOLERANCE, createCommissionCheckoutWorkflow,
  type CheckoutDeposit, type CheckoutNetwork, type CheckoutRoute,
} from "./commission-checkout-workflow";
import { EVM_USDT_CHECKOUT_NETWORKS } from "./commission-evm-route";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";

const day = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

function fixture(network: CheckoutNetwork, amounts: number[]) {
  const recipient = PLATFORM_RECEIVING_ADDRESSES[network];
  const route: CheckoutRoute = network === "TRC20"
    ? { version: 2, network, recipient }
    : { version: 3, network, recipient, ...EVM_USDT_CHECKOUT_NETWORKS[network],
      fromBlock: 100, fromBlockHash: "0x" + "1".repeat(64) };
  const due = Date.parse("2025-03-15T10:00:00Z");
  const createdAt = iso(due - 3 * day);
  let now = due + 60 * day;
  const commissionRecords = amounts.map((amount, index): CommissionRecord => ({
    id: `fee-${index}`, sellerId: `seller-${index}`, source: "trade", rate: 0.01,
    grossAmount: amount * 100, commissionAmount: amount, createdAt, updatedAt: createdAt,
    dueAt: iso(due), paymentStatus: "overdue", paymentExpectedAmount: (amount * 1e6 + 1) / 1e6,
    paymentExpectedAmountAssignedAt: createdAt, paymentExpectedAmountMode: "unique_v1",
    checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" },
  }));
  const users = commissionRecords.map(({ sellerId }) => ({ id: sellerId, sellerStatus: "approved_seller" }));
  let db = { users, commissionRecords, auditLogs: [], notifications: [] } as unknown as AlphaExchangeDb;
  const proofs: string[] = [];
  const workflow = createCommissionCheckoutWorkflow({
    now: () => now, legacyRetiredAt: due + 1, random: () => 11,
    ownerNetworks: async () => [network], prepareOwnerRoute: async () => route,
    destination: () => { throw new Error("Unexpected legacy destination"); },
    read: async () => structuredClone(db),
    atomic: async mutate => {
      const next = structuredClone(db);
      const result = mutate(next);
      db = next;
      return result;
    },
    verify: async (deposit, earliest, selectedRoute) => {
      expect(selectedRoute).toEqual(route);
      expect(deposit.timestamp >= earliest).toBe(true);
      proofs.push(deposit.signature);
      return { verified: true };
    },
  });
  function transfer(amountMicros: number, tag: string, offset: number): CheckoutDeposit {
    const hash = tag.repeat(64);
    const common = { network, recipient, amountMicros, timestamp: now + offset };
    if (route.version === 2) return { ...common, signature: hash };
    const scope = [3, route.chainId, recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":");
    return { ...common, signature: "0x" + hash, receiptKey: `evm:${route.chainId}:${hash}`,
      chainId: route.chainId, tokenContract: route.tokenContract,
      coverage: { scope, throughBlock: 110, throughHash: "0x" + "2".repeat(64) } };
  }
  return {
    db: () => db, proofs, transfer,
    issue: async (sellerId: string) => {
      const checkout = await workflow.issue({ sellerId, network });
      now += day;
      return checkout;
    },
    scan: (deposits: CheckoutDeposit[], limit = 2) => workflow.reconcile({ deposits, deadline: now + 60_000, limit }),
  };
}

for (const network of ["TRC20", "BEP20", "ERC20"] as const) {
  it(`matches overlapping ${network} checkouts to each seller's exact transfer in one scan`, async () => {
    const test = fixture(network, [12.5, 12.6]);
    const first = await test.issue("seller-0");
    const second = await test.issue("seller-1");
    expect([first.expectedMicros, second.expectedMicros]).toEqual([12_500_000, 12_600_000]);
    expect(second.expectedMicros - first.expectedMicros <= CHECKOUT_TOLERANCE).toBe(true);
    // The second seller paid first. Neither input order nor receipt time identifies the seller.
    const a = test.transfer(first.expectedMicros, "a", -1_000);
    const b = test.transfer(second.expectedMicros, "b", -2_000);
    const result = await test.scan([b, a]);
    expect(result.verified).toBe(2);
    expect(result.review).toBe(0);
    expect(result.errors).toBe(0);
    for (const [checkout, payment] of [[first, a], [second, b]] as const) {
      const fee = test.db().commissionRecords.find(row => row.sellerId === checkout.sellerId)!;
      expect(fee.paymentStatus).toBe("paid");
      expect(fee.paymentVerificationStatus).toBe("verified");
      expect(fee.paymentSignature).toBe(payment.signature);
      expect(test.db().auditLogs.filter(entry => entry.id === checkout.id + ":settled")).toHaveLength(1);
    }
    const settled = structuredClone(test.db());
    expect((await test.scan([a, b])).verified).toBe(0);
    expect(test.db()).toEqual(settled);
    expect(test.proofs.sort()).toEqual([a.signature, b.signature]);
    expect(test.db().notifications).toHaveLength(2);
  });

  it(`resumes a limited ${network} scan without reusing the first receipt`, async () => {
    const test = fixture(network, [12.5, 12.6]);
    const first = await test.issue("seller-0");
    const second = await test.issue("seller-1");
    const a = test.transfer(first.expectedMicros, "a", -2_000);
    const b = test.transfer(second.expectedMicros, "b", -1_000);
    expect((await test.scan([a, b], 1)).verified).toBe(1);
    expect((await test.scan([b, a], 1)).verified).toBe(1);
    expect((await test.scan([a, b], 1)).verified).toBe(0);
    expect(test.db().commissionRecords.map(row => row.paymentSignature)).toEqual([a.signature, b.signature]);
  });

  for (const conflict of ["same hash", "third deposit", "own rounded option", "before issuance"] as const) {
    it(`keeps overlapping ${network} payments under review for ${conflict}`, async () => {
      const test = fixture(network, [12.5, 12.6]);
      const first = await test.issue("seller-0");
      const second = await test.issue("seller-1");
      const a = test.transfer(first.expectedMicros, "a", -2_000);
      const b = test.transfer(second.expectedMicros, conflict === "same hash" ? "a" : "b",
        conflict === "before issuance" ? -day - 1 : -1_000);
      const receipts = [a, b];
      if (conflict === "third deposit") receipts.push(test.transfer(12_550_000, "c", -500));
      if (conflict === "own rounded option") {
        expect(first.roundedMicros).toBe(13_000_000);
        receipts.push(test.transfer(first.roundedMicros!, "c", -500));
      }
      const result = await test.scan(receipts);
      expect(result.verified).toBe(0);
      expect(test.proofs).toHaveLength(0);
      expect(test.db().commissionRecords.map(row => row.paymentStatus)).toEqual(["overdue", "overdue"]);
    });
  }

  it(`keeps an exact ${network} transfer and an unassigned competing deposit under review`, async () => {
    const test = fixture(network, [12.5]);
    const checkout = await test.issue("seller-0");
    const exact = test.transfer(checkout.expectedMicros, "a", -2_000);
    const unassigned = test.transfer(12_550_000, "b", -1_000);
    const result = await test.scan([exact, unassigned]);
    expect(result.verified).toBe(0);
    expect(result.review).toBe(1);
    expect(result.errors).toBe(0);
    expect(test.proofs).toHaveLength(0);
    expect(test.db().commissionRecords[0].paymentStatus).toBe("overdue");
    expect(test.db().commissionRecords[0].paymentSignature).toBe(undefined);
    expect(test.db().auditLogs.filter(entry => entry.id === checkout.id + ":settled")).toHaveLength(0);
    expect(test.db().notifications).toHaveLength(0);
  });
}
