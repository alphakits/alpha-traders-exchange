// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { GET } from "@/app/api/alpha-exchange/admin-prep/route";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest, UserRole } from "@/types/alpha-exchange";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { ALPHA_EXCHANGE_OWNER_EMAIL } from "@/lib/alpha-exchange-identity";
import { OwnerDashboardOverviewAccessError } from "@/lib/owner-dashboard-overview-read-model";
import { calculateSellerTrustSnapshot } from "@/lib/trust-engine";
import { prepareOwnerOfflineTradeRecognition, validatedOfflineTradeRecognitions } from "@/lib/offline-trade-recognition";
import { getAdminPrepDashboardData, getOwnerDashboardOverviewData, getPurchaseRequestsForAdmin, invalidateAlphaExchangeStoreCache } from "@/lib/alpha-exchange-store";

const cookieInput = vi.hoisted(() => ({ token: "synthetic-owner-overview-token" as string | null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookieInput.token ? { value: cookieInput.token } : undefined }), headers: async () => new Headers() }));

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
  beta_announcements: "betaAnnouncements", sessions: "authSessions", seller_profiles: "sellerProfiles", seller_settings: "sellerSettings",
  trades: "trades", usdt_demands: "usdtDemands", password_reset_tokens: "passwordResetTokens",
  admin_announcement_runs: "adminAnnouncementRuns", sms_deliveries: "smsDeliveries",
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
  await pg.exec("update alpha_exchange.runtime_meta set version = 7");
  for (const [table, key] of Object.entries(tableKeys)) {
    await pg.exec(`delete from alpha_exchange.${table}`);
    const rows = (source as unknown as Record<string, unknown[]>)[key] ?? [];
    if (rows.length) await pg.query(`insert into alpha_exchange.${table} (id,sort_index,payload,user_id,token_hash)
      select coalesce(row->>'id',row->>'sellerId','row-' || (ordinal-1)::text), (ordinal-1)::integer,
        row,row->>'userId',row->>'token' from jsonb_array_elements($1::jsonb) with ordinality as items(row,ordinal)`, [JSON.stringify(rows)]);
  }
}

function repository(mode: "memory" | "postgres") {
  const readSizes: number[] = [];
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    const result = await pg.query(sql, values);
    if (/select/i.test(sql)) readSizes.push(Buffer.byteLength(JSON.stringify(result.rows)));
    return result;
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  const pool = { query, connect, on: vi.fn() } as unknown as Pool;
  const repo = new AlphaExchangeRepository(mode === "memory" ? null : pool);
  vi.spyOn(repo, "ensureReady").mockResolvedValue();
  return { repo, query, readSizes, connect, release };
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create schema alpha_exchange; create table alpha_exchange.runtime_meta(singleton boolean,version bigint,updated_at timestamptz);"
    + "insert into alpha_exchange.runtime_meta(singleton,version) values(true,7);"
    + Object.keys(tableKeys).map(table => `create table alpha_exchange.${table}(
      id text ${["seller_profiles", "seller_settings", "trust_snapshots"].includes(table) ? "" : "primary key"},
      sort_index integer,payload jsonb,user_id text,token_hash text,seller_id text,
      email text,role text,seller_status text,availability_status text,online_status text,
      created_at timestamptz,updated_at timestamptz,notification_preferences jsonb);`).join(""));
}, 30_000);
afterAll(async () => { await pg?.close(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(NOW));
  vi.stubEnv("ALPHA_EXCHANGE_TEST_PERSIST_FALLBACK", "0");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network access in owner-overview regression"); }));
  cookieInput.token = "synthetic-owner-overview-token";
  globalThis.__alphaExchangeMemorySnapshot = overviewFixture(64) as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers();
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});


function overviewFixture(imageSize = 6 * 1024 * 1024) {
  const source = historyFixture();
  const bytes = Buffer.alloc(imageSize, 65);
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(bytes);
  source.purchaseRequests[0]!.messages![0]!.imageUrl = "data:image/png;base64," + bytes.toString("base64");
  source.authSessions = [{ userId: "owner",
    token: createHash("sha256").update("synthetic-owner-overview-token").digest("hex"),
    createdAt: CREATED, expiresAt: "2027-01-01T00:00:00.000Z" }];
  return source;
}

