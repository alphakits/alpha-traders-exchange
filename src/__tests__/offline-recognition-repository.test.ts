// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import type { AlphaExchangeDb, PurchaseRequest } from "@/types/alpha-exchange";
import { getSnapshotIdentityUsers } from "@/lib/alpha-exchange-identity-directory";
import { offlineRecognitionAuditId, validatedOfflineTradeRecognitions } from "@/lib/offline-trade-recognition";
import { historicalReconciliationHash } from "@/lib/historical-trade-reconciliation";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";

const NOW = "2026-11-27T17:00:00.000Z";
const AUDIT_ID = offlineRecognitionAuditId("offline-operation");
const fingerprint = historicalReconciliationHash({ operationId: "offline-operation", actorUserId: "owner", sellerId: "seller",
  buyerId: "buyer", usdtAmount: "4200", commissionId: "manual-fee", offlineCompletionConfirmed: true });
function fixture(): AlphaExchangeDb {
  const recognition = {
    id: AUDIT_ID, action: "admin_override", actorUserId: "owner", targetUserId: "seller",
    createdAt: NOW, details: "Owner-attested offline trade", newValue: {
      kind: "owner_offline_trade_recognition_v1", version: 1, source: "owner_attestation",
      operationId: "offline-operation", inputFingerprint: fingerprint, recordedAt: NOW,
      recordedByUserId: "owner", sellerId: "seller", buyerId: "buyer", usdtAmount: "4200",
      commissionId: "manual-fee", offlineCompletionConfirmed: true,
    },
  };
  const conflicts = ["conflict-buyer-a", "conflict-buyer-b"].map((buyerId, index) => {
    const operationId = "conflict-operation-" + index;
    const input = { operationId, actorUserId: "owner", sellerId: "conflict-seller", buyerId,
      usdtAmount: "4200", commissionId: "conflict-fee", offlineCompletionConfirmed: true };
    return { ...recognition, id: offlineRecognitionAuditId(operationId), targetUserId: "conflict-seller",
      newValue: { ...recognition.newValue, sellerId: "conflict-seller", buyerId, commissionId: "conflict-fee",
        operationId, inputFingerprint: historicalReconciliationHash(input) } };
  });
  return {
    users: ["owner", "seller", "buyer", "outsider", "other-seller", "other-buyer", "conflict-seller", "conflict-buyer-a", "conflict-buyer-b"].map(id => ({
      id, fullName: id, email: id === "owner" ? "private-owner@example.test" : id + "@example.test",
      role: id === "owner" ? "owner" : id === "seller" ? "approved_seller" : "member",
      sellerStatus: id === "seller" ? "approved_seller" : undefined, createdAt: NOW, updatedAt: NOW,
    })),
    marketplaceListings: [{ id: "active-listing", sellerId: "seller", status: "active" }],
    commissionRecords: [
      { id: "manual-fee", sellerId: "seller", source: "admin_manual", issuedByUserId: "owner", commissionAmount: 42, paymentStatus: "pending",
        rate: 0, grossAmount: 0, createdAt: NOW, updatedAt: NOW },
      { id: "conflict-fee", sellerId: "conflict-seller", source: "admin_manual", issuedByUserId: "owner", commissionAmount: 42,
        paymentStatus: "pending", rate: 0, grossAmount: 0, createdAt: NOW, updatedAt: NOW },
      { id: "other-fee", sellerId: "other-seller", source: "admin_manual", commissionAmount: 10, paymentStatus: "pending",
        rate: 0, grossAmount: 0, createdAt: NOW, updatedAt: NOW },
    ],
    auditLogs: [
      recognition, ...conflicts,
      { ...recognition, id: "other-recognition", targetUserId: "other-seller",
        newValue: { ...recognition.newValue, operationId: "unrelated-operation", sellerId: "other-seller", buyerId: "other-buyer", commissionId: "other-fee" } },
      { ...recognition, id: "wrong-target", targetUserId: "outsider" },
      { ...recognition, id: "wrong-action", action: "commission_recorded" },
      { ...recognition, id: "private-admin-note", newValue: { kind: "private_admin_note", message: "private-owner-note" } },
    ],
    sellerApplications: [], purchaseRequests: [], sellerReviews: [], authSessions: [], passwordResetTokens: [],
    notifications: [], activityLog: [], disputes: [], sellerReports: [], trustSnapshots: [], trustScoreHistory: [],
    tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [], betaFeedback: [], betaAnnouncements: [],
    adminAnnouncementRuns: [], marketplaceEnforcementRecords: [], marketplaceEnforcementAuditLog: [],
    __runtimeVersion: 7,
  } as unknown as AlphaExchangeDb;
}
let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite();
  const tables = ["users", "seller_applications", "sessions", "purchase_requests", "listings", "commissions",
    "audit_logs", "trust_snapshots", "marketplace_enforcement_records", "marketplace_enforcement_audit_log"];
  await pg.exec("create schema alpha_exchange; create table alpha_exchange.runtime_meta(singleton boolean, version bigint);"
    + "insert into alpha_exchange.runtime_meta values(true,7);"
    + tables.map(table => "create table alpha_exchange." + table + "(id text, user_id text, seller_id text, buyer_id text,"
      + "actor_user_id text, target_user_id text, action text, status text, payment_status text, sort_index integer, payload jsonb);").join(""));
  const source = fixture();
  const data = { users: source.users, listings: source.marketplaceListings, commissions: source.commissionRecords, audit_logs: source.auditLogs };
  for (const [table, rows] of Object.entries(data)) {
    for (const [index, item] of rows.entries()) {
      const row = item as unknown as Record<string, unknown>;
      await pg.query("insert into alpha_exchange." + table
        + "(id,user_id,seller_id,buyer_id,actor_user_id,target_user_id,action,status,payment_status,sort_index,payload)"
        + " values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)", [
        row.id, row.userId ?? null, row.sellerId ?? null, row.buyerId ?? null, row.actorUserId ?? null,
        row.targetUserId ?? null, row.action ?? null, row.status ?? null, row.paymentStatus ?? null, index, JSON.stringify(row),
      ]);
    }
  }
}, 30_000);
afterAll(async () => { await pg?.close(); });
beforeEach(() => {
  vi.stubEnv("ALPHA_EXCHANGE_TEST_PERSIST_FALLBACK", "0");
  globalThis.__alphaExchangeMemorySnapshot = fixture() as never;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
});
function repository(mode: "memory" | "postgres", inspectRows?: (rows: unknown[]) => void) {
  const query = async (sql: string, values?: unknown[]) => {
    const result = await pg.query(sql, values);
    inspectRows?.(result.rows);
    return result;
  };
  const pool = { query, on: vi.fn(), connect: vi.fn() } as unknown as Pool;
  const result = new AlphaExchangeRepository(mode === "memory" ? null : pool);
  vi.spyOn(result, "ensureReady").mockResolvedValue();
  return result;
}
describe.each(["memory", "postgres"] as const)("offline recognition read dependencies (%s)", mode => {
  it.each(["buyer", "seller"])("loads only participant proof and its source fee for the %s account", async userId => {
    const scoped = await repository(mode).loadAccountProfileSnapshotForUser(userId);
    expect(scoped.users.map(row => row.id)).toEqual([userId]);
    expect(scoped.auditLogs.map(row => row.id)).toEqual([AUDIT_ID]);
    expect(scoped.commissionRecords.map(row => row.id)).toEqual(["manual-fee"]);
    expect(scoped.commissionRecords[0].buyerId).toBeUndefined();
    expect(scoped.purchaseRequests).toEqual([]);
    expect(validatedOfflineTradeRecognitions(scoped)).toHaveLength(1);
    const identities = getSnapshotIdentityUsers(scoped);
    expect(identities.find(row => row.id === "owner")?.role).toBe("owner");
    expect(identities.some(row => row.id === "buyer")).toBe(true);
    expect(identities.some(row => row.id === "seller")).toBe(true);
    const serialized = JSON.stringify(scoped);
    expect(serialized).not.toContain("private-owner@example.test");
    expect(serialized).not.toContain("private-owner-note");
    expect(serialized).not.toContain("other-recognition");
    expect(serialized).not.toContain("other-fee");
  });
  it.each(["conflict-buyer-a", "conflict-buyer-b"])("keeps conflicting canonical fee proofs on review for %s", async userId => {
    const scoped = await repository(mode).loadAccountProfileSnapshotForUser(userId);
    expect(scoped.users.map(row => row.id)).toEqual([userId]);
    expect(scoped.auditLogs).toHaveLength(2);
    expect(scoped.commissionRecords.map(row => row.id)).toEqual(["conflict-fee"]);
    expect(validatedOfflineTradeRecognitions(scoped)).toEqual([]);
  });
  it("does not attach another participant's recognition to an unrelated account", async () => {
    const scoped = await repository(mode).loadAccountProfileSnapshotForUser("outsider");
    expect(scoped.users.map(row => row.id)).toEqual(["outsider"]);
    expect(scoped.auditLogs).toEqual([]);
    expect(scoped.commissionRecords).toEqual([]);
  });
  it("retains proof dependencies in the seller workspace without expanding user rows", async () => {
    const scoped = await repository(mode).loadSellerWorkspaceSnapshotForUser("seller");
    expect(scoped.users.map(row => row.id)).toEqual(["seller"]);
    expect(scoped.auditLogs.some(row => row.id === AUDIT_ID)).toBe(true);
    expect(validatedOfflineTradeRecognitions(scoped)).toHaveLength(1);
    expect(scoped.commissionRecords.map(row => row.id)).toEqual(["manual-fee"]);
    expect(getSnapshotIdentityUsers(scoped).find(row => row.id === "owner")?.role).toBe("owner");
    expect(JSON.stringify(scoped)).not.toContain("private-owner@example.test");
  });
  it("excludes chat image bytes from marketplace reads while retaining history and protecting canonical rows", async () => {
    const history: PurchaseRequest = {
      id: "history", listingId: "past-listing", buyerId: "buyer", buyerName: "Buyer", sellerId: "seller",
      status: "completed", createdAt: NOW, updatedAt: NOW, completedAt: NOW, usdtAmount: "1225",
      fiatAmount: "3920", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer",
      buyerReview: { reviewerUserId: "buyer", rating: 4, comment: "Complete", createdAt: NOW },
      timeline: [{ id: "event", type: "trade_completed", actorUserId: "buyer", actorRole: "buyer", message: "Paid", createdAt: NOW }],
      messages: [
        { id: "proposal", purchaseRequestId: "history", kind: "system", senderUserId: "seller", senderRole: "approved_seller",
          message: "Seller proposed a new price", readByUserIds: [], createdAt: NOW },
        { id: "proof", purchaseRequestId: "history", kind: "user", senderUserId: "buyer", senderRole: "buyer",
          message: "Payment receipt", readByUserIds: ["seller"], createdAt: NOW },
      ],
    };
    const original = structuredClone(history);
    Object.assign(original.messages![1], { imageUrl: "data:image/png;base64," + "A".repeat(512 * 1024),
      imageName: "private-receipt.png", imageMimeType: "image/png" });
    const direct: PurchaseRequest = {
      id: "direct", listingId: "other-listing", sellerId: "other-seller", buyerId: "buyer", buyerName: "Buyer",
      status: "pending", createdAt: NOW, updatedAt: NOW, usdtAmount: "100", fiatAmount: "320",
      currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", timeline: [],
    };
    const canonical = [original, direct];
    const wire: string[] = [];
    const repo = repository(mode, rows => wire.push(JSON.stringify(rows)));
    if (mode === "postgres") await pg.exec("begin");
    try {
      if (mode === "postgres") {
        for (const [index, row] of canonical.entries()) {
          await pg.query(`insert into alpha_exchange.purchase_requests(id,seller_id,buyer_id,status,sort_index,payload)
            values ($1,$2,$3,$4,$5,$6::jsonb)`, [row.id, row.sellerId, row.buyerId, row.status, index, JSON.stringify(row)]);
        }
      } else {
        globalThis.__alphaExchangeMemorySnapshot!.purchaseRequests = structuredClone(canonical);
      }

      const guest = await repo.loadMarketplaceListingSnapshotForViewer();
      const member = await repo.loadMarketplaceListingSnapshotForViewer("buyer");
      expect(guest.snapshot.purchaseRequests).toEqual([history]);
      expect(member.snapshot.purchaseRequests).toEqual([history, direct]);
      expect(member.snapshot.__marketplaceListingsReadOnly).toBe(true);
      // @ts-expect-error A detached marketplace projection is not a writable snapshot.
      await expect(repo.saveSnapshot(member.snapshot)).rejects.toThrow("cannot be saved as canonical snapshots");
      await expect(repo.saveSnapshot(JSON.parse(JSON.stringify(guest.snapshot)))).rejects.toThrow("cannot be saved as canonical snapshots");
      if (mode === "postgres") {
        // Inspect the SQL result before the application can strip fields in JavaScript.
        expect(wire).toHaveLength(2);
        for (const rows of wire) {
          expect(rows).not.toContain("private-receipt.png");
          expect(Buffer.byteLength(rows)).toBeLessThan(32 * 1024);
        }
        const stored = await pg.query<{ payload: PurchaseRequest }>("select payload from alpha_exchange.purchase_requests order by sort_index");
        expect(stored.rows.map(row => row.payload)).toEqual(canonical);
      } else {
        expect(globalThis.__alphaExchangeMemorySnapshot!.purchaseRequests).toEqual(canonical);
      }
    } finally {
      if (mode === "postgres") await pg.exec("rollback");
    }
  });

  it("retains proof dependencies on marketplace reads without adding partial-history rank candidates", async () => {
    const { snapshot, unpaidCommissionSellerIds } = await repository(mode).loadMarketplaceListingSnapshotForViewer("buyer");
    expect(snapshot.users.map(row => row.id)).toEqual(["seller", "buyer"]);
    expect(snapshot.auditLogs.some(row => row.id === AUDIT_ID)).toBe(true);
    expect(validatedOfflineTradeRecognitions(snapshot)).toHaveLength(1);
    expect(snapshot.commissionRecords.map(row => row.id)).toEqual(["manual-fee"]);
    expect(unpaidCommissionSellerIds).toEqual(["seller"]);
    expect(getSnapshotIdentityUsers(snapshot).find(row => row.id === "owner")?.role).toBe("owner");
    expect(JSON.stringify(snapshot)).not.toContain("private-owner@example.test");
  });
});
