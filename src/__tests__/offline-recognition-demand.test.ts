// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";
const mocks = vi.hoisted(() => ({ read: vi.fn(), publish: vi.fn() }));
vi.mock("@/lib/alpha-exchange-repository", () => ({ getAlphaExchangeRepository: async () => ({ loadSelectedSnapshot: mocks.read }) }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  invalidateAlphaExchangeStoreCache: vi.fn(), assertBuyerEligibleForDemand: vi.fn(), publishCommittedNotifications: mocks.publish,
}));
vi.mock("@/lib/market-service", async () => {
  const fixtures = await import("@/test-utils/usdt-demand-fixtures");
  return { DEFAULT_USD_ILS_RATE: 3.05, getMarketSnapshot: async () => fixtures.demandTestMarket(), getUsdtIlsReferenceRate: async () => 3.2 };
});
import { readDemands } from "@/lib/usdt-demand-store";
import { createDemand } from "@/lib/usdt-demand-engine";
import { prepareOwnerOfflineTradeRecognition } from "@/lib/offline-trade-recognition";
import { getBuyerPrestigeProgress } from "@/lib/buyer-rank";
import { demandTestDb, demandTestMarket, demandTestTerms, demandTestUser } from "@/test-utils/usdt-demand-fixtures";

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("loads owner-recognized buyer progress on a cold demand read without publishing private proof or new notices", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-27T17:00:00.000Z"));
  vi.stubEnv("ALPHA_USDT_REQUESTS_ENABLED", "1");
  const db = demandTestDb();
  db.users.push({ ...demandTestUser("owner"), role: "owner", roles: ["owner"] });
  db.purchaseRequests.push({ id: "old-purchase", sellerId: "seller", buyerId: "buyer", listingId: "listing-seller",
    status: "completed", usdtAmount: "15000", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    completedAt: new Date().toISOString() } as AlphaExchangeDb["purchaseRequests"][number]);
  createDemand(db, "buyer", { terms: demandTestTerms(), operationId: "d8e807b0-1bad-45d3-8f65-0f6c8d0a1d27" }, demandTestMarket());
  db.commissionRecords.push({ id: "manual-fee", sellerId: "seller", source: "admin_manual", issuedByUserId: "owner",
    commissionAmount: 42, rate: 0, grossAmount: 0, paymentStatus: "pending", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const plan = prepareOwnerOfflineTradeRecognition(db, {
    operationId: "offline-demand-recognition-operation", actorUserId: "owner", sellerId: "seller", buyerId: "buyer",
    usdtAmount: "4200", commissionId: "manual-fee", offlineCompletionConfirmed: true,
  }, new Date().toISOString());
  const before = structuredClone(plan.snapshot);
  mocks.read.mockImplementation(async (tables: readonly string[]) => {
    const snapshot = structuredClone(plan.snapshot);
    if (!tables.includes("audit_logs")) snapshot.auditLogs = [];
    return snapshot;
  });
  const result = await readDemands("buyer", {});
  const progress = getBuyerPrestigeProgress(19200);
  expect(result.requests[0].requester).toMatchObject({ completedPurchases: 2, buyerProgress: {
    rank: progress.rank, nextRank: progress.nextRank ?? null, progressPercent: Number(progress.progressPercent.toFixed(2)),
  } });
  expect(plan.snapshot).toEqual(before);
  expect(mocks.publish).not.toHaveBeenCalled();
  const serialized = JSON.stringify(result);
  expect(serialized).not.toContain(plan.audit.id);
  expect(serialized).not.toContain("offline-demand-recognition-operation");
  expect(serialized).not.toContain("owner@example.test");
  expect(serialized).not.toContain("Private buyer");
});