function parityFixture() {
  const source = overviewFixture(64);
  const request = source.purchaseRequests[0]!;
  const original = request.messages![0]!;
  request.messages!.push(
    { ...original, id: "image-only", message: "" },
    { ...original, id: "invalid-media", message: "Retained invalid-media text", imageUrl: "https://invalid.example.test/private-image" },
    { ...original, id: "protected-code", message: "opaque-private-cardless-value", credentialKind: "cardless_code", confidential: true, payloadHash: "private-payload-hash" },
  );
  source.tradeEvidenceFiles = (["buyer", "seller"] as const).map(side => ({ id: `${side}-evidence`, purchaseRequestId: request.id,
    side, uploadedByUserId: side, uploadedAt: CREATED, fileName: `${side}-receipt.png`, mimeType: "image/png",
    sizeBytes: 64, storagePath: `db://${side}-evidence`, status: "uploaded" }));
  request.buyerEvidence = source.tradeEvidenceFiles[0]; request.sellerEvidence = source.tradeEvidenceFiles[1];
  return source;
}

async function setup(mode: "memory" | "postgres", source = overviewFixture(64)) {
  if (mode === "postgres") await installDatabase(source);
  globalThis.__alphaExchangeMemorySnapshot = structuredClone(source) as never;
  const state = repository(mode);
  globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(state.repo) as never;
  invalidateAlphaExchangeStoreCache();
  return state;
}

function removeOnlyChatMedia<T>(payload: T): T {
  const expected = structuredClone(payload) as T & { purchaseRequests: PurchaseRequest[] };
  for (const request of expected.purchaseRequests) for (const message of request.messages ?? []) {
    delete message.imageUrl; delete message.imageName; delete message.imageMimeType;
  }
  return expected;
}

async function routeRead(mode: "memory" | "postgres", overview = true, source = overviewFixture()) {
  const state = await setup(mode, source);
  const save = vi.spyOn(state.repo, "saveSnapshot");
  const response = await GET(new Request("http://localhost/api/alpha-exchange/admin-prep" + (overview ? "?view=overview" : "")));
  const payload = await response.json();
  return { ...state, response, payload, save, source };
}

describe("owner dashboard opt-in overview route", () => {
  it("keeps unused chat image bytes outside the PostgreSQL dashboard read", async () => {
    const result = await routeRead("postgres");
    expect(result.response.status).toBe(200);
    expect(Math.max(...result.readSizes)).toBeLessThan(100_000);
    expect(result.save).not.toHaveBeenCalled();
  });

  it("returns the declared media-free overview without losing the full history link inputs", async () => {
    const result = await routeRead("postgres");
    expect(result.response.status).toBe(200);
    const request = result.payload.purchaseRequests.find((row: PurchaseRequest) => row.id === "request-completed");
    expect(request.messages[0]).not.toHaveProperty("imageUrl");
    expect(request.messages[0]).not.toHaveProperty("imageName");
    expect(request.messages[0]).not.toHaveProperty("imageMimeType");
    expect(request.messages[1].message).toBe("Seller proposed a new price");
    expect(request.messages[1].createdAt).toBe("2026-11-30T11:03:00.000Z");
    expect(request).toMatchObject({ id: "request-completed", tradeId: "trade-completed", status: "completed", usdtAmount: "100", fiatAmount: "320" });
  });
});

