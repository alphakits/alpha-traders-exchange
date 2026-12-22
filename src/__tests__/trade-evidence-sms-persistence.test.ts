// @vitest-environment node
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { publishRealtimeEvent } from "@/lib/realtime";
import * as notificationPlatform from "@/lib/notification-platform";
import * as structuredLogging from "@/lib/structured-logging";
import { getTradeEvidenceForRequest, invalidateAlphaExchangeStoreCache, markNotificationReadState, updatePurchaseRequestStatus, uploadTradeEvidence } from "@/lib/alpha-exchange-store";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
const realtime = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("@/lib/realtime", () => ({
  publishRealtimeEvent: realtime.publish,
  publishIsolatedRealtimeEvent: (event: unknown) => { realtime.publish(event); return true; },
}));
vi.mock("@/lib/notification-platform", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/notification-platform")>(),
  isTwilioSendEnabled: () => true,
  sendTwilioMessageWithRetry: vi.fn(() => { throw new Error("Tests must never send SMS"); }),
}));

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=", "base64");
let database: PGlite;
let repository: AlphaExchangeRepository;
let beforeQuery: ((sql: string) => Promise<void> | void) | undefined;

function upload(side: "buyer" | "seller" = "seller", bytes = png) {
  return uploadTradeEvidence({ purchaseRequestId: "receipt-trade", actorUserId: side,
    actorRole: side === "buyer" ? "buyer" : "approved_seller", side,
    fileName: "synthetic-receipt.png", mimeType: "image/png", sizeBytes: bytes.length, contentBase64: bytes.toString("base64") });
}

async function status() {
  return (await database.query<{ status: string }>("select status from alpha_exchange.purchase_requests where id='receipt-trade'")).rows[0].status;
}

async function addOpenDispute(inApp = true) {
  const snapshot = await repository.loadSnapshot();
  const request = snapshot.purchaseRequests[0];
  const now = new Date().toISOString();
  snapshot.disputes.push({ id: "receipt-dispute", tradeId: request.tradeId!, purchaseRequestId: request.id,
    openedByUserId: "buyer", sellerId: "seller", buyerId: "buyer", reason: "Please review this synthetic trade.",
    status: "open", createdAt: now, updatedAt: now });
  request.timeline.push({ id: "receipt-dispute-event", type: "dispute_opened", actorUserId: "buyer", actorRole: "buyer",
    message: "Dispute opened for this trade.", createdAt: now });
  request.actionReminderState = { stage: "usdt_release_pending", actionStartedAt: now,
    seller: { userId: "seller", lastSentAt: now, reminderCount: 1 } };
  request.updatedAt = now;
  for (const user of snapshot.users) user.notificationPreferences!.inApp = inApp;
  await repository.saveSnapshot(snapshot, { selectedTables: ["disputes", "purchase_requests", "users"] });
  invalidateAlphaExchangeStoreCache();
  return snapshot;
}

async function resolveFixtureDispute() {
  const snapshot = await repository.loadSnapshot();
  snapshot.disputes[0].status = "resolved";
  snapshot.disputes[0].updatedAt = new Date().toISOString();
  await repository.saveSnapshot(snapshot, { selectedTables: ["disputes"] });
  invalidateAlphaExchangeStoreCache();
}

beforeAll(async () => {
  // Bound cold WASM compilation separately; each test still gets a fresh database.
  // PGlite caches compiled modules across instances, including after close().
  const warmup = await PGlite.create();
  await warmup.close();
}, 30_000);

