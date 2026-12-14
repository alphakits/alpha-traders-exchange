// @vitest-environment node
import { expect, it } from "vitest";
import type { AlphaExchangeDb, CommissionRecord } from "@/types/alpha-exchange";
import { createCommissionCheckoutWorkflow, type CheckoutDeposit, type CheckoutNetwork, type CheckoutRoute } from "./commission-checkout-workflow";
import { EVM_USDT_CHECKOUT_NETWORKS } from "./commission-evm-route";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";

const day = 86_400_000;
const sellerId = "synthetic-seller";
const iso = (ms: number) => new Date(ms).toISOString();
function receivingRoute(network: CheckoutNetwork): CheckoutRoute {
  const recipient = PLATFORM_RECEIVING_ADDRESSES[network];
  if (network === "TRC20") return { version: 2, network, recipient };
  return { version: 3, network, recipient, ...EVM_USDT_CHECKOUT_NETWORKS[network],
    fromBlock: 100, fromBlockHash: "0x" + "1".repeat(64) };
}
function transfer(route: CheckoutRoute, amountMicros: number, timestamp: number): CheckoutDeposit {
  const hash = "a".repeat(64);
  const common = { network: route.network, recipient: route.recipient, amountMicros, timestamp };
  if (route.version === 2) return { ...common, signature: hash };
  const scope = [3, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":");
  return { ...common, signature: "0x" + hash, receiptKey: `evm:${route.chainId}:${hash}`, chainId: route.chainId,
    tokenContract: route.tokenContract, coverage: { scope, throughBlock: 110, throughHash: "0x" + "2".repeat(64) } };
}

for (const network of ["TRC20", "BEP20", "ERC20"] as const) {
  for (const days of [1, 2, 30, 60, 365, 3650]) {
    it(`accepts ${network} after ${days}-day delays before and after checkout issuance`, async () => {
      const due = Date.parse("2025-03-15T10:00:00Z");
      const createdAt = iso(due - 3 * day);
      let now = due + days * day;
      const route = receivingRoute(network);
      // The old fee has been assigned to the current wallet. Its original
      // accounting dates and previous exact payment reference are retained.
      const fee: CommissionRecord = {
        id: "original", sellerId, source: "trade", rate: 0.01, grossAmount: 1250, commissionAmount: 17.90236,
        createdAt, updatedAt: createdAt, dueAt: iso(due), paymentStatus: "overdue",
        paymentExpectedAmount: 17.902361, paymentExpectedAmountAssignedAt: createdAt, paymentExpectedAmountMode: "unique_v1",
        checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" },
      };
      let db = { users: [{ id: sellerId, sellerStatus: "approved_seller" }],
        commissionRecords: [fee], auditLogs: [], notifications: [] } as unknown as AlphaExchangeDb;
      const verifiedFrom: number[] = [];
      const restart = () => createCommissionCheckoutWorkflow({
        now: () => now, legacyRetiredAt: due + 1, ownerNetworks: async () => [network],
        prepareOwnerRoute: async () => route,
        destination: () => { throw new Error("Retired receiving address requested"); },
        read: async () => structuredClone(db),
        atomic: async mutation => {
          const next = structuredClone(db);
          const result = mutation(next);
          db = next;
          return result;
        },
        verify: async (_receipt, earliest, selectedRoute) => {
          expect(selectedRoute).toEqual(route);
          verifiedFrom.push(earliest);
          return { verified: true };
        },
      });
      const first = restart();
      expect((await first.state(sellerId)).allowedNewNetworks).toEqual([network]);
      const checkout = await first.issue({ sellerId, network });
      expect(checkout.dueMicros).toBe(17_902_360);
      expect(checkout.onchainRoute).toEqual(route);
      const issuedAt = Date.parse(checkout.createdAt);
      expect(issuedAt).toBe(now);
      now += days * day;
      const resumed = restart();
      expect((await resumed.state(sellerId)).checkout).toEqual(checkout);
      expect(await resumed.issue({ sellerId, network })).toEqual(checkout);
      const payment = transfer(route, checkout.expectedMicros, now);
      const scan = (deposit: CheckoutDeposit) => resumed.reconcile({ deposits: [deposit], deadline: now + 60_000 });
      expect((await scan({ ...payment, timestamp: issuedAt - 1 })).checked).toBe(0);
      expect((await scan({ ...payment, recipient: undefined })).checked).toBe(0);
      expect(db.commissionRecords[0].paymentStatus).toBe("overdue");
      expect((await scan(payment)).verified).toBe(1);
      expect((await scan(payment)).verified).toBe(0);
      expect(verifiedFrom).toEqual([issuedAt]);
      const paid = db.commissionRecords[0];
      expect(paid.paymentStatus).toBe("paid");
      expect(paid.paymentSignature).toBe(payment.signature);
      expect(paid.createdAt).toBe(createdAt);
      expect(paid.dueAt).toBe(iso(due));
      expect(paid.paymentExpectedAmount).toBe(fee.paymentExpectedAmount);
      expect((await restart().state(sellerId)).pendingCount).toBe(0);
      // Reusing the same transaction against a later invoice must fail even
      // if an indexer reports the new invoice's exact amount and timestamp.
      now += day;
      db.commissionRecords.push({ ...fee, id: "another", createdAt: iso(now), updatedAt: iso(now), paymentStatus: "pending",
        dueAt: iso(now + 3 * day), paymentExpectedAmount: 17.902362, paymentExpectedAmountAssignedAt: iso(now) });
      const another = await resumed.issue({ sellerId, network });
      expect((await scan({ ...payment, amountMicros: another.expectedMicros, timestamp: now })).checked).toBe(0);
      expect(db.commissionRecords[1].paymentStatus).toBe("pending");
      expect(verifiedFrom).toEqual([issuedAt]);
      expect(db.auditLogs.filter(entry => entry.id === checkout.id + ":settled")).toHaveLength(1);
      expect(db.notifications).toHaveLength(1);
    });
  }
}
