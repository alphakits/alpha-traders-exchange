// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { requireAuditDatabaseUrl } from "../../scripts/integration/audit-database-url.mjs";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import {
  createMarketplaceListing, getMarketplaceListings, getPendingMarketplaceListingsForOwner,
  invalidateAlphaExchangeStoreCache, reviewMarketplaceListingByOwner,
} from "@/lib/alpha-exchange-store";
import { demandTestListing, demandTestUser } from "@/test-utils/usdt-demand-fixtures";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";

// Give this suite a fresh loopback alpha_exchange_ci database. It leaves existing schemas alone.
const url = process.env.ALPHA_LISTING_TEST_DATABASE_URL;
let pool: Pool;
const fx = vi.hoisted(() => vi.fn(async () => 3.2));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => pool }));
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.2, getUsdtIlsReferenceRate: fx }));

const sellerIds = ["publish", "rollback", "capacity", "restricted", "moderated", "review-restricted", "duplicate", "broadcast"];
beforeAll(async () => {
  if (!url) return;
  pool = new Pool({ connectionString: requireAuditDatabaseUrl(url).toString(), max: 8 });
  if ((await pool.query("select to_regnamespace('alpha_exchange') as schema")).rows[0].schema !== null) {
    throw Error("A fresh listing publication test database is required.");
  }
  vi.stubGlobal("fetch", async () => { throw Error("External delivery disabled in the database fixture."); });
  const repository = await getAlphaExchangeRepository();
  await repository.ensureReady();
  const snapshot = await repository.loadSnapshot();
  const owner = demandTestUser("test-owner");
  owner.role = "owner";
  owner.roles = ["owner", "admin"];
  snapshot.users = [owner, demandTestUser("test-buyer"), ...sellerIds.map(id => ({
    ...demandTestUser(id, true), sellerApprovalVerification: createTestSellerApprovalVerification(),
  }))];
  for (const user of snapshot.users) user.notificationPreferences = { inApp: true, email: false, sms: false };
  snapshot.marketplaceListings = ["moderated", "review-restricted"].map(id => ({
    ...demandTestListing(id), status: "draft", approvalStatus: "pending",
  }));
  await repository.saveSnapshot(snapshot, { selectedTables: ["users", "listings"] });
  invalidateAlphaExchangeStoreCache();
}, 30_000);
afterAll(async () => { vi.unstubAllGlobals(); await pool?.end(); });

function publish(sellerId: string, clientOperationId?: string, availableAmount = "500") {
  return createMarketplaceListing({ sellerId, actorUserId: sellerId, sellerDisplayName: sellerId,
    clientOperationId, availableAmount, price: "3.15", currency: "ILS", network: "TRC20", paymentMethods: ["Face-to-Face (Meet in Person)"],
    responseTime: "5 min", acceptedCommissionPolicy: true });
}
async function readListings(sellerId: string) {
  return (await pool.query("select payload from alpha_exchange.listings where seller_id=$1", [sellerId])).rows.map(row => row.payload);
}

it.skipIf(!url)("publishes directly into the buyer feed, and records the seller and buyer notices exactly once", async () => {
  const listing = await publish("publish");
  expect(await readListings("publish")).toEqual([expect.objectContaining({ id: listing.id, status: "active", approvalStatus: "approved" })]);
  invalidateAlphaExchangeStoreCache();
  expect((await getMarketplaceListings("active", undefined, "test-buyer")).map(row => row.id)).toContain(listing.id);
  expect((await getPendingMarketplaceListingsForOwner()).map(row => row.id)).not.toContain(listing.id);
  const audits = await pool.query("select action, actor_user_id from alpha_exchange.audit_logs where listing_id=$1", [listing.id]);
  expect(audits.rows).toEqual([{ action: "listing_created", actor_user_id: "publish" }]);
  const notices = await pool.query("select user_id, payload from alpha_exchange.notifications where payload->>'relatedListingId'=$1", [listing.id]);
  expect(notices.rows.filter(row => row.user_id === "test-buyer")).toHaveLength(1);
  expect(notices.rows.filter(row => row.user_id === "publish")).toHaveLength(1);
  expect(notices.rows.map(row => row.payload.title).join(" ")).not.toMatch(/pending review|approval required/i);
});

it.skipIf(!url)("rolls back a late storage failure and publishes just once on retry", async () => {
  const durableEffects = () => pool.query(`select version::text,
    (select count(*)::int from alpha_exchange.notifications) as notices,
    (select count(*)::int from alpha_exchange.activity_logs) as activity
    from alpha_exchange.runtime_meta where singleton`);
  const before = (await durableEffects()).rows;
  await pool.query("alter table alpha_exchange.activity_logs add constraint fixture_reject_activity check (false) not valid");
  try { await expect(publish("rollback")).rejects.toThrow(); }
  finally { await pool.query("alter table alpha_exchange.activity_logs drop constraint fixture_reject_activity"); }
  expect(await readListings("rollback")).toEqual([]);
  expect((await durableEffects()).rows).toEqual(before);
  expect((await pool.query("select id from alpha_exchange.audit_logs where actor_user_id='rollback' and action='listing_created'")).rows).toEqual([]);
  const result = await publish("rollback");
  expect((await readListings("rollback")).map(row => row.id)).toEqual([result.id]);
});

