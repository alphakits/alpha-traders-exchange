// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketplaceEnforcementRecord } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/realtime", () => {
  const publishRealtimeEvent = vi.fn();
  return { publishRealtimeEvent, publishIsolatedRealtimeEvent: (event: unknown) => { publishRealtimeEvent(event); return true; } };
});
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));

import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { invalidateAlphaExchangeStoreCache, moderateSellerReview, submitBuyerTradeReview } from "@/lib/alpha-exchange-store";
import { publishRealtimeEvent } from "@/lib/realtime";
import { calculateSellerTrustSnapshot } from "@/lib/trust-engine";
import { demandTestDb, demandTestUser } from "@/test-utils/usdt-demand-fixtures";

let database: PGlite;
let repository: AlphaExchangeRepository;
const tables = ["users", "listings", "purchase_requests", "marketplace_enforcement_records"] as const;
const input = { requestId: "review-trade", buyerUserId: "buyer", rating: 5, comment: "Completed smoothly" };

beforeAll(async () => {
  database = await PGlite.create();
  await database.exec(await readFile("supabase/migrations/20260720160000_alpha_exchange_runtime.sql", "utf8"));
  await database.exec("create role anon; create role authenticated");
  await database.exec("insert into alpha_exchange.runtime_meta(singleton,version,updated_at) values(true,0,now()) on conflict(singleton) do nothing");
  const client = { query: (sql: string, values?: unknown[]) => database.query(sql, values), release() {} };
  repository = new AlphaExchangeRepository({ ...client, connect: async () => client, on() {} } as unknown as Pool);
  vi.stubEnv("NODE_ENV", "production");
  await repository.ensureReady();
  vi.unstubAllEnvs();
}, 30_000);

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ALPHA_EXCHANGE_DATA_BACKEND", "postgres");
  vi.stubEnv("DATABASE_URL", "postgresql://synthetic@localhost/review-reputation-test");
  vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", "0");
  await database.exec("truncate alpha_exchange.users cascade; update alpha_exchange.runtime_meta set version=0");
  const fixture = demandTestDb();
  const admin = demandTestUser("admin"); admin.role = "admin"; admin.roles = ["admin"];
  fixture.users.push(admin);
  for (const user of fixture.users) user.notificationPreferences = { inApp: false, email: false, sms: false };
  const now = new Date().toISOString();
  fixture.purchaseRequests.push({ id: input.requestId, tradeId: input.requestId, listingId: "listing-seller", sellerId: "seller", buyerId: "buyer",
    buyerName: "Synthetic buyer", network: "TRC20", status: "completed", currency: "ILS", paymentMethod: "Bank Transfer",
    createdAt: now, completedAt: now, updatedAt: now, messages: [], timeline: [], usdtAmount: "100", fiatAmount: "320" });
  fixture.marketplaceEnforcementRecords = [{ id: "seller-restriction", sellerId: "seller", violationNumber: 1, status: "active", feeAmount: 0,
    feeCurrency: "USDT", reason: "Synthetic restriction", issuedByUserId: "admin", issuedAt: now, createdAt: now, updatedAt: now }];
  await repository.saveSnapshot(fixture, { selectedTables: tables });
  globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repository);
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => {
  vi.unstubAllEnvs(); globalThis.__alphaExchangeRepositoryPromise = undefined;
  globalThis.__alphaExchangeMemorySnapshot = undefined; invalidateAlphaExchangeStoreCache();
});
afterAll(async () => { await database.close(); });

async function expectCanonicalScore() {
  const db = await repository.loadSelectedSnapshot(tables);
  const expected = calculateSellerTrustSnapshot({ seller: db.users.find(user => user.id === "seller")!,
    listings: db.marketplaceListings.filter(listing => listing.sellerId === "seller"),
    requests: db.purchaseRequests.filter(request => request.sellerId === "seller"), commissions: [],
    enforcementRecords: db.marketplaceEnforcementRecords });
  expect(publishRealtimeEvent).toHaveBeenLastCalledWith(expect.objectContaining({
    type: "review.count_changed", payload: expect.objectContaining({ alphaScore: expected.alphaScore }),
  }));
  return expected;
}

describe("PostgreSQL review score projection preserves current enforcement", () => {
  it.each([
    { status: "active", appealStatus: "none", restricted: true },
    { status: "active", appealStatus: "accepted", restricted: false },
    { status: "resolved_removed", appealStatus: "none", restricted: false },
  ] as const)("uses the canonical $status / $appealStatus restriction after feedback", async ({ status, appealStatus, restricted }) => {
    const db = await repository.loadSelectedSnapshot(tables);
    Object.assign(db.marketplaceEnforcementRecords![0], { status, appealStatus } satisfies Partial<MarketplaceEnforcementRecord>);
    await repository.saveSnapshot(db, { selectedTables: ["marketplace_enforcement_records"] });
    await submitBuyerTradeReview(input);
    const score = await expectCanonicalScore();
    expect(score.marketplaceViolations).toBe(restricted ? 1 : 0);
    if (restricted) expect(score.alphaScore!.value).toBeLessThan(90);
    else expect(score.alphaScore!.value).toBe(90);
  });

  it("preserves the restriction when hiding and restoring a review", async () => {
    await submitBuyerTradeReview(input);
    await moderateSellerReview({ actorUserId: "admin", actorRole: "admin", reviewId: `review-${input.requestId}`, hidden: true });
    const hidden = await expectCanonicalScore();
    expect(hidden.totalReviews).toBe(0);
    expect(hidden.alphaScore?.starter).toBe(false);
    await moderateSellerReview({ actorUserId: "admin", actorRole: "admin", reviewId: `review-${input.requestId}`, hidden: false });
    expect((await expectCanonicalScore()).totalReviews).toBe(1);
  });
});
