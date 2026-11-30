// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest, UserRole } from "@/types/alpha-exchange";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { ALPHA_EXCHANGE_OWNER_EMAIL } from "@/lib/alpha-exchange-identity";
import { calculateSellerTrustSnapshot } from "@/lib/trust-engine";
import { measureSellerActivity, withLegacySellerReviews } from "@/lib/seller-activity-metrics";
import { prepareOwnerOfflineTradeRecognition, validatedOfflineTradeRecognitions } from "@/lib/offline-trade-recognition";
import { getAdminPrepDashboardData, getOwnerPendingListingsDashboardData, invalidateAlphaExchangeStoreCache } from "@/lib/alpha-exchange-store";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));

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
  users: "users", seller_applications: "sellerApplications", listings: "marketplaceListings", purchase_requests: "purchaseRequests",
  commissions: "commissionRecords", audit_logs: "auditLogs", marketplace_enforcement_records: "marketplaceEnforcementRecords",
} as const;
let pg: PGlite;

async function installDatabase(source: AlphaExchangeDb) {
  for (const [table, key] of Object.entries(tableKeys)) {
    await pg.exec(`delete from alpha_exchange.${table}`);
    for (const [index, row] of (source[key as keyof typeof source] as Array<{ id: string }>).entries()) {
      await pg.query(`insert into alpha_exchange.${table} values ($1,$2,$3::jsonb)`, [row.id, index, JSON.stringify(row)]);
    }
  }
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create schema alpha_exchange; create table alpha_exchange.runtime_meta(singleton boolean, version bigint);"
    + "insert into alpha_exchange.runtime_meta values(true,7);"
    + Object.keys(tableKeys).map(table => `create table alpha_exchange.${table}(id text,sort_index integer,payload jsonb);`).join(""));
}, 30_000);

afterAll(async () => { await pg?.close(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(NOW));
  vi.stubEnv("ALPHA_EXCHANGE_TEST_PERSIST_FALLBACK", "0");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network access in read-model regression"); }));
  globalThis.__alphaExchangeMemorySnapshot = fixture() as never;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers();
  invalidateAlphaExchangeStoreCache();
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
});

function repository(mode: "memory" | "postgres") {
  const query = vi.fn((sql: string, values?: unknown[]) => pg.query(sql, values));
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  const pool = { query, connect, on: vi.fn() } as unknown as Pool;
  const repo = new AlphaExchangeRepository(mode === "memory" ? null : pool);
  vi.spyOn(repo, "ensureReady").mockResolvedValue();
  return { repo, query, connect, release };
}

