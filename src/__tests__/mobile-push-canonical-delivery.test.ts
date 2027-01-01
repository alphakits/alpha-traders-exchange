// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";
const state = vi.hoisted(() => ({ pool: null as unknown, after: vi.fn<(deliver: () => Promise<void>) => void>() }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => state.pool }));
vi.mock("next/server", () => ({ after: state.after }));
import { deliverMobilePushNotification, mobilePushDeliveryKey, registerMobilePushSubscription, runMobilePushDeliverySweep, scheduleMobilePushDelivery } from "@/lib/mobile-push";

describe("canonical push delivery under publication bursts", () => {
  let db: PGlite;
  let receiptGate: Promise<void> | undefined;
  let receiptFailure: Error | undefined;
  let afterClaim: (() => Promise<void>) | undefined;
  let clock = 0;
  const pool = Object.assign(new EventEmitter(), { waitingCount: 0, totalCount: 5, idleCount: 5 });
  let activeQueries = 0;
  let peakQueries = 0;
  const queries: string[] = [];
  const notification: AlphaExchangeNotification = { id: "notice", userId: "buyer", category: "trade",
    title: "Trade completed", message: "PRIVATE_BANK_DETAIL", isRead: false,
    relatedRequestId: "trade", createdAt: "2026-10-17T00:00:00.000Z" };
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create schema alpha_exchange;
      create table alpha_exchange.notifications (id text primary key, user_id text, is_read boolean, payload jsonb,
        category text default 'trade', created_at timestamptz default now());
      create table alpha_exchange.users (id text primary key, payload jsonb);
      create table alpha_exchange.purchase_requests (id text primary key, buyer_id text, seller_id text, payload jsonb);
      create table alpha_exchange.sessions (token_hash text primary key, user_id text, expires_at timestamptz, created_at timestamptz default now());`);
    const query = async (sql: string, args?: unknown[]) => {
      queries.push(sql);
      if (/select notification_id, subscription_id, ticket_id/.test(sql)) {
        if (receiptGate) await receiptGate;
        if (receiptFailure) {
          const error = receiptFailure;
          receiptFailure = undefined;
          throw error;
        }
      }
      peakQueries = Math.max(peakQueries, ++activeQueries);
      const result = await db.query(sql, args).finally(() => { activeQueries--; });
      if (sql.includes("insert into alpha_exchange.mobile_push_deliveries") && afterClaim) {
        const action = afterClaim; afterClaim = undefined; await action();
      }
      return { ...result, rowCount: result.affectedRows ?? result.rows.length };
    };
    state.pool = Object.assign(pool, { query, connect: async () => ({ query, release: () => undefined }) });
    // Warm-up writes the receipt cache timestamp too. Keep it on the same
    // monotonic clock as each case instead of switching backwards afterward.
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    await deliverMobilePushNotification(notification);
  });
  afterAll(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await db.close(); });
  beforeEach(async () => {
    clock += 2_000;
    pool.waitingCount = 0;
    pool.idleCount = pool.totalCount;
    peakQueries = 0;
    receiptGate = undefined;
    receiptFailure = undefined;
    afterClaim = undefined;
    await db.exec(`delete from alpha_exchange.purchase_requests; delete from alpha_exchange.mobile_push_deliveries; delete from alpha_exchange.mobile_push_subscriptions;
      delete from alpha_exchange.sessions; delete from alpha_exchange.notifications; delete from alpha_exchange.users;
      insert into alpha_exchange.users values ('buyer','{}'), ('other','{}');`);
    notification.createdAt = new Date(Date.now() - 60_000).toISOString();
    await db.query("insert into alpha_exchange.notifications (id,user_id,is_read,payload) values ($1,$2,false,$3)", [notification.id, notification.userId, JSON.stringify(notification)]);
    queries.length = 0;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [{ status: "ok", id: "synthetic-ticket" }] })));
  });
  async function subscribe(id: string, expires = "1 hour", active = true, userId = "buyer") {
    await db.query("insert into alpha_exchange.sessions values ($1,$2,now()+$3::interval,now()-interval '1 hour')", [id, userId, expires]);
    await db.query(`insert into alpha_exchange.mobile_push_subscriptions
      (id,user_id,session_token_hash,installation_id_hash,expo_push_token,platform,locale,app_version,active,created_at)
      values ($1,$2,$1,$1,$3,'ios','en','test',$4,now()-interval '1 hour')`, [id, userId, `ExpoPushToken[${id}abcdefghijk]`, active]);
  }
  async function publishFromColdProcess() {
    vi.resetModules();
    const { deliverMobilePushNotification } = await import("@/lib/mobile-push");
    await deliverMobilePushNotification(notification, { reconcileReceipts: false });
  }
  async function publishScheduled() {
    state.after.mockClear();
    const before = queries.length;
    scheduleMobilePushDelivery(notification);
    expect(queries).toHaveLength(before);
    expect(state.after).toHaveBeenCalledOnce();
    await state.after.mock.calls[0][0]();
  }

  it("avoids the full scheduled lookup for inactive recipients but still reconciles receipts", async () => {
    await subscribe("inactive", "1 hour", false);
    await subscribe("other-device", "1 hour", true, "other");
    await db.exec(`insert into alpha_exchange.mobile_push_deliveries
      (notification_id,subscription_id,status,ticket_id,updated_at)
      values ('prior','inactive','sent','prior-ticket',now()-interval '16 minutes')`);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: { "prior-ticket": { status: "ok" } } }));
    await publishScheduled();
    expect(queries.some(sql => sql.includes("from alpha_exchange.notifications notification"))).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await db.query("select status from alpha_exchange.mobile_push_deliveries")).rows).toEqual([{ status: "delivered" }]);

    await subscribe("current");
    await publishScheduled();
    await publishScheduled();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await db.query("select subscription_id from alpha_exchange.mobile_push_deliveries where status='sent'")).rows)
      .toEqual([{ subscription_id: "current" }]);
  });

  it("lets queued work drain before scheduled delivery and rechecks consent after the wait", async () => {
    await subscribe("device");
    pool.waitingCount = 3;
    pool.idleCount = 0;
    state.after.mockClear();
    scheduleMobilePushDelivery(notification);
    scheduleMobilePushDelivery(notification);
    const burst = Promise.all(state.after.mock.calls.map(([deliver]) => deliver()));
    await new Promise(resolve => setImmediate(resolve));
    expect(queries).toHaveLength(0);
    pool.waitingCount = 0;
    pool.idleCount = 3;
    pool.emit("release");
    await new Promise(resolve => setImmediate(resolve));
    expect(queries).toHaveLength(0);
    await db.exec("update alpha_exchange.notifications set is_read=true");
    pool.emit("release");
    pool.idleCount = pool.totalCount;
    await burst;
    expect(pool.listenerCount("release")).toBe(0);
    expect(queries.some(sql => sql.includes("from alpha_exchange.notifications notification"))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not starve a scheduled alert during sustained pool pressure", async () => {
    await subscribe("device");
    pool.waitingCount = 1;
    pool.idleCount = 0;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const delivery = publishScheduled();
      await vi.advanceTimersByTimeAsync(0);
      expect(queries).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(2_000);
      await delivery;
      expect(fetch).toHaveBeenCalledOnce();
      expect(pool.listenerCount("release")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds simultaneous ticket writes without losing a device in the batch", async () => {
    for (let i = 0; i < 8; i++) await subscribe(`device-${i}`);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      data: Array.from({ length: 8 }, (_, i) => ({ status: "ok", id: `ticket-${i}` })),
    }));
    await publishScheduled();
    expect(peakQueries).toBeLessThanOrEqual(2);
    expect(fetch).toHaveBeenCalledOnce();
    const sent = await db.query(`select count(distinct ticket_id)::int as tickets
      from alpha_exchange.mobile_push_deliveries where status='sent' and attempt_count=1`);
    expect(sent.rows).toEqual([{ tickets: 8 }]);
  });

  it("records a returned ticket ahead of fresh work queued during transport", async () => {
    await subscribe("device");
    const backlog: Promise<void>[] = [];
    vi.mocked(fetch).mockImplementationOnce(async () => {
      for (let i = 0; i < 12; i++) {
        backlog.push(deliverMobilePushNotification({ ...notification, id: `unrelated-${i}` }, { reconcileReceipts: false }));
      }
      return Response.json({ data: [{ status: "ok", id: "ticket" }] });
    });
    await publishScheduled();
    await Promise.all(backlog);
    const saved = queries.findIndex(sql => sql.includes("set status = 'sent'"));
    expect(saved).toBeGreaterThan(-1);
    expect(queries.slice(saved + 1).some(sql => sql.includes("from alpha_exchange.notifications notification"))).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rechecks the room read receipt between claim and Expo transport", async () => {
    await subscribe("device");
    const chat = { ...notification, reason: "trade_room_message", eventKey: "trade-message:one" };
    const message = { id: "one", senderUserId: "seller", readByUserIds: ["seller"] };
    await db.query("insert into alpha_exchange.purchase_requests values ('trade','buyer','seller',$1)", [JSON.stringify({ messages: [message] })]);
    await db.query("update alpha_exchange.notifications set payload=$1 where id=$2", [JSON.stringify(chat), chat.id]);
    afterClaim = async () => {
      message.readByUserIds.push("buyer");
      await db.query("update alpha_exchange.purchase_requests set payload=$1", [JSON.stringify({ messages: [message] })]);
    };
    await deliverMobilePushNotification(chat, { reconcileReceipts: false });
    expect(fetch).not.toHaveBeenCalled();
    expect((await runMobilePushDeliverySweep()).processed).toBe(0);
    expect((await db.query("select is_read from alpha_exchange.notifications where id=$1", [chat.id])).rows).toEqual([{ is_read: false }]);
  });

  it("starts delivery on an existing schema without taking DDL locks", async () => {
    await publishFromColdProcess();
    expect(queries.filter(sql => /^\s*(create|alter)\s/i.test(sql))).toEqual([]);
    expect(queries.some(sql => sql.includes("from alpha_exchange.notifications notification"))).toBe(true);
  });

  it("repairs an absent deliveries table and the legacy token-hash column on cold start", async () => {
    await db.exec("drop table alpha_exchange.mobile_push_deliveries");
    await publishFromColdProcess();
    await db.query("select notification_id, expo_push_token_hash from alpha_exchange.mobile_push_deliveries limit 0");
    await db.exec("alter table alpha_exchange.mobile_push_deliveries drop column expo_push_token_hash");
    await publishFromColdProcess();
    await db.query("select expo_push_token_hash from alpha_exchange.mobile_push_deliveries limit 0");
  });

  it("retries initialization after the application schema becomes available", async () => {
    vi.resetModules();
    const { deliverMobilePushNotification: publish } = await import("@/lib/mobile-push");
    await db.exec("alter schema alpha_exchange rename to offline_push_fixture");
    try {
      await expect(publish(notification, { reconcileReceipts: false })).rejects.toMatchObject({ code: "3F000" });
    } finally {
      await db.exec("alter schema offline_push_fixture rename to alpha_exchange");
    }
    await expect(publish(notification, { reconcileReceipts: false })).resolves.toBeUndefined();
  });

  it.each([
    "idx_alpha_exchange_mobile_push_user_active",
    "idx_alpha_exchange_mobile_push_session",
    "idx_alpha_exchange_mobile_push_receipts",
    "idx_alpha_exchange_mobile_push_recovery",
  ])("restores missing index %s before delivering", async index => {
    await db.exec(`drop index alpha_exchange.${index}`);
    await publishFromColdProcess();
    expect((await db.query("select $1::regclass::text as restored", [`alpha_exchange.${index}`])).rows)
      .toEqual([{ restored: `alpha_exchange.${index}` }]);
  });

  it("does not treat an index with the recovery name on another table as a ready schema", async () => {
    const index = "idx_alpha_exchange_mobile_push_recovery";
    await db.exec(`drop index alpha_exchange.${index};
      create index ${index} on alpha_exchange.sessions (user_id)`);
    try {
      await publishFromColdProcess();
      expect(queries.some(sql => sql.includes(`create index if not exists ${index} on alpha_exchange.notifications`))).toBe(true);
    } finally {
      await db.exec(`drop index alpha_exchange.${index}`);
      await publishFromColdProcess();
    }
  });

  const registration = {
    userId: "buyer", sessionToken: "mock-current-session-token", installationId: "test-device-installation-1",
    expoPushToken: "ExpoPushToken[abcdefghijklmno]", platform: "ios" as const, locale: "en" as const, appVersion: "1.0.0",
  };
  const sessionHash = (token: string) => createHash("sha256").update(token).digest("hex");
  async function registerSession(userId: string, token: string, expires = "1 hour") {
    await db.query("insert into alpha_exchange.sessions(token_hash,user_id,expires_at) values($1,$2,now()+$3::interval)", [sessionHash(token), userId, expires]);
  }

  async function backdateBinding(id: string) {
    await db.query("update alpha_exchange.mobile_push_subscriptions set created_at=now()-interval '1 hour' where id=$1", [id]);
    await db.query(`update alpha_exchange.sessions set created_at=now()-interval '2 hours'
      where token_hash=(select session_token_hash from alpha_exchange.mobile_push_subscriptions where id=$1)`, [id]);
  }

  it("registers and refreshes a device only for its live canonical session", async () => {
    await expect(registerMobilePushSubscription(registration)).rejects.toThrow("Authenticated session is no longer active.");
    await registerSession("buyer", registration.sessionToken);
    const first = await registerMobilePushSubscription(registration);
    const refreshed = await registerMobilePushSubscription({ ...registration, locale: "ar", expoPushToken: "ExpoPushToken[rotatedabcdefgh]" });
    expect(refreshed.id).toBe(first.id);
    expect((await db.query("select user_id,locale,active,expo_push_token from alpha_exchange.mobile_push_subscriptions")).rows)
      .toEqual([{ user_id: "buyer", locale: "ar", active: true, expo_push_token: "ExpoPushToken[rotatedabcdefgh]" }]);
  });

  it.each(["direct", "recovery", "scheduled"] as const)("starts %s delivery at registration and still sends a fresh revision once", async mode => {
    await registerSession("buyer", registration.sessionToken);
    await registerMobilePushSubscription(registration);
    const deliver = () => mode === "direct" ? deliverMobilePushNotification(notification)
      : mode === "scheduled" ? publishScheduled() : runMobilePushDeliverySweep();
    await deliver();
    expect(fetch).not.toHaveBeenCalled();
    expect((await db.query("select * from alpha_exchange.mobile_push_deliveries")).rows).toEqual([]);

    const revised = { ...notification, updatedAt: new Date(Date.now() + 10).toISOString() };
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(revised)]);
    await deliver();
    await deliver();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await db.query("select notification_id,status from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ notification_id: mobilePushDeliveryKey(revised), status: "sent" }]);
    expect((await db.query("select is_read from alpha_exchange.notifications")).rows).toEqual([{ is_read: false }]);
  });

  it.each(["direct", "recovery"] as const)("protects an already-rebound session immediately for %s delivery without another registration", async mode => {
    await subscribe("valid");
    await db.exec("update alpha_exchange.sessions set created_at=now()");
    const deliver = () => mode === "direct" ? deliverMobilePushNotification(notification) : runMobilePushDeliverySweep();
    await deliver();
    expect(fetch).not.toHaveBeenCalled();
    expect((await db.query("select * from alpha_exchange.mobile_push_deliveries")).rows).toEqual([]);
    const revised = { ...notification, updatedAt: new Date(Date.now() + 10).toISOString() };
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(revised)]);
    await deliver();
    await deliver();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await db.query("select notification_id from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ notification_id: mobilePushDeliveryKey(revised) }]);
  });

  it.each(["new session", "reactivation"] as const)("resets the delivery boundary after %s without replaying a failed old alert", async reason => {
    await registerSession("buyer", registration.sessionToken);
    const first = await registerMobilePushSubscription(registration);
    await backdateBinding(first.id);
    await db.query(`insert into alpha_exchange.mobile_push_deliveries(notification_id,subscription_id,status,updated_at)
      values($1,$2,'failed',now()-interval '1 minute')`, [mobilePushDeliveryKey(notification), first.id]);
    let next = registration;
    if (reason === "new session") {
      await registerSession("buyer", "mock-new-session");
      next = { ...registration, sessionToken: "mock-new-session" };
    } else {
      await db.query("update alpha_exchange.mobile_push_subscriptions set active=false where id=$1", [first.id]);
    }
    expect((await registerMobilePushSubscription(next)).id).toBe(first.id);
    expect((await db.query("select created_at > now()-interval '5 seconds' as rebound from alpha_exchange.mobile_push_subscriptions")).rows)
      .toEqual([{ rebound: true }]);
    await deliverMobilePushNotification(notification);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 0, failed: 0 });
    expect(fetch).not.toHaveBeenCalled();

    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify({
      ...notification, updatedAt: new Date(Date.now() + 10).toISOString(),
    })]);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 1, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("preserves same-session recovery on refresh (token rotated: %s)", async rotateToken => {
    await registerSession("buyer", registration.sessionToken);
    const first = await registerMobilePushSubscription(registration);
    await backdateBinding(first.id);
    const before = (await db.query("select created_at::text as bound from alpha_exchange.mobile_push_subscriptions")).rows;
    await db.query(`insert into alpha_exchange.mobile_push_deliveries(notification_id,subscription_id,status,updated_at)
      values($1,$2,'failed',now()-interval '1 minute')`, [mobilePushDeliveryKey(notification), first.id]);
    const refreshed = { ...registration, locale: "ar" as const,
      expoPushToken: rotateToken ? "ExpoPushToken[rotatedabcdefgh]" : registration.expoPushToken };
    await registerMobilePushSubscription(refreshed);
    expect((await db.query("select created_at::text as bound from alpha_exchange.mobile_push_subscriptions")).rows).toEqual(before);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 1, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))[0].to).toBe(refreshed.expoPushToken);
    expect((await db.query("select status,attempt_count from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ status: "sent", attempt_count: 2 }]);
  });

  it.each(["account", "installation"] as const)("resets an existing same-session subscription when the token returns from another %s", async source => {
    await registerSession("buyer", registration.sessionToken);
    const target = await registerMobilePushSubscription({ ...registration, expoPushToken: "ExpoPushToken[olderabcdefghijk]" });
    await backdateBinding(target.id);
    if (source === "account") await registerSession("other", "mock-other-session");
    await registerMobilePushSubscription({ ...registration,
      ...(source === "account" ? { userId: "other", sessionToken: "mock-other-session" }
        : { installationId: "test-device-installation-2" }) });
    expect((await registerMobilePushSubscription(registration)).id).toBe(target.id);
    expect((await db.query("select user_id,created_at > now()-interval '5 seconds' as rebound from alpha_exchange.mobile_push_subscriptions")).rows)
      .toEqual([{ user_id: "buyer", rebound: true }]);
    await deliverMobilePushNotification(notification);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 0, failed: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("cannot recover an old claim after the session changes between claim and send", async () => {
    await registerSession("buyer", registration.sessionToken);
    const first = await registerMobilePushSubscription(registration);
    await backdateBinding(first.id);
    await registerSession("buyer", "mock-rebound-session");
    afterClaim = async () => { await registerMobilePushSubscription({ ...registration, sessionToken: "mock-rebound-session" }); };
    await deliverMobilePushNotification(notification);
    await db.exec("update alpha_exchange.mobile_push_deliveries set updated_at=now()-interval '1 minute'");
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 0, failed: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("cannot retry or recover a prebinding alert after signing in during provider backoff", async () => {
    await registerSession("buyer", registration.sessionToken);
    const first = await registerMobilePushSubscription(registration);
    await backdateBinding(first.id);
    await registerSession("buyer", "mock-retry-session");
    vi.mocked(fetch).mockImplementationOnce(async () => {
      await registerMobilePushSubscription({ ...registration, sessionToken: "mock-retry-session" });
      return Response.json({}, { status: 503 });
    });
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(1);
    await db.exec("update alpha_exchange.mobile_push_deliveries set updated_at=now()-interval '1 minute'");
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 0, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("moves a shared physical token to the current account without retaining the previous delivery ownership", async () => {
    await registerSession("buyer", registration.sessionToken);
    const first = await registerMobilePushSubscription(registration);
    await db.query("insert into alpha_exchange.mobile_push_deliveries(notification_id,subscription_id,status) values('old',$1,'sent')", [first.id]);
    await registerSession("other", "mock-other-session");
    await registerMobilePushSubscription({ ...registration, userId: "other", sessionToken: "mock-other-session" });
    expect((await db.query("select user_id from alpha_exchange.mobile_push_subscriptions")).rows).toEqual([{ user_id: "other" }]);
    expect((await db.query("select * from alpha_exchange.mobile_push_deliveries")).rows).toEqual([]);
    await deliverMobilePushNotification(notification);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["expired", "wrong-account"])("rejects %s registration without changing the existing device owner", async scenario => {
    await registerSession("buyer", registration.sessionToken);
    await registerMobilePushSubscription(registration);
    await registerSession(scenario === "expired" ? "other" : "buyer", "mock-invalid-session", scenario === "expired" ? "-1 hour" : "1 hour");
    await expect(registerMobilePushSubscription({ ...registration, userId: "other", sessionToken: "mock-invalid-session" }))
      .rejects.toThrow("Authenticated session is no longer active.");
    expect((await db.query("select user_id from alpha_exchange.mobile_push_subscriptions")).rows).toEqual([{ user_id: "buyer" }]);
  });
  it("uses the persisted notification, unread badge and eligible session without leaking private copy", async () => {
    await subscribe("valid"); await subscribe("expired", "-1 hour"); await subscribe("disabled", "1 hour", false); await subscribe("other", "1 hour", true, "other");
    await db.query("insert into alpha_exchange.notifications (id,user_id,is_read,payload) values ('second','buyer',false,$1)", [JSON.stringify({ ...notification, id: "second" })]);
    await deliverMobilePushNotification({ ...notification, title: "Forged input title", relatedRequestId: "forged" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const messages = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ to: "ExpoPushToken[validabcdefghijk]", badge: 2 });
    expect(messages[0].data.url).toContain("/trade-room/trade");
    expect(JSON.stringify(messages)).not.toMatch(/PRIVATE_BANK_DETAIL|Forged input title|forged/);
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects cross-account, read and archived notifications", async () => {
    await subscribe("valid");
    await deliverMobilePushNotification({ ...notification, userId: "other" });
    for (const value of [{ isRead: true }, { state: "archived" }, { state: "read" }]) {
      await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify({ ...notification, ...value })]);
      await deliverMobilePushNotification(notification);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("sends only the canonical test notice to its eligible recipient without reconciling global receipts", async () => {
    await subscribe("valid"); await subscribe("other-device", "1 hour", true, "other");
    const testNotice: AlphaExchangeNotification = { ...notification, id: "push-test:11111111-1111-4111-8111-111111111111",
      category: "system", title: "Test notification", reason: "push_test", relatedRequestId: undefined, actionHref: "/en/notifications" };
    await db.query("insert into alpha_exchange.notifications (id,user_id,is_read,category,payload) values ($1,$2,false,'system',$3)", [testNotice.id, testNotice.userId, JSON.stringify(testNotice)]);
    await deliverMobilePushNotification(testNotice, { reconcileReceipts: false, providerMaxAttempts: 1 });
    await deliverMobilePushNotification(testNotice, { reconcileReceipts: false, providerMaxAttempts: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(queries.some(sql => sql.includes("select notification_id, subscription_id, ticket_id"))).toBe(false);
    const messages = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ to: "ExpoPushToken[validabcdefghijk]", title: "Test notification", data: { notificationId: testNotice.id, url: "https://www.alphatraders.co.il/en/notifications" } });
    expect(messages[0].data).not.toHaveProperty("reviewEligible");
    expect((await db.query("select notification_id from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ notification_id: mobilePushDeliveryKey(testNotice) }]);
  });
  it.each(["logout", "disabled", "inApp"])("does not bypass %s for a native test notice", async reason => {
    await subscribe("valid");
    const testNotice: AlphaExchangeNotification = { ...notification, category: "system", title: "Test notification", reason: "push_test" };
    await db.query("update alpha_exchange.notifications set category='system',payload=$1 where id=$2", [JSON.stringify(testNotice), testNotice.id]);
    if (reason === "logout") await db.exec("delete from alpha_exchange.sessions");
    if (reason === "disabled") await db.exec(`update alpha_exchange.users set payload='{"disabled":true}'`);
    if (reason === "inApp") await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"inApp":false}}'`);
    await deliverMobilePushNotification(testNotice, { reconcileReceipts: false, providerMaxAttempts: 1 });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("shares an empty receipt result across overlapping and sequential publications for one second", async () => {
    let release!: () => void;
    receiptGate = new Promise<void>(resolve => { release = resolve; });
    const burst = Promise.all(Array.from({ length: 20 }, () => deliverMobilePushNotification(notification)));
    await vi.waitFor(() => expect(queries.filter(q => q.includes("from alpha_exchange.notifications notification"))).toHaveLength(20));
    await vi.waitFor(() => expect(queries.filter(q => q.includes("select notification_id, subscription_id, ticket_id"))).toHaveLength(1));
    release(); await burst; receiptGate = undefined;
    expect(queries.filter(q => /^\s*select /i.test(q))).toHaveLength(21);
    expect(fetch).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) await deliverMobilePushNotification(notification);
    clock += 999;
    await deliverMobilePushNotification(notification);
    expect(queries.filter(q => q.includes("select notification_id, subscription_id, ticket_id"))).toHaveLength(1);
    clock += 1;
    await deliverMobilePushNotification(notification);
    expect(queries.filter(q => q.includes("select notification_id, subscription_id, ticket_id"))).toHaveLength(2);
  });
  it("retries receipt recovery after a failed shared scan", async () => {
    receiptFailure = new Error("synthetic database interruption");
    await expect(deliverMobilePushNotification(notification)).rejects.toThrow("synthetic database interruption");
    await expect(deliverMobilePushNotification(notification)).resolves.toBeUndefined();
    expect(queries.filter(q => q.includes("select notification_id, subscription_id, ticket_id"))).toHaveLength(2);
  });

  it("recovers newly eligible receipts and backs off missing receipts so newer tickets are not starved", async () => {
    await deliverMobilePushNotification(notification);
    await subscribe("receipt-only", "1 hour", false);
    await db.exec(`insert into alpha_exchange.mobile_push_deliveries
      (notification_id,subscription_id,status,ticket_id,updated_at)
      values ('old-notice','receipt-only','sent','old-ticket',now()-interval '16 minutes')`);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: {} }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: { "old-ticket": { status: "ok" } } }));
    clock += 999;
    await deliverMobilePushNotification(notification);
    expect(fetch).not.toHaveBeenCalled();
    clock += 1;
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await db.query("select status from alpha_exchange.mobile_push_deliveries")).rows).toEqual([{ status: "sent" }]);
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(1);
    await db.exec("update alpha_exchange.mobile_push_deliveries set receipt_checked_at=now()-interval '7 hours'");
    clock += 2_000;
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await db.query("select status from alpha_exchange.mobile_push_deliveries")).rows).toEqual([{ status: "delivered" }]);
  });
  it("recovers a committed notification with no publication exactly once across concurrent sweeps", async () => {
    await subscribe("valid");
    const sweeps = await Promise.all([runMobilePushDeliverySweep(), runMobilePushDeliverySweep()]);
    expect(sweeps).toEqual([{ processed: 1, failed: 0 }, { processed: 1, failed: 0 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 0, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("recovers a transient provider failure on a later sweep without requiring another publication", async () => {
    await subscribe("valid");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 503 }));
    await runMobilePushDeliverySweep();
    expect((await db.query("select status,attempt_count from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ status: "failed", attempt_count: 1 }]);
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
    await db.exec("update alpha_exchange.mobile_push_deliveries set updated_at=now()-interval '31 seconds'");
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await db.query("select status,attempt_count from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ status: "sent", attempt_count: 2 }]);
  });

  it("reclaims stale processing claims but stops after three delivery attempts", async () => {
    await subscribe("valid");
    await db.query(`insert into alpha_exchange.mobile_push_deliveries
      (notification_id,subscription_id,status,attempt_count,updated_at)
      values ($1,'valid','processing',1,now()-interval '31 seconds')`, [mobilePushDeliveryKey(notification)]);
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
    await db.exec("update alpha_exchange.mobile_push_deliveries set status='failed',attempt_count=3,updated_at=now()-interval '31 seconds'");
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("recovers a new revision of an old chat row, not a revision from before device registration", async () => {
    await subscribe("valid");
    const revised = { ...notification, title: "New trade room message", updatedAt: new Date().toISOString() };
    await db.query("update alpha_exchange.notifications set created_at=now()-interval '3 days',payload=$1", [JSON.stringify(revised)]);
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
    await db.exec("delete from alpha_exchange.mobile_push_deliveries; update alpha_exchange.mobile_push_subscriptions set created_at=now()+interval '1 minute'");
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not fan recovered history out to newer devices when another device is eligible", async () => {
    await subscribe("older");
    await subscribe("newer");
    await db.exec("update alpha_exchange.mobile_push_subscriptions set created_at=now()+interval '1 minute' where id='newer'");
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
    const messages = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(messages.map((message: { to: string }) => message.to)).toEqual(["ExpoPushToken[olderabcdefghijk]"]);
  });

  it("reaches the twenty-first device on the next bounded sweep without resending the first twenty", async () => {
    for (let index = 0; index < 21; index++) await subscribe(`device-${index}`);
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const messages = JSON.parse(String(init?.body)) as Array<{ to: string }>;
      return Response.json({ data: messages.map(message => ({ status: "ok", id: `ticket-${message.to}` })) });
    });
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 1, failed: 0 });
    const first = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as Array<{ to: string }>;
    expect(first).toHaveLength(20);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 1, failed: 0 });
    const second = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)) as Array<{ to: string }>;
    expect(second).toHaveLength(1);
    expect(new Set([...first, ...second].map(message => message.to)).size).toBe(21);
    expect((await db.query("select status,count(*)::int as count from alpha_exchange.mobile_push_deliveries group by status")).rows)
      .toEqual([{ status: "sent", count: 21 }]);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 0, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the claimed devices in preflight even if many newer registrations arrive", async () => {
    await subscribe("original");
    afterClaim = async () => {
      for (let index = 0; index < 21; index++) await subscribe(`new-device-${index}`);
    };
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(1);
    const messages = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(messages.map((message: { to: string }) => message.to)).toEqual(["ExpoPushToken[originalabcdefghijk]"]);
  });

  it("does not send a claimed batch if another worker already replaced its claim attempt", async () => {
    await subscribe("valid");
    afterClaim = async () => { await db.exec("update alpha_exchange.mobile_push_deliveries set attempt_count=2"); };
    await deliverMobilePushNotification(notification);
    expect(fetch).not.toHaveBeenCalled();
    expect((await db.query("select status,attempt_count from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ status: "processing", attempt_count: 2 }]);
  });

  it("bounds one recovery sweep to twelve notifications and drains the remainder later", async () => {
    await subscribe("valid");
    for (let index = 0; index < 13; index++) {
      const next = { ...notification, id: `notice-${index}` };
      await db.query("insert into alpha_exchange.notifications(id,user_id,is_read,payload) values($1,'buyer',false,$2)", [next.id, JSON.stringify(next)]);
    }
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 12, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(12);
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 2, failed: 0 });
    expect(fetch).toHaveBeenCalledTimes(14);
  });

  it("recovers new critical/high trade actions ahead of an older optional-listing backlog", async () => {
    await subscribe("valid");
    const urgent = { ...notification, priority: "critical", updatedAt: new Date().toISOString() };
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(urgent)]);
    const high = { ...notification, id: "high", priority: "high", updatedAt: new Date().toISOString() };
    await db.query("insert into alpha_exchange.notifications(id,user_id,is_read,payload) values('high','buyer',false,$1)", [JSON.stringify(high)]);
    for (let index = 0; index < 13; index++) {
      const next = { ...notification, id: `listing-${index}`, category: "listing", priority: "normal" };
      await db.query("insert into alpha_exchange.notifications(id,user_id,is_read,payload,category) values($1,'buyer',false,$2,'listing')", [next.id, JSON.stringify(next)]);
    }
    expect(await runMobilePushDeliverySweep()).toEqual({ processed: 12, failed: 0 });
    const first = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    const second = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body));
    expect(first[0].data.notificationId).toBe("notice");
    expect(second[0].data.notificationId).toBe("high");
  });

  it.each([
    "update alpha_exchange.notifications set payload=jsonb_set(payload,'{createdAt}',to_jsonb(to_char(now()-interval '25 hours','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')))",
    "update alpha_exchange.notifications set is_read=true",
    "update alpha_exchange.notifications set payload=payload || '{\"state\":\"archived\"}'::jsonb",
    "update alpha_exchange.users set payload='{\"disabled\":true}'",
    "delete from alpha_exchange.sessions",
    "update alpha_exchange.mobile_push_subscriptions set active=false",
    "update alpha_exchange.users set payload='{\"notificationPreferences\":{\"inApp\":false}}'; update alpha_exchange.notifications set category='listing',payload=payload || '{\"category\":\"listing\"}'::jsonb",
  ])("does not recover ineligible or stale work: %s", async sql => {
    await subscribe("valid");
    await db.exec(sql);
    await runMobilePushDeliverySweep();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["Seller replied to your review", "Review available", "Feedback required"])("applies optional consent to canonical legacy %s for direct and recovery delivery", async title => {
    await subscribe("valid");
    const legacy = { ...notification, title: ` ${title.toUpperCase()} ` };
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(legacy)]);
    await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"inApp":false}}'`);
    // The caller holds stale transactional copy; the persisted title wins.
    await deliverMobilePushNotification(notification);
    await runMobilePushDeliverySweep();
    expect(fetch).not.toHaveBeenCalled();
    expect((await db.query("select * from alpha_exchange.mobile_push_deliveries")).rows).toHaveLength(0);
    await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"inApp":true}}'`);
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps a dispute review decision transactional when optional in-app notices are disabled", async () => {
    await subscribe("valid");
    await db.query("update alpha_exchange.notifications set category='dispute',payload=$1", [JSON.stringify({ ...notification, category: "dispute", title: "Dispute review resolved" })]);
    await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"inApp":false}}'`);
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("retains critical transactional delivery when optional in-app notices are disabled", async () => {
    await subscribe("valid");
    await db.exec("update alpha_exchange.users set payload='{\"notificationPreferences\":{\"inApp\":false}}'");
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    "delete from alpha_exchange.sessions",
    "update alpha_exchange.mobile_push_subscriptions set expo_push_token='ExpoPushToken[replacement123]'",
    "update alpha_exchange.notifications set is_read=true",
    "update alpha_exchange.users set payload='{\"disabled\":true}'",
  ])("rechecks eligibility between claiming and sending: %s", async sql => {
    await subscribe("valid");
    afterClaim = async () => { await db.exec(sql); };
    await deliverMobilePushNotification(notification);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rechecks session revocation after a provider retry delay", async () => {
    await subscribe("valid");
    vi.mocked(fetch).mockImplementationOnce(async () => {
      await db.exec("delete from alpha_exchange.sessions");
      return Response.json({}, { status: 503 });
    });
    await deliverMobilePushNotification(notification);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not let an old send failure disable a refreshed device token", async () => {
    await subscribe("valid");
    vi.mocked(fetch).mockImplementationOnce(async () => {
      await db.exec("update alpha_exchange.mobile_push_subscriptions set expo_push_token='ExpoPushToken[replacement123]'");
      return Response.json({ data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] });
    });
    await deliverMobilePushNotification(notification);
    expect((await db.query("select active from alpha_exchange.mobile_push_subscriptions")).rows).toEqual([{ active: true }]);
  });

  it("does not let a delayed receipt disable a replacement token", async () => {
    await subscribe("valid");
    await deliverMobilePushNotification(notification);
    await db.exec(`update alpha_exchange.mobile_push_deliveries set updated_at=now()-interval '16 minutes';
      update alpha_exchange.mobile_push_subscriptions set expo_push_token='ExpoPushToken[replacement123]'`);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: { "synthetic-ticket": { status: "error", details: { error: "DeviceNotRegistered" } } } }));
    clock += 2_000;
    await runMobilePushDeliverySweep();
    expect((await db.query("select active from alpha_exchange.mobile_push_subscriptions")).rows).toEqual([{ active: true }]);
  });

  it("does deactivate the unchanged token when the provider reports it unregistered", async () => {
    await subscribe("valid");
    await deliverMobilePushNotification(notification);
    await db.exec("update alpha_exchange.mobile_push_deliveries set updated_at=now()-interval '16 minutes'");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: { "synthetic-ticket": { status: "error", details: { error: "DeviceNotRegistered" } } } }));
    clock += 2_000;
    await runMobilePushDeliverySweep();
    expect((await db.query("select active from alpha_exchange.mobile_push_subscriptions")).rows).toEqual([{ active: false }]);
  });

  it("does not overwrite a newer claim when an interrupted attempt finishes late", async () => {
    await subscribe("valid");
    vi.mocked(fetch).mockImplementationOnce(async () => {
      await db.exec("update alpha_exchange.mobile_push_deliveries set attempt_count=2,status='sent',ticket_id='newer-ticket'");
      return Response.json({ data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] });
    });
    await deliverMobilePushNotification(notification);
    expect((await db.query("select status,ticket_id from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ status: "sent", ticket_id: "newer-ticket" }]);
    expect((await db.query("select active from alpha_exchange.mobile_push_subscriptions")).rows).toEqual([{ active: true }]);
  });

  it("rotates a full missing-receipt batch so later tickets can be reconciled", async () => {
    await subscribe("valid", "1 hour", false);
    await db.exec(`insert into alpha_exchange.mobile_push_deliveries (notification_id,subscription_id,status,ticket_id,updated_at)
      select 'old-'||n,'valid','sent','ticket-'||n,now()-interval '20 minutes' from generate_series(1,100) n;
      insert into alpha_exchange.mobile_push_deliveries (notification_id,subscription_id,status,ticket_id,updated_at)
      values ('new','valid','sent','new-ticket',now()-interval '16 minutes')`);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: {} }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: { "new-ticket": { status: "ok" } } }));
    await runMobilePushDeliverySweep();
    await runMobilePushDeliverySweep();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))).toEqual({ ids: ["new-ticket"] });
    expect((await db.query("select status from alpha_exchange.mobile_push_deliveries where notification_id='new'")).rows)
      .toEqual([{ status: "delivered" }]);
  });

  it("records expired receipts without resending a possibly delivered notification", async () => {
    await subscribe("valid");
    await db.query(`insert into alpha_exchange.mobile_push_deliveries
      (notification_id,subscription_id,status,ticket_id,updated_at)
      values ($1,'valid','sent','expired-ticket',now()-interval '25 hours')`, [mobilePushDeliveryKey(notification)]);
    await runMobilePushDeliverySweep();
    await deliverMobilePushNotification(notification);
    expect(fetch).not.toHaveBeenCalled();
    expect((await db.query("select status,last_error_code from alpha_exchange.mobile_push_deliveries")).rows)
      .toEqual([{ status: "failed", last_error_code: "EXPO_RECEIPT_EXPIRED" }]);
  });
});