it.skipIf(!url)("returns one listing and one buyer notice for parallel submissions of the same publish request", async () => {
  const operation = randomUUID();
  const [first, retry] = await Promise.all([publish("duplicate", operation), publish("duplicate", operation)]);
  expect(retry.id).toBe(first.id);
  expect((await readListings("duplicate")).map(row => row.id)).toEqual([first.id]);
  expect((await pool.query("select id from alpha_exchange.audit_logs where listing_id=$1 and action='listing_created'", [first.id])).rowCount).toBe(1);
  expect((await pool.query("select id from alpha_exchange.notifications where payload->>'relatedListingId'=$1 and user_id='test-buyer'", [first.id])).rowCount).toBe(1);
  await expect(publish("duplicate", operation, "750")).rejects.toThrow(/different listing details/i);
});

it.skipIf(!url)("serializes concurrent publications for the final available seller slot", async () => {
  await publish("capacity");
  const results = await Promise.allSettled([publish("capacity"), publish("capacity")]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter(result => result.status === "rejected")).toEqual([{ status: "rejected", reason: expect.objectContaining({ message: expect.stringMatching(/2 open listings/i) }) }]);
  expect(await readListings("capacity")).toHaveLength(2);
});

async function insertRestriction(client: PoolClient, sellerId: string) {
  const record = { id: `hold-${sellerId}`, sellerId, status: "active", violationNumber: 1,
    issuedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), reason: "Synthetic moderation decision" };
  await client.query(`insert into alpha_exchange.marketplace_enforcement_records
    (id,seller_id,status,violation_number,issued_at,created_at,updated_at,sort_index,payload)
    values ($1,$2,'active',1,now(),now(),now(),0,$3::jsonb)`, [record.id, sellerId, record]);
  await client.query("update alpha_exchange.runtime_meta set version=version+1 where singleton");
}

it.skipIf(!url)("rechecks a compliance restriction committed on another connection while publication waits", async () => {
  const blocker = await pool.connect();
  try {
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(61422917)");
    const pending = publish("restricted").then(() => null, (error: Error) => error);
    await vi.waitFor(async () => {
      const waiting = await blocker.query("select 1 from pg_locks where locktype='advisory' and objid=61422917 and not granted");
      expect(waiting.rowCount).toBeGreaterThan(0);
    }, { timeout: 5000 });
    await insertRestriction(blocker, "restricted");
    await blocker.query("commit");
    expect(await pending).toBeInstanceOf(Error);
    expect(await readListings("restricted")).toEqual([]);
    expect((await pool.query("select id from alpha_exchange.audit_logs where actor_user_id='restricted' and action='listing_created'")).rows).toEqual([]);
  } finally { await blocker.query("rollback"); blocker.release(); }
});

it.skipIf(!url).each(["moderated", "review-restricted"])("keeps a legacy approval from overriding a newer decision for %s", async sellerId => {
  const command = { listingId: `listing-${sellerId}`, ownerUserId: "test-owner" };
  // Hold the original approve after it has loaded the pending listing. The moderator
  // can commit a different decision while the original request is fetching the FX rate.
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  fx.mockImplementationOnce(async () => { entered.resolve(); await resume.promise; return 3.2; });
  const stale = reviewMarketplaceListingByOwner({ ...command, decision: "approve" }).then(() => null, (error: Error) => error);
  try {
    await entered.promise;
    if (sellerId === "moderated") {
      await reviewMarketplaceListingByOwner({ ...command, decision: "reject", reason: "Owner withdrew the listing" });
    } else {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("select pg_advisory_xact_lock(61422917)");
        await insertRestriction(client, sellerId);
        await client.query("commit");
      } finally { client.release(); }
    }
  } finally { resume.resolve(); }
  expect(await stale).toBeInstanceOf(Error);
  expect(await readListings(sellerId)).toEqual([expect.objectContaining({ status: "draft", approvalStatus: sellerId === "moderated" ? "rejected" : "pending" })]);
  const notices = await pool.query("select id from alpha_exchange.notifications where payload->>'relatedListingId'=$1 and user_id='test-buyer'", [command.listingId]);
  expect(notices.rows).toEqual([]);
});

it.skipIf(!url)("persists one marketplace notice per buyer for an audience of 1,100", async () => {
  const repository = await getAlphaExchangeRepository();
  const snapshot = await repository.loadSnapshot();
  const buyers = Array.from({ length: 1_100 }, (_, index) => {
    const buyer = demandTestUser(`audience-${index}`);
    buyer.notificationPreferences = { inApp: true, email: false, sms: false };
    return buyer;
  });
  snapshot.users.push(...buyers);
  await repository.saveSnapshot(snapshot, { selectedTables: ["users"] });
  invalidateAlphaExchangeStoreCache();
  const listing = await publish("broadcast");
  const notices = await pool.query(`select count(*)::int as notices, count(distinct user_id)::int as recipients
    from alpha_exchange.notifications where payload->>'relatedListingId'=$1 and user_id = any($2::text[])`,
    [listing.id, buyers.map(buyer => buyer.id)]);
  expect(notices.rows).toEqual([{ notices: buyers.length, recipients: buyers.length }]);
}, 30_000);