describe.each(["memory", "postgres"] as const)("pending approval read isolation (%s)", mode => {
  it("preserves every financial/reputation input and historic response timestamp while omitting only message media", async () => {
    const source = fixture();
    if (mode === "postgres") await installDatabase(source);
    const before = JSON.stringify(source);
    const { repo, query } = repository(mode);
    const model = await repo.loadOwnerPendingListingsReadModel("owner");
    const expected = structuredClone(source.purchaseRequests);
    delete expected[0].messages![0].imageUrl; delete expected[0].messages![0].imageName; delete expected[0].messages![0].imageMimeType;
    expect(model.purchaseRequests).toEqual(expected);
    expect(model.__ownerPendingListingsReadOnly).toBe(true);
    expect(model).not.toHaveProperty("__runtimeVersion");
    expect(model.authSessions).toEqual([]); expect(model.tradeEvidenceFiles).toEqual([]);
    expect(model.sellerApplications).toEqual(source.sellerApplications);
    expect(validatedOfflineTradeRecognitions(model)).toEqual(validatedOfflineTradeRecognitions(source));
    const reputation = (db: AlphaExchangeDb) => calculateSellerTrustSnapshot({ now: Date.parse(NOW),
      seller: db.users.find(row => row.id === "seller")!, listings: db.marketplaceListings,
      requests: withLegacySellerReviews(db.purchaseRequests, db.sellerReviews), commissions: db.commissionRecords,
      enforcementRecords: db.marketplaceEnforcementRecords, offlineTradeRecognitions: validatedOfflineTradeRecognitions(db) });
    expect(reputation(model)).toEqual(reputation(source));
    expect(reputation(model)).toMatchObject({ marketplaceViolations: 1, totalUsdtVolume: 800, rating: 4, completedTrades: 4, responseTimeMinutes: 3 });
    expect(measureSellerActivity(model.purchaseRequests)).toEqual(measureSellerActivity(source.purchaseRequests));
    expect(JSON.stringify(source)).toBe(before);
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
    if (mode === "postgres") {
      expect((await pg.query<{ payload: PurchaseRequest }>("select payload from alpha_exchange.purchase_requests order by sort_index")).rows.map(row => row.payload)).toEqual(source.purchaseRequests);
      expect(query.mock.calls[0][0]).toBe("begin transaction isolation level repeatable read read only");
      expect(query.mock.calls.at(-1)?.[0]).toBe("commit");
      expect(query.mock.calls.filter(([sql]) => /jsonb_array_elements/.test(sql))).toHaveLength(1);
    }
  });

  it("rejects direct, copied and serialized read models before any save or cache mutation", async () => {
    if (mode === "postgres") await installDatabase(fixture());
    const { repo, connect } = repository(mode);
    const model = await repo.loadOwnerPendingListingsReadModel("owner");
    const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
    connect.mockClear();
    // @ts-expect-error The explicit read-model type cannot be passed to canonical saves.
    await expect(repo.saveSnapshot(model)).rejects.toThrow("cannot be saved as canonical snapshots");
    for (const candidate of [{ ...model }, structuredClone(model), JSON.parse(JSON.stringify(model)) as AlphaExchangeDb]) {
      await expect(repo.saveSnapshot(candidate as AlphaExchangeDb, { selectedTables: ["trust_snapshots"] }))
        .rejects.toThrow("cannot be saved as canonical snapshots");
    }
    expect(connect).not.toHaveBeenCalled();
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
  });

  it.each([undefined, "buyer", "seller", "admin", "disabled-owner", "missing"])("requires a canonical enabled owner (%s)", async viewer => {
    if (mode === "postgres") await installDatabase(fixture());
    const { repo, query } = repository(mode);
    await expect(repo.loadOwnerPendingListingsReadModel(viewer)).rejects.toThrow("Owner access is required");
    expect(query.mock.calls.some(([sql]) => /from alpha_exchange.purchase_requests/.test(sql))).toBe(false);
  });

  it.each([false, true])("normalizes the configured owner's canonical legacy roles while honoring disabled=%s", async disabled => {
    const source = fixture();
    const owner = source.users.find(row => row.id === "owner")!;
    Object.assign(owner, { role: "buyer", roles: [], email: ` ${ALPHA_EXCHANGE_OWNER_EMAIL.toUpperCase()} `, disabled });
    globalThis.__alphaExchangeMemorySnapshot = source as never;
    if (mode === "postgres") await installDatabase(source);
    const before = JSON.stringify(source);
    const { repo, query } = repository(mode);
    if (disabled) {
      await expect(repo.loadOwnerPendingListingsReadModel("owner")).rejects.toThrow("Owner access is required");
      expect(query.mock.calls.some(([sql]) => /from alpha_exchange.purchase_requests/.test(sql))).toBe(false);
    } else {
      const model = await repo.loadOwnerPendingListingsReadModel("owner");
      expect(model.purchaseRequests.map(row => row.id)).toEqual(source.purchaseRequests.map(row => row.id));
      expect(model.users.find(row => row.id === "owner")).toEqual(owner);
      globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repo) as never;
      expect((await getOwnerPendingListingsDashboardData("owner")).pendingListings).toHaveLength(1);
    }
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
    if (mode === "postgres") {
      expect((await pg.query<{ payload: AlphaExchangeUser }>("select payload from alpha_exchange.users where id = $1", ["owner"])).rows[0].payload).toEqual(owner);
    }
  });
});

it("also rejects a read model returned by a stale-snapshot rebase before replacing canonical records", async () => {
  const { repo } = repository("memory");
  const model = await repo.loadOwnerPendingListingsReadModel("owner");
  const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
  const stale = { ...fixture(), __runtimeVersion: 6 };
  await expect(repo.saveSnapshot(stale, { rebaseOnLatest: async () => model, selectedTables: ["purchase_requests"] }))
    .rejects.toThrow("cannot be saved as canonical snapshots");
  expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
});