describe.each(["memory", "postgres"] as const)("owner overview %s boundaries", mode => {
  it("matches the full owner JSON after only the declared chat-media omission", async () => {
    const source = parityFixture();
    const before = JSON.stringify(source);
    const full = await routeRead(mode, false, source);
    const overview = await routeRead(mode, true, source);
    expect(overview.response.status).toBe(200);
    expect(overview.payload).toEqual(removeOnlyChatMedia(full.payload));
    const request = overview.payload.purchaseRequests.find((row: PurchaseRequest) => row.id === "request-completed");
    expect(request.buyerEvidence).toEqual(source.tradeEvidenceFiles[0]);
    expect(request.sellerEvidence).toEqual(source.tradeEvidenceFiles[1]);
    expect(request.messages.map((row: { id: string }) => row.id)).toEqual(source.purchaseRequests[0].messages!.map(row => row.id));
    expect(request.messages.find((row: { id: string }) => row.id === "protected-code").message).toBe("Cardless withdrawal details protected");
    expect(JSON.stringify(overview.payload)).not.toContain("opaque-private-cardless-value");
    expect(JSON.stringify(overview.payload)).not.toContain("private-payload-hash");
    expect(JSON.stringify(overview.payload)).not.toContain("__ownerDashboardOverviewReadOnly");
    expect(overview.payload.auditLogs).toHaveLength(250);
    expect(overview.save).not.toHaveBeenCalled();
    expect(JSON.stringify(source)).toBe(before);
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
    if (mode === "postgres") {
      expect((await pg.query<{ payload: PurchaseRequest }>("select payload from alpha_exchange.purchase_requests order by sort_index")).rows.map(row => row.payload)).toEqual(source.purchaseRequests);
      expect(overview.query.mock.calls.filter(([sql]) => sql === "begin transaction isolation level repeatable read read only")).toHaveLength(1);
      expect(overview.query.mock.calls.filter(([sql]) => /jsonb_array_elements/.test(sql))).toHaveLength(1);
    }
  });

  it.each([undefined, "buyer", "seller", "admin", "disabled-owner", "missing"])("requires a canonical enabled owner before private operational rows (%s)", async viewer => {
    const { repo, query } = await setup(mode);
    await expect(repo.loadOwnerDashboardOverviewReadModel(viewer)).rejects.toBeInstanceOf(OwnerDashboardOverviewAccessError);
    expect(query.mock.calls.some(([sql]) => /from alpha_exchange.purchase_requests/.test(sql))).toBe(false);
  });

  it.each([false, true])("normalizes configured-owner legacy roles without ignoring disabled=%s", async disabled => {
    const source = overviewFixture(64);
    const owner = source.users.find(row => row.id === "owner")!;
    Object.assign(owner, { role: "buyer", roles: [], email: ` ${ALPHA_EXCHANGE_OWNER_EMAIL.toUpperCase()} `, disabled });
    const before = JSON.stringify(source);
    const { repo } = await setup(mode, source);
    if (disabled) await expect(repo.loadOwnerDashboardOverviewReadModel("owner")).rejects.toBeInstanceOf(OwnerDashboardOverviewAccessError);
    else {
      const model = await repo.loadOwnerDashboardOverviewReadModel("owner");
      expect(model.users.find(row => row.id === "owner")).toEqual(owner);
      expect((await getOwnerDashboardOverviewData("owner")).purchaseRequests).toHaveLength(statuses.length);
    }
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
  });

  it("rejects marker presence on direct, spread, structured and JSON clones before writes", async () => {
    const { repo, query, connect } = await setup(mode);
    const model = await repo.loadOwnerDashboardOverviewReadModel("owner");
    expect(model).not.toHaveProperty("__runtimeVersion");
    expect(Object.getOwnPropertyDescriptor(model, "__ownerDashboardOverviewReadOnly"))
      .toMatchObject({ value: true, enumerable: true, writable: false, configurable: false });
    const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
    connect.mockClear(); query.mockClear();
    // @ts-expect-error Detached models are not accepted by the canonical save type.
    await expect(repo.saveSnapshot(model)).rejects.toThrow("cannot be saved as canonical snapshots");
    for (const candidate of [{ ...model }, structuredClone(model), JSON.parse(JSON.stringify(model)),
      { ...overviewFixture(64), __ownerDashboardOverviewReadOnly: false },
      { ...overviewFixture(64), __ownerDashboardOverviewReadOnly: undefined }]) {
      await expect(repo.saveSnapshot(candidate as AlphaExchangeDb, { selectedTables: ["trust_snapshots"] }))
        .rejects.toThrow("cannot be saved as canonical snapshots");
    }
    expect(connect).not.toHaveBeenCalled(); expect(query).not.toHaveBeenCalled();
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
  });

  it("rejects a detached stale-rebase result before changing any canonical row", async () => {
    const source = overviewFixture(64);
    const { repo, query } = await setup(mode, source);
    const model = await repo.loadOwnerDashboardOverviewReadModel("owner");
    const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
    const rebase = vi.fn(async () => structuredClone(model));
    const stale = { ...source, __runtimeVersion: 6 };
    await expect(repo.saveSnapshot(stale, {
      rebaseOnLatest: rebase, selectedTables: ["purchase_requests"],
    })).rejects.toThrow("cannot be saved as canonical snapshots");
    expect(rebase).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
    if (mode === "postgres") {
      expect(query.mock.calls.at(-1)?.[0]).toBe("rollback");
      expect(query.mock.calls.some(([sql]) => /^\s*(insert|delete|update) /i.test(sql))).toBe(false);
      expect((await pg.query<{ payload: PurchaseRequest }>("select payload from alpha_exchange.purchase_requests order by sort_index")).rows.map(row => row.payload)).toEqual(source.purchaseRequests);
    }
  });

  it("does not seed the canonical cache with detached media-free state", async () => {
    const source = overviewFixture(64);
    const { repo } = await setup(mode, source);
    const fullRead = vi.spyOn(repo, "loadSnapshot");
    const save = vi.spyOn(repo, "saveSnapshot");
    await getOwnerDashboardOverviewData("owner");
    expect(fullRead).not.toHaveBeenCalled();
    const canonical = await getPurchaseRequestsForAdmin(undefined, "owner");
    expect(fullRead).toHaveBeenCalledTimes(1);
    expect(canonical[0].messages![0].imageUrl).toBe(source.purchaseRequests[0].messages![0].imageUrl);
    expect(save).not.toHaveBeenCalled();
  });

  it("initializes empty trust only from a separately loaded full canonical snapshot", async () => {
    const source = overviewFixture(64); source.trustSnapshots = [];
    const { repo } = await setup(mode, source);
    const canonicalRead = vi.spyOn(repo, "loadSnapshot");
    const detachedRead = vi.spyOn(repo, "loadOwnerDashboardOverviewReadModel");
    const save = vi.spyOn(repo, "saveSnapshot");
    const result = await getOwnerDashboardOverviewData("owner");
    expect(canonicalRead).toHaveBeenCalledTimes(1);
    expect(detachedRead).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
    const [saved, options] = save.mock.calls[0];
    expect(saved).not.toHaveProperty("__ownerDashboardOverviewReadOnly");
    expect(saved.purchaseRequests[0].messages![0].imageUrl).toBe(source.purchaseRequests[0].messages![0].imageUrl);
    expect(saved.authSessions).toEqual(source.authSessions);
    expect(options?.selectedTables).toEqual(["users", "seller_profiles", "seller_settings", "trust_snapshots", "trust_score_history"]);
    expect(result.trustEngine).toBeTruthy();
    expect(result.purchaseRequests[0].messages![0]).not.toHaveProperty("imageUrl");
    await getPurchaseRequestsForAdmin(undefined, "owner");
    // cacheResult:false on the bootstrap means even its canonical input is not published.
    expect(canonicalRead).toHaveBeenCalledTimes(2);
    if (mode === "postgres") expect((await pg.query<{ payload: PurchaseRequest }>("select payload from alpha_exchange.purchase_requests order by sort_index")).rows.map(row => row.payload)).toEqual(source.purchaseRequests);
  });
});