beforeEach(async () => {
  vi.stubEnv("NODE_ENV", "production");
  beforeQuery = undefined;
  database = new PGlite();
  await database.exec(await readFile("supabase/migrations/20260720160000_alpha_exchange_runtime.sql", "utf8"));
  await database.exec(await readFile("supabase/migrations/20260905223000_alpha_exchange_runtime_schema_parity.sql", "utf8"));
  await database.exec(await readFile("supabase/migrations/20261024024258_usdt_buy_requests.sql", "utf8"));
  const client = { query: async (sql: string, values?: unknown[]) => {
    await beforeQuery?.(sql);
    return database.query(sql, values);
  }, release() {} };
  repository = new AlphaExchangeRepository({ ...client, connect: async () => client, on() {} } as unknown as Pool);
  vi.spyOn(repository, "ensureReady").mockResolvedValue();
  const now = new Date().toISOString();
  const fixture = {
    users: ["buyer", "seller"].map(id => ({ id, email: `${id}@example.test`, fullName: `Synthetic ${id}`, role: id === "buyer" ? "buyer" : "approved_seller",
      sellerStatus: id === "buyer" ? "buyer" : "approved_seller", availabilityStatus: "available", onlineStatus: "offline",
      createdAt: now, updatedAt: now, verifiedPhone: "+15551234567", phoneVerifiedAt: now,
      notificationPreferences: { inApp: false, browserPush: false, email: false, sms: true } })),
    marketplaceListings: [{ id: "receipt-listing", sellerId: "seller", sellerDisplayName: "Synthetic seller", status: "in_trade", activeTradeRequestId: "receipt-trade",
      availableAmount: "500", originalAmount: "600", price: "3.2", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", createdAt: now, updatedAt: now }],
    purchaseRequests: [{ id: "receipt-trade", tradeId: "TR-RECEIPT", listingId: "receipt-listing", buyerId: "buyer", sellerId: "seller", buyerName: "Synthetic buyer",
      usdtAmount: "100", fiatAmount: "320", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", status: "usdt_release_pending", timeline: [], createdAt: now, updatedAt: now }],
    sellerApplications: [], commissionRecords: [], auditLogs: [], authSessions: [], passwordResetTokens: [], notifications: [], activityLog: [],
    disputes: [], sellerReports: [], trustSnapshots: [], trustScoreHistory: [], tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [],
    betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [], sellerReviews: [], smsDeliveries: [], __runtimeVersion: 0,
  } as unknown as AlphaExchangeDb;
  await repository.saveSnapshot(fixture, { selectedTables: ["users", "listings", "purchase_requests"] });
  globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repository);
  invalidateAlphaExchangeStoreCache();
});

afterEach(async () => {
  invalidateAlphaExchangeStoreCache();
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await database.close();
});

describe("atomic seller receipt SMS persistence", () => {
  it.each(["buyer", "seller"] as const)("publishes required %s receipt notifications only after the durable commit with optional alerts off", async side => {
    if (side === "buyer") await database.exec("update alpha_exchange.purchase_requests set status='accepted',payload=jsonb_set(payload,'{status}','\"accepted\"')");
    vi.mocked(publishRealtimeEvent).mockClear();
    beforeQuery = sql => {
      if (sql === "commit") expect(publishRealtimeEvent).not.toHaveBeenCalled();
    };
    await upload(side);
    expect(vi.mocked(publishRealtimeEvent).mock.calls.some(([event]) => event.type === "notification.created")).toBe(true);
    const notices = (await database.query<{ payload: { userId: string; state: string; isRead: boolean; whatsappChannelOnly?: boolean } }>("select payload from alpha_exchange.notifications")).rows;
    expect(notices).toHaveLength(1);
    expect(notices[0].payload).toMatchObject({ userId: side === "buyer" ? "seller" : "buyer", state: "unread", isRead: false });
    expect(notices[0].payload.whatsappChannelOnly).not.toBe(true);
  });

  it("commits an explicit binary-only replacement and retains the other metadata", async () => {
    await upload();
    const tx = (await repository.beginTradeLifecycleTransaction(["evidence"], "receipt-trade"))!;
    const id = tx.snapshot.tradeEvidenceFiles[0].id;
    const before = (await database.query("select payload,sort_index from alpha_exchange.evidence where id=$1", [id])).rows;
    const replacement = Buffer.from([0, 255, 12, 83]);
    try {
      await tx.commit(tx.snapshot, { selectedTables: ["evidence"], evidenceOverrides: new Map([[id, replacement]]) });
    } finally { await tx.close(); }
    expect((await database.query("select payload,sort_index from alpha_exchange.evidence where id=$1", [id])).rows).toEqual(before);
    const bytes = (await database.query<{ content: Uint8Array }>("select content from alpha_exchange.evidence where id=$1", [id])).rows[0].content;
    expect(Buffer.from(bytes)).toEqual(replacement);
  });

  it("uploads without loading unrelated account tables and keeps partial snapshots out of the full cache", async () => {
    beforeQuery = sql => {
      if (sql.includes("alpha_exchange.password_reset_tokens")) throw new Error("Receipt upload must not load unrelated account tables");
    };
    await expect(upload()).resolves.toMatchObject({ request: { status: "usdt_sent" } });
    beforeQuery = undefined;
    const fullRead = vi.spyOn(repository, "loadSnapshot");
    await getTradeEvidenceForRequest({ purchaseRequestId: "receipt-trade", actorUserId: "buyer", actorRole: "buyer" });
    expect(fullRead).toHaveBeenCalledTimes(1);
  });

  it.each((["buyer", "seller"] as const).flatMap(side => (["scoped", "full", "overflow"] as const).map(mode => ({ side, mode }))))("preserves the same $side receipt transition and unrelated rows with $mode listing numbering", async ({ side, mode }) => {
    const snapshot = await repository.loadSnapshot();
    snapshot.purchaseRequests[0].displayNumber = 1;
    snapshot.marketplaceListings[0].displayNumber = 2;
    for (const source of snapshot.users.slice()) {
      snapshot.users.push({ ...source, id: `outsider-${source.id}`, email: `outsider-${source.id}@example.test`,
        fullName: `Private outside ${source.id}`, passwordHash: "unrelated-private-password" });
    }
    snapshot.marketplaceListings.push({ ...snapshot.marketplaceListings[0], id: "outside-listing", sellerId: "outsider-seller", activeTradeRequestId: "outside-trade",
      displayNumber: 1, photos: [], paymentMethods: ["Bank Transfer"], minimumTrade: "0", maximumTrade: "500", notes: "", sellerDescription: "",
      expiresAt: new Date(Date.parse(snapshot.marketplaceListings[0].createdAt) + 86_400_000).toISOString() });
    snapshot.purchaseRequests.push({ ...snapshot.purchaseRequests[0], id: "outside-trade", tradeId: "TR-OUTSIDE", displayNumber: 2,
      listingId: "outside-listing", sellerId: "outsider-seller", buyerId: "outsider-buyer" });
    await repository.saveSnapshot(snapshot, { selectedTables: ["users", "listings", "purchase_requests"] });
    if (mode === "full") await database.exec("update alpha_exchange.listings set payload=payload-'displayNumber' where id='receipt-listing'");
    if (mode === "overflow") await database.query("update alpha_exchange.listings set payload=jsonb_set(payload,'{displayNumber}',to_jsonb($1::text)) where id='receipt-listing'", ["9".repeat(309)]);
    if (side === "buyer") await database.exec("update alpha_exchange.purchase_requests set status='accepted',payload=jsonb_set(payload,'{status}','\"accepted\"') where id='receipt-trade'");
    const outsideRows = async () => (await database.query(`
      select 'user' as kind,id,ctid::text as tuple,payload from alpha_exchange.users where id like 'outsider-%'
      union all select 'listing',id,ctid::text,payload from alpha_exchange.listings where id='outside-listing'
      union all select 'trade',id,ctid::text,payload from alpha_exchange.purchase_requests where id='outside-trade'
      order by kind,id`)).rows;
    const before = await outsideRows();
    const begin = repository.beginTradeLifecycleTransaction.bind(repository);
    const scopes: Array<{ users: string[]; requests: string[]; listings: string[] }> = [];
    vi.spyOn(repository, "beginTradeLifecycleTransaction").mockImplementation(async (...args) => {
      const transaction = await begin(...args);
      if (transaction) scopes.push({ users: transaction.snapshot.users.map(user => user.id), requests: transaction.snapshot.purchaseRequests.map(request => request.id), listings: transaction.snapshot.marketplaceListings.map(listing => listing.id) });
      return transaction;
    });
    await expect(upload(side)).resolves.toMatchObject({ request: { status: side === "buyer" ? "payment_sent" : "usdt_sent", usdtAmount: "100", fiatAmount: "320" } });
    expect(scopes).toEqual([{ users: ["buyer", "seller"], requests: ["receipt-trade"], listings: mode === "scoped" ? ["receipt-listing"] : ["receipt-listing", "outside-listing"] }]);
    expect(await outsideRows()).toEqual(before);
    const listing = await database.query("select status,active_trade_request_id,sort_index,payload->>'displayNumber' as number from alpha_exchange.listings where id='receipt-listing'");
    expect(listing.rows).toEqual([{ status: "in_trade", active_trade_request_id: "receipt-trade", sort_index: 0, number: "2" }]);
    const evidence = await database.query<{content: Uint8Array}>("select content from alpha_exchange.evidence where purchase_request_id='receipt-trade' and side=$1", [side]);
    expect(evidence.rows).toHaveLength(1);
    expect(Buffer.from(evidence.rows[0].content)).toEqual(png);
    expect((await database.query("select payload->>'userId' as recipient from alpha_exchange.notifications")).rows).toEqual([{ recipient: side === "buyer" ? "seller" : "buyer" }]);
    expect((await database.query("select event_key from alpha_exchange.sms_deliveries")).rows).toEqual(side === "seller" ? [{ event_key: "trade:receipt-trade:usdt-sent:buyer:buyer" }] : []);
  });

  it.each(["buyer", "seller"] as const)("preserves unrelated activity and delivery tuples during a %s receipt commit", async side => {
    const snapshot = await repository.loadSnapshot();
    const now = new Date().toISOString();
    snapshot.activityLog.unshift({ id: "retained-activity", userId: "buyer", category: "trade", title: "Retained history", details: "Synthetic history", createdAt: now });
    snapshot.smsDeliveries = [{ id: "retained-sms", eventKey: "trade:unrelated:usdt-sent:buyer:buyer", eventType: "usdt_sent",
      recipientUserId: "buyer", recipientPhone: "+15551234567", body: "Synthetic queued intent", status: "queued", retryCount: 0, createdAt: now, updatedAt: now }];
    await repository.saveSnapshot(snapshot, { selectedTables: ["activity_logs", "sms_deliveries"] });
    if (side === "buyer") await database.exec("update alpha_exchange.purchase_requests set status='accepted',payload=jsonb_set(payload,'{status}','\"accepted\"')");
    const retainedRows = async () => (await database.query(`
      select 'activity' as kind,ctid::text as tuple,sort_index,payload from alpha_exchange.activity_logs where id='retained-activity'
      union all select 'sms',ctid::text,sort_index,payload from alpha_exchange.sms_deliveries where id='retained-sms'
      order by kind`)).rows;
    const before = await retainedRows();
    await expect(upload(side)).resolves.toMatchObject({ request: { status: side === "buyer" ? "payment_sent" : "usdt_sent" } });
    expect(await retainedRows()).toEqual(before);
    expect((await database.query("select id from alpha_exchange.evidence")).rows).toHaveLength(1);
  });

  it("retains receipt bytes and tuples across current and stale saves, then changes only explicit content", async () => {
    await upload();
    const receipts = async () => (await database.query<{ id: string; content: Uint8Array; tuple: string }>(
      "select id,content,ctid::text as tuple from alpha_exchange.evidence order by sort_index")).rows;
    const before = await receipts();
    const snapshot = await repository.loadSnapshot();
    beforeQuery = sql => {
      if (/select\s+id,\s*content\s+from/i.test(sql)) throw new Error("Retained receipt bytes must stay in PostgreSQL");
    };
    await repository.saveSnapshot(snapshot, { selectedTables: ["evidence"] });
    expect(await receipts()).toEqual(before);
    await database.exec("update alpha_exchange.runtime_meta set version=version+1");
    await repository.saveSnapshot(snapshot, { selectedTables: ["evidence"] });
    expect(await receipts()).toEqual(before);
    snapshot.tradeEvidenceFiles[0].fileName = "renamed-receipt.png";
    await repository.saveSnapshot(snapshot, { selectedTables: ["evidence"] });
    expect(Buffer.from((await receipts())[0].content)).toEqual(png);
    const replacement = Buffer.from([0, 1, 2, 255]);
    await repository.saveSnapshot(snapshot, { selectedTables: ["evidence"],
      evidenceOverrides: new Map([[before[0].id, replacement]]) });
    expect(Buffer.from((await receipts())[0].content)).toEqual(replacement);
    expect((await database.query("select event_key from alpha_exchange.sms_deliveries")).rows)
      .toEqual([{ event_key: "trade:receipt-trade:usdt-sent:buyer:buyer" }]);
  });

  it("keeps buyer payment evidence independent from an unavailable SMS write path", async () => {
    const now = new Date().toISOString();
    const other = { id: "other-sms", eventKey: "trade:other:usdt-sent:buyer:buyer", eventType: "usdt_sent",
      recipientUserId: "buyer", recipientPhone: "+15551234567", body: "Synthetic queued intent", status: "queued",
      retryCount: 0, createdAt: now, updatedAt: now };
    await database.query(`insert into alpha_exchange.sms_deliveries
      (id,event_key,event_type,recipient_user_id,status,retry_count,created_at,updated_at,sort_index,payload)
      values ($1,$2,'usdt_sent','buyer','queued',0,$3,$3,0,$4)`, [other.id, other.eventKey, now, other]);
    await database.exec("alter table alpha_exchange.sms_deliveries add constraint injected_outbox_failure check (false) not valid; update alpha_exchange.purchase_requests set status='accepted',payload=jsonb_set(payload,'{status}','\"accepted\"')");
    await expect(upload("buyer")).resolves.toMatchObject({ request: { status: "payment_sent" } });
    expect((await database.query("select event_key from alpha_exchange.sms_deliveries")).rows)
      .toEqual([{ event_key: other.eventKey }]);
    const bytes = (await database.query<{ content: Uint8Array }>("select content from alpha_exchange.evidence")).rows[0].content;
    expect(Buffer.from(bytes)).toEqual(png);
  });

  it("commits the seller receipt and one buyer SMS intent together, including exact retries", async () => {
    vi.mocked(publishRealtimeEvent).mockClear();
    const first = await upload();
    expect(await status()).toBe("usdt_sent");
    expect((await database.query("select event_key,status from alpha_exchange.sms_deliveries")).rows)
      .toEqual([{ event_key: "trade:receipt-trade:usdt-sent:buyer:buyer", status: "queued" }]);
    const bytes = (await database.query<{ content: Uint8Array }>("select content from alpha_exchange.evidence")).rows[0].content;
    expect(Buffer.from(bytes)).toEqual(png);
    const version = (await database.query("select version from alpha_exchange.runtime_meta")).rows;
    const notices = (await database.query("select id,payload from alpha_exchange.notifications")).rows;
    expect(notices).toHaveLength(1);
    const publications = vi.mocked(publishRealtimeEvent).mock.calls.length;
    invalidateAlphaExchangeStoreCache();
    const retry = await upload();
    expect(retry.metrics.replayed).toBe(true);
    expect(retry.request.sellerEvidence?.id).toBe(first.request.sellerEvidence?.id);
    expect((await database.query("select version from alpha_exchange.runtime_meta")).rows).toEqual(version);
    expect((await database.query("select id,payload from alpha_exchange.notifications")).rows).toEqual(notices);
    expect(publishRealtimeEvent).toHaveBeenCalledTimes(publications);
    expect((await database.query("select id from alpha_exchange.sms_deliveries")).rows).toHaveLength(1);
    expect(retry.request.timeline.filter(entry => entry.type === "seller_evidence_uploaded")).toHaveLength(1);
  });

  it("rolls back receipt bytes and lifecycle changes if the SMS intent cannot persist, then retries safely", async () => {
    vi.mocked(publishRealtimeEvent).mockClear();
    await database.exec("alter table alpha_exchange.sms_deliveries add constraint injected_outbox_failure check (false)");
    await expect(upload()).rejects.toThrow();
    expect(publishRealtimeEvent).not.toHaveBeenCalled();
    expect(await status()).toBe("usdt_release_pending");
    for (const table of ["evidence", "sms_deliveries", "audit_logs", "activity_logs", "notifications"]) {
      expect((await database.query(`select count(*)::int as count from alpha_exchange.${table}`)).rows).toEqual([{ count: 0 }]);
    }
    await database.exec("alter table alpha_exchange.sms_deliveries drop constraint injected_outbox_failure");
    await expect(upload()).resolves.toMatchObject({ request: { status: "usdt_sent" } });
    expect((await database.query("select id from alpha_exchange.sms_deliveries")).rows).toHaveLength(1);
  });

  it("rechecks a trade changed by another writer before persisting receipt bytes or SMS", async () => {
    beforeQuery = async sql => {
      // Commit the competing writer before the receipt transaction begins;
      // otherwise its update would be rolled back with the same connection.
      if (sql !== "begin") return;
      beforeQuery = undefined;
      await database.exec("update alpha_exchange.purchase_requests set status='cancelled',payload=jsonb_set(payload,'{status}','\"cancelled\"'); update alpha_exchange.runtime_meta set version=version+1");
    };
    await expect(upload()).rejects.toThrow("Seller USDT evidence can be uploaded only during the USDT release stage.");
    expect(await status()).toBe("cancelled");
    expect((await database.query("select id from alpha_exchange.evidence")).rows).toHaveLength(0);
    expect((await database.query("select id from alpha_exchange.sms_deliveries")).rows).toHaveLength(0);
  });

  it("preserves another writer's queued SMS when a stale receipt snapshot is merged", async () => {
    beforeQuery = async sql => {
      if (sql !== "begin") return;
      beforeQuery = undefined;
      const now = new Date().toISOString();
      const other = { id: "other-sms", eventKey: "trade:other:usdt-sent:buyer:buyer", eventType: "usdt_sent",
        recipientUserId: "buyer", recipientPhone: "+15551234567", body: "Synthetic queued intent", status: "queued",
        retryCount: 0, createdAt: now, updatedAt: now };
      await database.query(`insert into alpha_exchange.sms_deliveries
        (id,event_key,event_type,recipient_user_id,status,retry_count,created_at,updated_at,sort_index,payload)
        values ($1,$2,'usdt_sent','buyer','queued',0,$3,$3,0,$4)`, [other.id, other.eventKey, now, other]);
      await database.exec("update alpha_exchange.runtime_meta set version=version+1");
    };
    await expect(upload()).resolves.toMatchObject({ request: { status: "usdt_sent" } });
    expect((await database.query("select event_key from alpha_exchange.sms_deliveries order by event_key")).rows)
      .toEqual([{ event_key: "trade:other:usdt-sent:buyer:buyer" }, { event_key: "trade:receipt-trade:usdt-sent:buyer:buyer" }]);
  });
});

describe("disputed receipt lifecycle protection", () => {
  it.each(["buyer", "seller"] as const)("stores %s evidence during a dispute without advancing lifecycle or financial state", async side => {
    // Buyer accepted + dispute also covers recovered historical inconsistent records.
    if (side === "buyer") await database.exec("update alpha_exchange.purchase_requests set status='accepted',payload=jsonb_set(payload,'{status}','\"accepted\"')");
    const before = await addOpenDispute(false);
    const initialStatus = before.purchaseRequests[0].status;
    vi.mocked(publishRealtimeEvent).mockClear();
    beforeQuery = sql => { if (sql === "commit") expect(publishRealtimeEvent).not.toHaveBeenCalled(); };
    const result = await upload(side);
    beforeQuery = undefined;

    expect(result.metrics).toMatchObject({ autoAdvancedToPaymentSent: false, autoAdvancedToUsdtSent: false, replayed: false });
    expect(result.request.status).toBe(initialStatus);
    const after = await repository.loadSnapshot();
    expect(after.purchaseRequests[0]).toMatchObject({ status: initialStatus,
      actionReminderState: before.purchaseRequests[0].actionReminderState, usdtAmount: "100", fiatAmount: "320" });
    expect(after.purchaseRequests[0].paymentSentAt).toBeUndefined();
    expect(after.purchaseRequests[0].usdtSentAt).toBeUndefined();
    expect(after.purchaseRequests[0].timeline.map(entry => entry.type)).toEqual(["dispute_opened", `${side}_evidence_uploaded`]);
    expect(after.disputes).toEqual(before.disputes);
    expect(after.marketplaceListings).toEqual(before.marketplaceListings);
    expect(after.commissionRecords).toEqual(before.commissionRecords);
    expect(after.smsDeliveries).toEqual([]);
    expect(after.notifications).toHaveLength(1);
    expect(after.notifications[0]).toMatchObject({ title: "Trade evidence updated", userId: side === "buyer" ? "seller" : "buyer",
      relatedRequestId: "receipt-trade", actionHref: "/trade-room/receipt-trade", state: "unread", isRead: false });
    expect(after.notifications[0].whatsappChannelOnly).not.toBe(true);
    const bytes = (await database.query<{ content: Uint8Array }>("select content from alpha_exchange.evidence")).rows[0].content;
    expect(Buffer.from(bytes)).toEqual(png);
  });

  it("alerts the other participant once for each disputed evidence replacement, even after acknowledgement", async () => {
    await addOpenDispute();
    const replacement = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const ids = new Set<string>();
    const keys = new Set<string>();
    for (const bytes of [png, replacement, png]) {
      vi.mocked(publishRealtimeEvent).mockClear();
      expect((await upload("seller", bytes)).metrics.replayed).toBe(false);
      expect((await upload("seller", bytes)).metrics.replayed).toBe(true);
      const snapshot = await repository.loadSnapshot();
      const fresh = snapshot.notifications.filter(n => !n.isRead);
      expect(fresh).toHaveLength(1);
      expect(fresh[0]).toMatchObject({ userId: "buyer", relatedRequestId: "receipt-trade", state: "unread" });
      expect(snapshot.notifications).toHaveLength(ids.size + 1);
      expect(vi.mocked(publishRealtimeEvent).mock.calls.filter(([event]) => event.type === "notification.created")).toHaveLength(1);
      ids.add(fresh[0].id);
      keys.add(fresh[0].eventKey!);
      await markNotificationReadState({ userId: "buyer", notificationId: fresh[0].id, isRead: true });
    }
    expect(ids.size).toBe(3);
    expect(keys.size).toBe(3);
    expect(await status()).toBe("usdt_release_pending");
  });

  it("keeps disputed receipt retries idempotent, even after resolution, until an explicit seller action", async () => {
    await addOpenDispute();
    const first = await upload();
    const before = await repository.loadSnapshot();
    vi.mocked(publishRealtimeEvent).mockClear();
    const replay = await upload();
    expect(replay.metrics).toMatchObject({ replayed: true, autoAdvancedToUsdtSent: false });
    expect(replay.request.sellerEvidence?.id).toBe(first.request.sellerEvidence?.id);
    expect(await repository.loadSnapshot()).toEqual(before);
    expect(publishRealtimeEvent).not.toHaveBeenCalled();
    await expect(updatePurchaseRequestStatus({ requestId: "receipt-trade", actorUserId: "seller",
      actorRole: "approved_seller", nextStatus: "usdt_sent" })).rejects.toMatchObject({ code: "trade-disputed" });

    await resolveFixtureDispute();
    expect((await upload()).metrics).toMatchObject({ replayed: true, autoAdvancedToUsdtSent: false });
    expect(await status()).toBe("usdt_release_pending");
    await expect(updatePurchaseRequestStatus({ requestId: "receipt-trade", actorUserId: "seller",
      actorRole: "approved_seller", nextStatus: "usdt_sent" })).resolves.toMatchObject({ request: { status: "usdt_sent" } });
    expect(await status()).toBe("usdt_sent");
  });

  it("uses a dispute committed before the upload acquires its transaction", async () => {
    const begin = repository.beginTradeLifecycleTransaction.bind(repository);
    vi.spyOn(repository, "beginTradeLifecycleTransaction").mockImplementationOnce(async (...args) => {
      await addOpenDispute();
      return begin(...args);
    });
    const result = await upload();
    expect(result.metrics.autoAdvancedToUsdtSent).toBe(false);
    expect(await status()).toBe("usdt_release_pending");
    expect((await repository.loadSnapshot()).disputes[0].status).toBe("open");
  });

  it("rebases a fallback upload when a dispute opens after its read but before commit", async () => {
    vi.spyOn(repository, "beginTradeLifecycleTransaction").mockResolvedValue(null);
    const persist = repository.saveSnapshot.bind(repository);
    vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (snapshot, options) => {
      await addOpenDispute();
      return persist(snapshot, options);
    });
    vi.mocked(publishRealtimeEvent).mockClear();
    const result = await upload();
    expect(result.metrics).toMatchObject({ autoAdvancedToPaymentSent: false, autoAdvancedToUsdtSent: false });
    const after = await repository.loadSnapshot();
    expect(after.purchaseRequests[0].status).toBe("usdt_release_pending");
    expect(after.purchaseRequests[0].usdtSentAt).toBeUndefined();
    expect(after.purchaseRequests[0].timeline.map(entry => entry.type)).toEqual(["dispute_opened", "seller_evidence_uploaded"]);
    expect(after.disputes[0].status).toBe("open");
    expect(after.tradeEvidenceFiles).toHaveLength(1);
    expect(after.smsDeliveries).toEqual([]);
    expect(after.notifications.map(notice => notice.title)).toEqual(["Trade evidence updated"]);
    expect(vi.mocked(publishRealtimeEvent).mock.calls.filter(([event]) => event.type === "trade.status_changed")
      .every(([event]) => (event.payload as { status: string }).status === "usdt_release_pending")).toBe(true);
  });

  it("rechecks a resolved dispute before committing a stale fallback evidence decision", async () => {
    await addOpenDispute();
    vi.spyOn(repository, "beginTradeLifecycleTransaction").mockResolvedValue(null);
    const persist = repository.saveSnapshot.bind(repository);
    vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (snapshot, options) => {
      await resolveFixtureDispute();
      return persist(snapshot, options);
    });
    expect((await upload()).metrics.autoAdvancedToUsdtSent).toBe(true);
    const after = await repository.loadSnapshot();
    expect(after.purchaseRequests[0].status).toBe("usdt_sent");
    expect(after.disputes[0].status).toBe("resolved");
    expect(after.tradeEvidenceFiles).toHaveLength(1);
    expect(after.smsDeliveries).toHaveLength(1);
  });
});


describe("committed SMS dispatch diagnostic isolation", () => {
  async function prepareCashTrade() {
    const db = await repository.loadSnapshot();
    db.purchaseRequests[0].status = "payment_sent";
    db.purchaseRequests[0].paymentMethod = "Face-to-Face (Meet in Person)";
    db.marketplaceListings[0].paymentMethod = "Face-to-Face (Meet in Person)";
    db.marketplaceListings[0].paymentMethods = ["Face-to-Face (Meet in Person)"];
    await repository.saveSnapshot(db, { selectedTables: ["purchase_requests", "listings"] });
    invalidateAlphaExchangeStoreCache();
    vi.mocked(notificationPlatform.sendTwilioMessageWithRetry).mockClear();
    return repository.loadSnapshot();
  }
  const confirmFunds = () => updatePurchaseRequestStatus({ requestId: "receipt-trade", actorUserId: "seller",
    actorRole: "approved_seller", nextStatus: "funds_received" });

  it.each(["provider", "delivery_storage"] as const)("keeps a committed action acknowledged when %s and its diagnostic both fail", async failure => {
    const before = await prepareCashTrade();
    const send = vi.spyOn(notificationPlatform, "sendTwilioMessageWithRetry");
    if (failure === "provider") send.mockRejectedValue(new Error("Synthetic SMS provider failure"));
    else send.mockResolvedValue({ ok: true, sid: "synthetic-sms", status: "sent", attempts: 1 });
    const log = vi.spyOn(structuredLogging, "logEvent").mockImplementation((_level, entry) => {
      if (entry.event === "sms_delivery_dispatch") throw new Error("Synthetic SMS diagnostic failure");
    });
    let commits = 0;
    beforeQuery = sql => {
      if (sql === "commit" && ++commits === 2 && failure === "delivery_storage") throw new Error("Synthetic SMS status persistence failure");
    };
    let result: Awaited<ReturnType<typeof confirmFunds>> | undefined;
    let failureToCaller: unknown;
    try { result = await confirmFunds(); } catch (error) { failureToCaller = error; }
    beforeQuery = undefined;
    expect(await status()).toBe("funds_received");
    const after = await repository.loadSnapshot();
    expect(after.smsDeliveries).toHaveLength(1);
    expect(after.smsDeliveries![0]).toMatchObject({ status: "queued", retryCount: 0, eventType: "funds_received" });
    expect(after.commissionRecords).toEqual(before.commissionRecords);
    expect(after.marketplaceListings[0].availableAmount).toBe(before.marketplaceListings[0].availableAmount);
    expect(send).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("error", expect.objectContaining({ event: "sms_delivery_dispatch", reason: "post_commit_dispatch_failed" }));
    const retry = await confirmFunds();
    expect(retry.statusChanged).toBe(false);
    expect((await repository.loadSnapshot()).smsDeliveries).toEqual(after.smsDeliveries);
    expect(send).toHaveBeenCalledTimes(1);
    expect(failureToCaller).toBeUndefined();
    expect(result?.request.status).toBe("funds_received");
  });

  it("keeps canonical commit failures visible and sends no SMS before commit", async () => {
    const before = await prepareCashTrade();
    const send = vi.spyOn(notificationPlatform, "sendTwilioMessageWithRetry");
    beforeQuery = sql => { if (sql === "commit") throw new Error("Synthetic canonical funds confirmation rejection"); };
    await expect(confirmFunds()).rejects.toThrow("Synthetic canonical funds confirmation rejection");
    beforeQuery = undefined;
    expect(await status()).toBe("payment_sent");
    const after = await repository.loadSnapshot();
    expect(after.purchaseRequests).toEqual(before.purchaseRequests);
    expect(after.smsDeliveries).toEqual(before.smsDeliveries);
    expect(after.commissionRecords).toEqual(before.commissionRecords);
    expect(send).not.toHaveBeenCalled();
  });
});
