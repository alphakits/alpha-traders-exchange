// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest, UserRole } from "@/types/alpha-exchange";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { calculateSellerTrustSnapshot } from "@/lib/trust-engine";
import { prepareOwnerOfflineTradeRecognition, validatedOfflineTradeRecognitions } from "@/lib/offline-trade-recognition";
import { getAdminPrepDashboardData, invalidateAlphaExchangeStoreCache } from "@/lib/alpha-exchange-store";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/realtime", () => ({ publishRealtimeEvent: vi.fn() }));

const NOW = "2026-11-30T12:00:00.000Z";
const CREATED = "2026-11-30T11:00:00.000Z";
const SMALL_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=";
const statuses: PurchaseRequest["status"][] = ["completed", "pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "locked", "review_open", "declined", "cancelled"];

function user(id: string, role: UserRole) {
  return { id, role, roles: [role], fullName: id, email: `${id}@example.test`, passwordHash: "private-hash",
    whatsappNumber: "", sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: NOW, emailVerified: true, onlineStatus: "online",
    availabilityStatus: "available", preferredNetworks: ["TRC20"], preferredPaymentMethods: ["Bank Transfer"],
    languages: ["English"], bio: "Trader", profilePhotoUrl: "", sellerPrestigeRank: "bronze",
    lifetimeCompletedVolumeUsdt: 0, notificationPreferences: { inApp: true, email: false, sms: false },
  } as AlphaExchangeUser;
}

function fixture() {
  const source = {
    users: [user("owner", "owner"), user("buyer", "buyer"), user("seller", "approved_seller"),
      { ...user("disabled-owner", "owner"), disabled: true }, user("admin", "admin")],
    marketplaceListings: [{ id: "pending-listing", sellerId: "seller", sellerDisplayName: "Seller", displayNumber: 1,
      availableAmount: "2000", minimumTrade: "10", maximumTrade: "1000", price: "3.20", network: "TRC20", currency: "ILS",
      paymentMethods: ["Bank Transfer"], paymentMethod: "Bank Transfer", status: "draft", approvalStatus: "pending_approval",
      sellerDescription: "Listing description", photos: [], createdAt: CREATED, updatedAt: NOW }],
    purchaseRequests: statuses.map((status, index) => ({
      id: `request-${status}`, tradeId: `trade-${status}`, displayNumber: index + 1,
      buyerId: "buyer", sellerId: "seller", listingId: "pending-listing", buyerName: "Buyer", buyerWhatsapp: "",
      usdtAmount: "100", pricePerUsdt: "3.20", fiatAmount: "320", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer",
      status, createdAt: CREATED, updatedAt: NOW, timeline: [], messages: [],
      ...(status === "completed" ? {
        completedAt: NOW,
        buyerReview: { reviewerUserId: "buyer", rating: 4, comment: "Verified review", createdAt: NOW },
        termsProposal: { id: "proposal", createdAt: "2026-11-30T11:14:00.000Z" },
        messages: [{ id: "receipt", purchaseRequestId: "request-completed", kind: "user", senderUserId: "buyer", senderRole: "buyer",
          message: "Receipt", createdAt: CREATED, readByUserIds: [], imageUrl: SMALL_IMAGE, imageMimeType: "image/png", imageName: "receipt.png" },
        { id: "first-proposal", purchaseRequestId: "request-completed", kind: "system", senderUserId: "seller", senderRole: "approved_seller",
          message: "Seller proposed a new price", createdAt: "2026-11-30T11:03:00.000Z", readByUserIds: [] }],
      } : {}),
    })),
    sellerApplications: [{ id: "seller-app", displayNumber: 1, userId: "seller", status: "approved", preferredNetworks: ["Bank Transfer"],
      createdAt: CREATED, updatedAt: NOW }],
    commissionRecords: [{ id: "manual-fee", sellerId: "seller", source: "admin_manual", issuedByUserId: "owner",
      rate: 0.01, grossAmount: 500, commissionAmount: 5, usdtAmount: "500", status: "paid", paymentStatus: "paid", currency: "USDT", createdAt: CREATED, updatedAt: NOW }],
    auditLogs: [], authSessions: [{ id: "private-session", userId: "owner", tokenHash: "private-session-hash" }], passwordResetTokens: [],
    notifications: [], activityLog: [], disputes: [], sellerReports: [], trustSnapshots: [], trustScoreHistory: [],
    tradeEvidenceFiles: [{ id: "receipt-file", storageKey: "db://private-evidence" }], privateBetaInvites: [], privateBetaInviteUses: [],
    betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [], sellerReviews: [], smsDeliveries: [],
    marketplaceEnforcementRecords: [{ id: "violation", sellerId: "seller", status: "active", appealStatus: "none", violationNumber: 1,
      reason: "Documented violation", issuedByUserId: "owner", issuedAt: NOW, createdAt: NOW, updatedAt: NOW }],
    marketplaceEnforcementAuditLog: [], __runtimeVersion: 7,
  } as unknown as AlphaExchangeDb;
  return prepareOwnerOfflineTradeRecognition(source, {
    operationId: "pending-approval-proof", actorUserId: "owner", sellerId: "seller", buyerId: "buyer",
    usdtAmount: "500", commissionId: "manual-fee", offlineCompletionConfirmed: true,
  }, NOW).snapshot;
}


const tableKeys = {
  users: "users", seller_applications: "sellerApplications", trust_snapshots: "trustSnapshots",
  listings: "marketplaceListings", purchase_requests: "purchaseRequests", commissions: "commissionRecords",
  evidence: "tradeEvidenceFiles", disputes: "disputes", notifications: "notifications", seller_reports: "sellerReports",
  audit_logs: "auditLogs", trust_score_history: "trustScoreHistory", activity_logs: "activityLog",
  marketplace_enforcement_records: "marketplaceEnforcementRecords", marketplace_enforcement_audit_log: "marketplaceEnforcementAuditLog",
  private_beta_invites: "privateBetaInvites", private_beta_invite_uses: "privateBetaInviteUses", beta_feedback: "betaFeedback",
  beta_announcements: "betaAnnouncements",
} as const;
let pg: PGlite;

function historyFixture() {
  const source = fixture();
  source.auditLogs = [
    ...Array.from({ length: 250 }, (_, index) => ({ id: `recent-unrelated-${index}`, action: "admin_override" as const,
      actorUserId: "owner", details: "Unrelated recent audit", createdAt: NOW })),
    ...source.auditLogs,
    { id: "older-listing-edit", action: "listing_edited", actorUserId: "seller", targetUserId: "seller",
      listingId: "pending-listing", details: "Recorded listing edit", createdAt: CREATED },
    { id: "older-listing-removal", action: "listing_removed", actorUserId: "seller", targetUserId: "seller",
      listingId: "pending-listing", details: "Recorded listing removal", createdAt: CREATED },
  ];
  const seller = source.users.find(row => row.id === "seller")!;
  source.trustSnapshots = [{ sellerId: "seller", updatedAt: NOW, snapshot: calculateSellerTrustSnapshot({
    seller, listings: source.marketplaceListings, requests: source.purchaseRequests,
    commissions: source.commissionRecords, enforcementRecords: source.marketplaceEnforcementRecords,
    offlineTradeRecognitions: validatedOfflineTradeRecognitions(source), now: Date.parse(NOW),
  }) }];
  return source;
}

async function installDatabase(source: AlphaExchangeDb) {
  for (const [table, key] of Object.entries(tableKeys)) {
    await pg.exec(`delete from alpha_exchange.${table}`);
    for (const [index, row] of (source[key as keyof typeof source] as Array<{ id?: string; sellerId?: string }>).entries()) {
      // Unique storage keys let the reader exercise legacy duplicate payload
      // proofs without assuming that PostgreSQL permits duplicate primary keys.
      await pg.query(`insert into alpha_exchange.${table} values ($1,$2,$3::jsonb)`, [`${row.id ?? row.sellerId ?? "row"}-storage-${index}`, index, JSON.stringify(row)]);
    }
  }
}

function repository(mode: "memory" | "postgres") {
  const query = vi.fn((sql: string, values?: unknown[]) => pg.query(sql, values));
  const release = vi.fn();
  const pool = { query, connect: vi.fn(async () => ({ query, release })), on: vi.fn() } as unknown as Pool;
  const repo = new AlphaExchangeRepository(mode === "memory" ? null : pool);
  vi.spyOn(repo, "ensureReady").mockResolvedValue();
  return { repo, query };
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create schema alpha_exchange; create table alpha_exchange.runtime_meta(singleton boolean,version bigint);"
    + "insert into alpha_exchange.runtime_meta values(true,7);"
    + Object.keys(tableKeys).map(table => `create table alpha_exchange.${table}(id text primary key,sort_index integer,payload jsonb);`).join(""));
}, 30_000);
afterAll(async () => { await pg?.close(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(NOW));
  vi.stubEnv("ALPHA_EXCHANGE_TEST_PERSIST_FALLBACK", "0");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network access in audit-window regression"); }));
  globalThis.__alphaExchangeMemorySnapshot = historyFixture() as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers();
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});