it("keeps memory and PostgreSQL owner overview JSON identical", async () => {
  const source = parityFixture();
  expect((await routeRead("postgres", true, source)).payload).toEqual((await routeRead("memory", true, source)).payload);
});

it("reads newer decisions independently of an already warmed canonical cache", async () => {
  const { repo } = await setup("memory");
  await getPurchaseRequestsForAdmin(undefined, "owner");
  globalThis.__alphaExchangeMemorySnapshot!.purchaseRequests.find(row => row.id === "request-pending")!.status = "accepted";
  const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
  const fullRead = vi.spyOn(repo, "loadSnapshot");
  const result = await getOwnerDashboardOverviewData("owner");
  expect(result.purchaseRequests.find(row => row.id === "request-pending")!.status).toBe("accepted");
  expect(fullRead).not.toHaveBeenCalled();
  expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
});

it.each([
  ["memory", "before-bootstrap"], ["memory", "after-bootstrap"],
  ["postgres", "before-bootstrap"], ["postgres", "after-bootstrap"],
] as const)("revalidates owner disable races in %s %s", async (mode, phase) => {
  const source = overviewFixture(64); source.trustSnapshots = [];
  const { repo } = await setup(mode, source);
  const originalSave = repo.saveSnapshot.bind(repo);
  const save = vi.spyOn(repo, "saveSnapshot");
  const disable = async () => {
    globalThis.__alphaExchangeMemorySnapshot!.users.find(row => row.id === "owner")!.disabled = true;
    if (mode === "postgres") await pg.query("update alpha_exchange.users set payload=jsonb_set(payload,'{disabled}','true'::jsonb) where id=$1", ["owner"]);
  };
  if (phase === "before-bootstrap") {
    const original = repo.loadSnapshot.bind(repo);
    vi.spyOn(repo, "loadSnapshot").mockImplementation(async () => { await disable(); return original(); });
  } else {
    save.mockImplementation(async (...args) => { await originalSave(...args); await disable(); });
  }
  const response = await GET(new Request("http://localhost/api/alpha-exchange/admin-prep?view=overview"));
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "Owner access required." });
  expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
  expect(save).toHaveBeenCalledTimes(phase === "before-bootstrap" ? 0 : 1);
});