it("keeps database transfer compact for large images and preserves image-free and malformed legacy message shapes", async () => {
  const source = fixture();
  source.purchaseRequests[0].messages![0].imageUrl = "data:image/png;base64," + "A".repeat(6 * 1024 * 1024);
  source.purchaseRequests[1].messages = [{ id: "plain", message: "Unaffected text" }] as PurchaseRequest["messages"];
  source.purchaseRequests[2].messages = [null, "legacy", { imageUrl: SMALL_IMAGE, message: "Retained" }] as unknown as PurchaseRequest["messages"];
  source.purchaseRequests[3].messages = { legacy: "retained object" } as unknown as PurchaseRequest["messages"];
  await installDatabase(source);
  const { repo, query } = repository("postgres");
  const model = await repo.loadOwnerPendingListingsReadModel("owner");
  const requestsSql = query.mock.calls.find(([sql]) => /jsonb_array_elements/.test(sql))![0];
  expect(requestsSql).toContain("jsonb_path_exists");
  const databaseResult = await pg.query(requestsSql);
  expect(Buffer.byteLength(JSON.stringify(databaseResult.rows))).toBeLessThan(20_000);
  expect(Buffer.byteLength(JSON.stringify(source.purchaseRequests))).toBeGreaterThan(6 * 1024 * 1024);
  expect(model.purchaseRequests[1]).toEqual(source.purchaseRequests[1]);
  expect(model.purchaseRequests[2].messages).toEqual([null, "legacy", { message: "Retained" }]);
  expect(model.purchaseRequests[3]).toEqual(source.purchaseRequests[3]);
  expect((await pg.query<{ payload: PurchaseRequest }>("select payload from alpha_exchange.purchase_requests where id = $1", [source.purchaseRequests[0].id])).rows[0].payload).toEqual(source.purchaseRequests[0]);
});

it("keeps legacy memory reviews and approval summaries identical without calling canonical loaders or writes", async () => {
  const source = fixture();
  delete source.purchaseRequests[0].buyerReview;
  source.sellerReviews = [{ id: "legacy-review", tradeId: "trade-completed", buyerId: "buyer", sellerId: "seller", rating: 5,
    comment: "Legacy verified review", verifiedTrade: true, createdAt: NOW, updatedAt: NOW }] as AlphaExchangeDb["sellerReviews"];
  globalThis.__alphaExchangeMemorySnapshot = source as never;
  const { repo } = repository("memory");
  globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repo) as never;
  const canonical = await getAdminPrepDashboardData("owner");
  const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
  const fullRead = vi.spyOn(repo, "loadSnapshot");
  const mainRead = vi.spyOn(repo, "loadAdminDashboardSnapshot");
  const save = vi.spyOn(repo, "saveSnapshot");
  const result = await getOwnerPendingListingsDashboardData("owner");
  expect(result.allListings).toEqual(canonical.listings);
  expect(result.pendingListings).toEqual(canonical.listings);
  expect(result.purchaseRequests).toEqual(statuses.map(status => ({ id: `request-${status}`, sellerId: "seller", status })));
  expect(result.allListings[0].sellerReputation).toMatchObject({ rating: 5, responseTimeMinutes: 3 });
  expect(result.purchaseRequests.filter(row => row.status === "completed")).toHaveLength(1);
  expect(result.purchaseRequests.filter(row => row.status === "pending")).toHaveLength(1);
  expect(fullRead).not.toHaveBeenCalled(); expect(mainRead).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled();
  expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
  expect(JSON.stringify(result)).not.toContain(SMALL_IMAGE);
  expect(JSON.stringify(result)).not.toContain("__ownerPendingListingsReadOnly");
});

it("reads later canonical decisions even after the broad owner dashboard has populated the process cache", async () => {
  const { repo } = repository("memory");
  globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repo) as never;
  const earlier = await getAdminPrepDashboardData("owner");
  expect(earlier.purchaseRequests.find(row => row.id === "request-pending")?.status).toBe("pending");
  // Model a successful decision from another instance after this cache was warmed.
  globalThis.__alphaExchangeMemorySnapshot!.purchaseRequests.find(row => row.id === "request-pending")!.status = "accepted";
  const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
  const result = await getOwnerPendingListingsDashboardData("owner");
  expect(result.purchaseRequests.find(row => row.id === "request-pending")?.status).toBe("accepted");
  expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
});