async function dashboard(mode: "memory" | "postgres", source: AlphaExchangeDb) {
  if (mode === "postgres") await installDatabase(source);
  const { repo, query } = repository(mode);
  const save = vi.spyOn(repo, "saveSnapshot");
  globalThis.__alphaExchangeMemorySnapshot = structuredClone(source) as never;
  globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repo) as never;
  invalidateAlphaExchangeStoreCache();
  const result = await getAdminPrepDashboardData("owner");
  expect(save).not.toHaveBeenCalled();
  if (mode === "postgres") {
    expect(query.mock.calls[0][0]).toBe("begin transaction isolation level repeatable read read only");
    expect(query.mock.calls.at(-1)?.[0]).toBe("commit");
    const persisted = await pg.query<{ payload: unknown }>("select payload from alpha_exchange.audit_logs order by sort_index");
    expect(persisted.rows.map(row => row.payload)).toEqual(source.auditLogs);
  }
  return result;
}

describe("main owner dashboard older audit facts", () => {
  it("retains an older valid recognition when 250 newer unrelated audits exist", async () => {
    const source = historyFixture();
    const memory = await dashboard("memory", source);
    const postgres = await dashboard("postgres", source);
    const canonical = memory.ownerBusiness.sellerLeaderboard.find(row => row.sellerId === "seller")!;
    const actual = postgres.ownerBusiness.sellerLeaderboard.find(row => row.sellerId === "seller")!;
    expect(validatedOfflineTradeRecognitions(source)).toHaveLength(1);
    expect(actual).toMatchObject({ completedTrades: canonical.completedTrades, tradeVolumeUsdt: canonical.tradeVolumeUsdt });
  });

  it("keeps lifetime listing edit/removal reliability consistent with canonical history", async () => {
    const source = historyFixture();
    const memory = await dashboard("memory", source);
    const postgres = await dashboard("postgres", source);
    const canonical = memory.listingReliability.find(row => row.sellerId === "seller")!;
    const actual = postgres.listingReliability.find(row => row.sellerId === "seller")!;
    expect(canonical).toMatchObject({ editCount: 1, removalCount: 1 });
    expect(actual).toEqual(canonical);
  });
  it.each(["identical-proof", "conflicting-proof", "commission-reuse"] as const)(
    "preserves %s validation across the recent-window boundary", async kind => {
      const source = historyFixture();
      const original = source.auditLogs.find(row => row.newValue && typeof row.newValue === "object"
        && "kind" in row.newValue && row.newValue.kind === "owner_offline_trade_recognition_v1")!;
      const other = kind === "commission-reuse"
        ? prepareOwnerOfflineTradeRecognition({ ...source, auditLogs: [] }, {
          operationId: "different-recognition-operation", actorUserId: "owner", sellerId: "seller", buyerId: "buyer",
          usdtAmount: "500", commissionId: "manual-fee", offlineCompletionConfirmed: true,
        }, NOW).audit
        : { ...structuredClone(original), ...(kind === "conflicting-proof" ? { details: "Conflicting stored attribution" } : {}) };
      source.auditLogs = [original, ...source.auditLogs.filter(row => row !== original), other];
      const expectedRecognitions = kind === "identical-proof" ? 1 : 0;
      expect(validatedOfflineTradeRecognitions(source)).toHaveLength(expectedRecognitions);
      const memory = await dashboard("memory", source);
      const postgres = await dashboard("postgres", source);
      expect(postgres.ownerBusiness.sellerLeaderboard).toEqual(memory.ownerBusiness.sellerLeaderboard);
    },
  );

  it.each(["memory", "postgres"] as const)("keeps only the recent 250 rows in the displayed audit feed (%s)", async mode => {
    const source = historyFixture();
    const result = await dashboard(mode, source);
    expect(result.auditLogs.map(row => row.id)).toEqual(source.auditLogs.slice(0, 250).map(row => row.id));
    expect(result.listingReliability.find(row => row.sellerId === "seller")).toMatchObject({ editCount: 1, removalCount: 1 });
    expect(result.ownerBusiness.sellerLeaderboard.find(row => row.sellerId === "seller")).toMatchObject({ completedTrades: 4, tradeVolumeUsdt: 800 });
  });

});