it.each([true, false, undefined])("preserves marker presence through store normalization and trust helpers (%s)", async marker => {
  const { repo } = await setup("memory");
  const model = await repo.loadOwnerDashboardOverviewReadModel("owner");
  const candidate = { ...structuredClone(model), trustSnapshots: [], __ownerDashboardOverviewReadOnly: marker };
  vi.spyOn(repo, "loadAdminDashboardSnapshot").mockResolvedValue(candidate as never);
  const save = vi.spyOn(repo, "saveSnapshot");
  const before = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
  // Exercise the real normalizer and the shared summary/trust renderer. Marker
  // presence must survive them even if a future caller selects the wrong loader.
  await getAdminPrepDashboardData("owner");
  expect(save).not.toHaveBeenCalled();
  expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(before);
});

it.each([undefined, "", "?view=full", "?view=Overview", "?view=overview&view=overview", "?view=full&view=overview", "?view=over%ZZview"])("keeps the existing full contract for query %s", async query => {
  const { repo } = await setup("memory");
  const fullRead = vi.spyOn(repo, "loadAdminDashboardSnapshot");
  const overviewRead = vi.spyOn(repo, "loadOwnerDashboardOverviewReadModel");
  const response = await GET(new Request("http://localhost/api/alpha-exchange/admin-prep" + (query ?? "")));
  expect(response.status).toBe(200);
  expect(fullRead).toHaveBeenCalledTimes(1); expect(overviewRead).not.toHaveBeenCalled();
});

it.each(["?view=overview", "?view=%6Fverview", "?locale=ar&view=overview"])("selects the overview for exactly one valid decoded value (%s)", async query => {
  const { repo } = await setup("memory");
  const fullRead = vi.spyOn(repo, "loadAdminDashboardSnapshot");
  const overviewRead = vi.spyOn(repo, "loadOwnerDashboardOverviewReadModel");
  const response = await GET(new Request("http://localhost/api/alpha-exchange/admin-prep" + query));
  expect(response.status).toBe(200);
  expect(overviewRead).toHaveBeenCalledTimes(1); expect(fullRead).not.toHaveBeenCalled();
  expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
  expect(response.headers.get("Vary")).toBe("Cookie");
});

it.each(["anonymous", "buyer", "admin", "disabled-owner"])("retains the actual route authorization before dashboard dispatch (%s)", async actor => {
  const source = overviewFixture(64);
  if (actor === "anonymous") cookieInput.token = null;
  else source.authSessions[0].userId = actor;
  const { repo } = await setup("postgres", source);
  const fullRead = vi.spyOn(repo, "loadAdminDashboardSnapshot");
  const overviewRead = vi.spyOn(repo, "loadOwnerDashboardOverviewReadModel");
  const response = await GET(new Request("http://localhost/api/alpha-exchange/admin-prep?view=overview"));
  expect(response.status).toBe(actor === "anonymous" ? 401 : 403);
  expect(fullRead).not.toHaveBeenCalled(); expect(overviewRead).not.toHaveBeenCalled();
});

it("sanitizes production database failures without falling back to an authorized memory fixture", async () => {
  const { repo, query, release } = await setup("postgres");
  vi.stubEnv("NODE_ENV", "production");
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  query.mockRejectedValueOnce(Object.assign(new Error("private SQL connection detail"), { code: "XX000" }));
  await expect(repo.loadOwnerDashboardOverviewReadModel("owner")).rejects.toThrow("Durable Alpha Exchange persistence is unavailable.");
  expect(release).toHaveBeenCalledWith(true);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("private SQL connection detail");
  expect(JSON.stringify(errorLog.mock.calls)).toContain("durable_persistence_unavailable");
});
