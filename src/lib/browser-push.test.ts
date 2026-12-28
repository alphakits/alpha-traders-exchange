// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import webpush from "web-push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ pool: null as unknown }));
vi.mock("./postgres-runtime", () => ({ getRuntimePostgresPool: () => state.pool }));
import { browserPushCategoryEnabled, browserPushConfiguration, mayRotateBrowserPush, browserPushPayload, deliverBrowserPushNotification, drainBrowserPush, parseBrowserPushSubscription, pushHash, saveBrowserPush } from "./browser-push";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";
let db: PGlite;
const keys = webpush.generateVAPIDKeys();
const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/test-device", keys: { p256dh: keys.publicKey, auth: Buffer.alloc(16, 1).toString("base64url") } };
let send: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  db = new PGlite();
  await db.exec(`create schema alpha_exchange;
    create table alpha_exchange.users(id text primary key,payload jsonb);
    create table alpha_exchange.disputes(purchase_request_id text,status text);
    create table alpha_exchange.purchase_requests(id text primary key,buyer_id text,seller_id text,payload jsonb);
    create table alpha_exchange.sessions(token_hash text primary key,user_id text,expires_at timestamptz,created_at timestamptz not null default now());
    create table alpha_exchange.notifications(id text primary key,user_id text,is_read boolean,created_at timestamptz,payload jsonb);
    insert into alpha_exchange.users values('user','{"notificationPreferences":{"browserPush":true,"inApp":true}}');`);
  await db.query("insert into alpha_exchange.sessions(token_hash,user_id,expires_at) values($1,'user',now()+interval '1 day')", [pushHash("session")]);
  state.pool = { query: async (sql: string, args?: unknown[]) => {
    if (!args && sql.includes("create table")) { await db.exec(sql); return { rows: [], rowCount: 0 }; }
    const result = await db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } };
  vi.stubEnv("WEB_PUSH_ENABLED", "true"); vi.stubEnv("WEB_PUSH_VAPID_PUBLIC_KEY",keys.publicKey);
  vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY",keys.privateKey); vi.stubEnv("WEB_PUSH_VAPID_SUBJECT","https://www.alphatraders.co.il");
  send = vi.spyOn(webpush,"sendNotification").mockResolvedValue({statusCode:201,headers:{},body:""});
  await saveBrowserPush({ userId:"user",sessionToken:"session",subscription,locale:"ar" });
});
afterEach(async () => { await db.close(); vi.restoreAllMocks(); vi.unstubAllEnvs(); state.pool=null; });
async function notice(id="notice") {
  const payload = { id,userId:"user",category:"listing",title:"New listing",message:"private content",state:"unread",isRead:false,createdAt:new Date().toISOString(),relatedHref:"/usdt-exchange/requests/request-1" } as AlphaExchangeNotification;
  await db.query("insert into alpha_exchange.notifications values($1,'user',false,now(),$2)",[id,JSON.stringify(payload)]); return payload;
}
describe("browser push delivery", () => {
  it("targets exactly one committed notice and recipient without draining other work", async () => {
    await notice("selected"); await notice("unrelated");
    await db.exec(`insert into alpha_exchange.users values('other','{"notificationPreferences":{"browserPush":true,"inApp":true}}')`);
    await db.query("insert into alpha_exchange.sessions(token_hash,user_id,expires_at) values($1,'other',now()+interval '1 day')", [pushHash("other-session")]);
    await saveBrowserPush({ userId: "other", sessionToken: "other-session", subscription: { ...subscription, endpoint: `${subscription.endpoint}-other` }, locale: "en" });
    await db.query("insert into alpha_exchange.notifications values('other-notice','other',false,now(),$1)", [JSON.stringify({ ...await notice("template"), id: "other-notice", userId: "other" })]);
    expect(await deliverBrowserPushNotification({ userId: "other", notificationId: "selected" })).toEqual({ sent: 0 });
    expect(await deliverBrowserPushNotification({ userId: "user", notificationId: "selected" })).toEqual({ sent: 1 });
    expect(await deliverBrowserPushNotification({ userId: "user", notificationId: "selected" })).toEqual({ sent: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1]).tag).toBe("selected");
    expect((await db.query<{ delivery_key: string }>("select delivery_key from alpha_exchange.browser_push_deliveries")).rows)
      .toEqual([{ delivery_key: expect.stringMatching(/^selected:/) }]);
  });
  it.each([
    ["trade_room_message", "trade-message:one:owner", "trade-message:two"],
    ["trade_room_poke", "trade-poke:one", "trade-poke:two"],
  ])("keeps the inbox notice while suppressing a browser push for a %s already read in the room", async (reason, eventKey, nextKey) => {
    const chat = { ...await notice("chat"), reason, eventKey, relatedRequestId: "room" };
    await db.query("update alpha_exchange.notifications set payload=$1 where id='chat'", [JSON.stringify(chat)]);
    const message = { id: "one", senderUserId: "other", readByUserIds: ["user"] };
    await db.query("insert into alpha_exchange.purchase_requests values ('room','other','user',$1)", [JSON.stringify({ messages: [message] })]);
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect((await db.query("select is_read from alpha_exchange.notifications where id='chat'")).rows).toEqual([{ is_read: false }]);
    // A newer unread message in the same room remains eligible.
    chat.eventKey = nextKey;
    await db.query("update alpha_exchange.notifications set payload=$1 where id='chat'", [JSON.stringify(chat)]);
    await db.query("update alpha_exchange.purchase_requests set payload=$1", [JSON.stringify({ messages: [message,
      { id: "two", senderUserId: "other", readByUserIds: [] }] })]);
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
  });
  it("blocks unarchived action reminders only for the disputed room, leaving its chat eligible", async () => {
    await db.exec(`insert into alpha_exchange.disputes values ('paused','open'),('resolved','resolved');
      insert into alpha_exchange.purchase_requests values
        ('paused','other','user','{"messages":[{"id":"one","senderUserId":"other","readByUserIds":[]}]}'),
        ('resolved','other','user','{}'),('unrelated','other','user','{}')`);
    for (const id of ["paused", "resolved", "unrelated", "chat"]) {
      const payload = { ...await notice(id), category: "trade", relatedRequestId: id === "chat" ? "paused" : id,
        title: id === "chat" ? "New Trade Room message" : "Action Required on Your Trade",
        reason: id === "chat" ? "trade_room_message" : "automatic_trade_action_reminder",
        eventKey: id === "chat" ? "trade-message:one" : `trade-action:${id}:funds_received:stage:user:claim` };
      await db.query("update alpha_exchange.notifications set payload=$1 where id=$2", [JSON.stringify(payload), id]);
    }
    expect(await drainBrowserPush()).toEqual({ sent: 3 });
    expect(send.mock.calls.map((call: unknown[]) => JSON.parse(String(call[1])).notificationId).sort()).toEqual(["chat", "resolved", "unrelated"]);
    expect(await deliverBrowserPushNotification({ userId: "user", notificationId: "paused" })).toEqual({ sent: 0 });
    expect((await db.query("select count(*)::int as claims from alpha_exchange.browser_push_deliveries")).rows).toEqual([{ claims: 3 }]);
  });
  it("does not replay a manual unread revision but pushes the next coalesced message once", async () => {
    const saved = await notice("chat");
    const chat = { ...saved, category: "trade", reason: "trade_room_message", eventKey: "trade-message:one", relatedRequestId: "room" };
    const messages = ["one", "two"].map(id => ({ id, senderUserId: "other", readByUserIds: [] }));
    await db.query("insert into alpha_exchange.purchase_requests values ('room','other','user',$1)", [JSON.stringify({ messages })]);
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(chat)]);
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    const manualUnreadAt = new Date(Date.parse(saved.createdAt) + 1).toISOString();
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify({ ...chat, updatedAt: manualUnreadAt, manualUnreadAt })]);
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    const updatedAt = new Date(Date.parse(manualUnreadAt) + 1).toISOString();
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify({ ...chat, eventKey: "trade-message:two", updatedAt })]);
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(send.mock.calls[1][1])).toMatchObject({ notificationId: chat.id, notificationRevision: updatedAt });
  });
  it("rejects missing scope before touching storage or attempting global recovery", () => {
    const pool = state.pool as { query: (...args: unknown[]) => Promise<unknown> };
    const query = vi.spyOn(pool, "query");
    for (const input of [{ userId: "", notificationId: "notice" }, { userId: "user", notificationId: " " }, {}]) {
      expect(() => deliverBrowserPushNotification(input as { userId: string; notificationId: string })).toThrow("A user and notification are required");
    }
    expect(query).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it("does not join a pending global drain", async () => {
    await notice("selected");
    const pool = state.pool as { query: (sql: string, args?: unknown[]) => Promise<unknown> };
    const original = pool.query;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    pool.query = async (sql, args) => {
      if (sql.includes("limit 30") && args?.length === 1) { waiting = true; await gate; }
      return original(sql, args);
    };
    const global = drainBrowserPush();
    let targeted: Promise<{ sent: number }> | undefined;
    try {
      await vi.waitFor(() => expect(waiting).toBe(true));
      targeted = deliverBrowserPushNotification({ userId: "user", notificationId: "selected" });
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    } finally {
      release();
      await global;
    }
    expect(await targeted).toEqual({ sent: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(["logout", "preference", "revision", "recipient", "dispute"])("rechecks scoped delivery after a %s change while claiming", async reason => {
    await notice("selected");
    if (reason === "dispute") {
      await db.exec(`insert into alpha_exchange.purchase_requests values ('room','other','user','{}');
        update alpha_exchange.notifications set payload=payload||'{"category":"trade","reason":"automatic_trade_action_reminder","relatedRequestId":"room"}'::jsonb`);
    }
    const pool = state.pool as { query: (sql: string, args?: unknown[]) => Promise<unknown> };
    const original = pool.query;
    pool.query = async (sql, args) => {
      const result = await original(sql, args);
      if (sql.includes("insert into alpha_exchange.browser_push_deliveries")) {
        if (reason === "dispute") await db.exec("insert into alpha_exchange.disputes values ('room','open')");
        if (reason === "logout") await db.exec("delete from alpha_exchange.sessions");
        if (reason === "preference") await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":false}}'`);
        if (reason === "revision") await db.query("update alpha_exchange.notifications set payload=payload||$1::jsonb", [JSON.stringify({ updatedAt: new Date(Date.now() + 1000).toISOString() })]);
        if (reason === "recipient") await db.exec(`update alpha_exchange.notifications set payload=payload||'{"userId":"other"}'::jsonb`);
      }
      return result;
    };
    expect(await deliverBrowserPushNotification({ userId: "user", notificationId: "selected" })).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
  });
  it("keeps conflicting identities and read payloads out of the browser recovery limit", async () => {
    const current = await notice("valid");
    // All invalid rows would sort ahead of the valid legacy notice with no state field.
    await db.exec("update alpha_exchange.notifications set payload=payload-'state'");
    for (let i = 0; i < 30; i++) {
      const id = "bad-" + i;
      const conflict = [{ userId: "other" }, { id: "another-" + i }, { state: "read" }, { isRead: true }][i % 4];
      const payload = { ...current, id, priority: "high", ...conflict };
      await db.query("insert into alpha_exchange.notifications values($1,'user',false,now(),$2)", [id, JSON.stringify(payload)]);
    }
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ notificationId: current.id, userId: "user" });
    expect((await db.query("select * from alpha_exchange.browser_push_deliveries")).rows).toHaveLength(1);
  });
  it.each([{ userId: "other" }, { isRead: true }, { state: "read" }])("rechecks the global browser claim after a payload change %j", async change => {
    await notice();
    const pool = state.pool as { query: (sql: string, args?: unknown[]) => Promise<unknown> };
    const original = pool.query;
    pool.query = async (sql, args) => {
      const result = await original(sql, args);
      if (sql.includes("insert into alpha_exchange.browser_push_deliveries")) {
        await db.query("update alpha_exchange.notifications set payload=payload||$1::jsonb", [JSON.stringify(change)]);
      }
      return result;
    };
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect((await db.query("select status from alpha_exchange.browser_push_deliveries")).rows).toEqual([{ status: "skipped" }]);
  });
  it("sends a real committed notice once, using an internal Arabic destination and private copy", async () => {
    const n=await notice();
    expect((await drainBrowserPush()).sent).toBe(1);
    expect((await drainBrowserPush()).sent).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    const payload=JSON.parse(send.mock.calls[0][1]);
    expect(payload.url).toBe("/ar/usdt-exchange/requests/request-1");
    expect(JSON.stringify(payload)).not.toContain(n.message);
  });
  it.each(["logout","read","archived","disabled","preference","category"])("does not send after %s",async reason => {
    await notice();
    if(reason==="logout") await db.exec("delete from alpha_exchange.sessions");
    if(reason==="read") await db.exec("update alpha_exchange.notifications set is_read=true");
    if(reason==="archived") await db.exec(`update alpha_exchange.notifications set payload=payload||'{"state":"archived"}'::jsonb`);
    if(reason==="disabled") await db.exec(`update alpha_exchange.users set payload=payload||'{"disabled":true}'::jsonb`);
    if(reason==="preference") await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":false}}'`);
    if(reason==="category") await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":true,"browserPushListings":false}}'`);
    await drainBrowserPush(); expect(send).not.toHaveBeenCalled();
  });
  it("rechecks logout between provider calls",async () => {
    await notice("one");await notice("two");
    send.mockImplementationOnce(async()=>{ await db.exec("delete from alpha_exchange.sessions"); return {statusCode:201,headers:{},body:""}; });
    await drainBrowserPush(); expect(send).toHaveBeenCalledTimes(1);
  });
  it("invalidates expired subscriptions and does not resend them",async()=>{
    await notice();send.mockRejectedValueOnce({statusCode:410});await drainBrowserPush();
    expect((await db.query<{active:boolean}>("select active from alpha_exchange.browser_push_subscriptions")).rows[0].active).toBe(false);
    await drainBrowserPush();expect(send).toHaveBeenCalledTimes(1);
  });
  it("recovers a transient failure only after the retry delay",async()=>{
    await notice();send.mockRejectedValueOnce({statusCode:503});await drainBrowserPush();await drainBrowserPush();expect(send).toHaveBeenCalledTimes(1);
    await db.exec("update alpha_exchange.browser_push_deliveries set updated_at=now()-interval '3 minutes'");
    await drainBrowserPush();expect(send).toHaveBeenCalledTimes(2);
  });
  it.each([404, 410])("does not revive a provider-retired subscription during refresh after %s", async statusCode => {
    await notice();
    send.mockRejectedValueOnce({ statusCode });
    await drainBrowserPush();
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription, locale: "en" })).toBe(false);
    await notice("after-refresh");
    expect((await drainBrowserPush()).sent).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await db.query<{ active: boolean }>("select active from alpha_exchange.browser_push_subscriptions")).rows[0].active).toBe(false);
  });
  it("reactivates an expired endpoint only after subscription keys change", async () => {
    await notice();
    send.mockRejectedValueOnce({ statusCode: 410 });
    await drainBrowserPush();
    const replacement = { ...subscription, keys: { ...subscription.keys, auth: Buffer.alloc(16, 2).toString("base64url") } };
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: replacement, locale: "en" })).toBe(true);
    await notice("after-repair");
    expect((await drainBrowserPush()).sent).toBe(1);
    expect(send.mock.calls[1][0]).toEqual(replacement);
  });
  it.each(["reactivation", "session-transfer"])("starts a fresh delivery boundary on %s without deleting genuine unread history", async reason => {
    await db.exec("update alpha_exchange.sessions set created_at=now()-interval '2 hours'; update alpha_exchange.browser_push_subscriptions set created_at=now()-interval '2 hours'");
    if (reason === "reactivation") await db.exec("update alpha_exchange.browser_push_subscriptions set active=false,updated_at=now()-interval '1 hour'");
    else await db.query("insert into alpha_exchange.sessions(token_hash,user_id,expires_at,created_at) values($1,'user',now()+interval '1 day',now()-interval '1 hour')", [pushHash("existing-other-session")]);
    const old = await notice("before-reactivation");
    const oldRevision = new Date(Date.now() - 30 * 60_000).toISOString();
    await db.query("update alpha_exchange.notifications set created_at=$1::timestamptz,payload=payload||$2::jsonb where id=$3", [oldRevision, JSON.stringify({ createdAt: oldRevision }), old.id]);
    const replacement = reason === "reactivation"
      ? { ...subscription, keys: { ...subscription.keys, auth: Buffer.alloc(16, 2).toString("base64url") } } : subscription;
    expect(await saveBrowserPush({ userId: "user", sessionToken: reason === "reactivation" ? "session" : "existing-other-session", subscription: replacement, locale: "en" })).toBe(true);
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect((await db.query<{ is_read: boolean }>("select is_read from alpha_exchange.notifications where id=$1", [old.id])).rows).toEqual([{ is_read: false }]);
    await notice("after-reactivation");
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(JSON.parse(send.mock.calls[0][1]).notificationId).toBe("after-reactivation");
  });
  it("rechecks a reactivation during the delivery claim before sending to replacement keys", async () => {
    await db.exec("update alpha_exchange.sessions set created_at=now()-interval '2 hours'; update alpha_exchange.browser_push_subscriptions set created_at=now()-interval '2 hours'");
    await notice();
    const oldRevision = new Date(Date.now() - 30 * 60_000).toISOString();
    await db.query("update alpha_exchange.notifications set payload=payload||$1::jsonb", [JSON.stringify({ createdAt: oldRevision })]);
    const pool = state.pool as { query: (sql: string, args?: unknown[]) => Promise<unknown> };
    const original = pool.query;
    pool.query = async (sql, args) => {
      const result = await original(sql, args);
      if (sql.includes("insert into alpha_exchange.browser_push_deliveries")) {
        await db.exec("update alpha_exchange.browser_push_subscriptions set active=false");
        await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: {
          ...subscription, keys: { ...subscription.keys, auth: Buffer.alloc(16, 2).toString("base64url") },
        }, locale: "en" });
      }
      return result;
    };
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects expired registrations and external destinations",async()=>{
    await expect(saveBrowserPush({userId:"user",sessionToken:"expired",subscription,locale:"en"})).rejects.toThrow("Session ended");
    const n=await notice();expect(browserPushPayload({...n,relatedHref:"https://evil.example"},"en").url).toBe("/en/notifications");
  });
  it("does not advertise invalid/missing sender configuration",()=>{
    expect(browserPushConfiguration()).not.toBeNull();vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY","invalid");expect(browserPushConfiguration()).toBeNull();
  });
  it("does not advertise a mismatched sender key pair", () => {
    vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY", webpush.generateVAPIDKeys().privateKey);
    expect(browserPushConfiguration()).toBeNull();
  });
  it("respects semantic chat, feedback and admin preferences on trade-category notices", async () => {
    const n = await notice();
    const trade = { ...n, category: "trade" as const };
    expect(browserPushCategoryEnabled({ ...trade, title: "Owner message in Trade Room", reason: "trade_room_message" }, { browserPush: true, browserPushChatMessages: false })).toBe(false);
    expect(browserPushCategoryEnabled({ ...trade, title: "Review available" }, { browserPush: true, browserPushFeedback: false })).toBe(false);
    expect(browserPushCategoryEnabled({ ...trade, title: "Feedback required" }, { browserPush: true, browserPushFeedback: false })).toBe(false);
    expect(browserPushCategoryEnabled({ ...trade, actionHref: "/admin/alpha-exchange" }, { browserPush: true })).toBe(false);
    expect(browserPushCategoryEnabled({ ...trade, actionHref: "/ar/admin/alpha-exchange" }, { browserPush: true, browserPushAdminAlerts: true })).toBe(true);
  });
  it.each(["Seller replied to your review", "Review available", "Feedback required"])("applies feedback consent when recovering legacy %s", async title => {
    const legacy = { ...await notice(), category: "trade", title: ` ${title.toUpperCase()} `, relatedHref: "/trade-room/request-1" };
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(legacy)]);
    await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":true,"inApp":true,"browserPushFeedback":false,"browserPushTradeUpdates":true}}'`);
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
    await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":true,"inApp":true,"browserPushFeedback":true,"browserPushTradeUpdates":false}}'`);
    // Opted-out revisions stay skipped; another eligible legacy row must still
    // deliver under Feedback even when Trade updates is disabled.
    await db.query("insert into alpha_exchange.notifications values('enabled','user',false,now(),$1)", [JSON.stringify({ ...legacy, id: "enabled", createdAt: new Date().toISOString() })]);
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("keeps dispute review decisions under transaction consent rather than feedback", async () => {
    const dispute = { ...await notice(), category: "dispute", title: "Dispute review resolved", relatedHref: "/trade-room/request-1" };
    await db.query("update alpha_exchange.notifications set payload=$1", [JSON.stringify(dispute)]);
    await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":true,"inApp":true,"browserPushFeedback":false,"browserPushTradeUpdates":true}}'`);
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("coalesces overlapping drains without duplicate provider sends", async () => {
    await notice();
    await Promise.all(Array.from({ length: 8 }, () => drainBrowserPush()));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(["cancelled", "expired", "offer-22222222-2222-4222-8222-222222222222", "withdrawn-offer-22222222-2222-4222-8222-222222222222"])("uses transaction preferences for recipient-bound %s request updates", async event => {
    const demandId = "demand-11111111-1111-4111-8111-111111111111";
    const offerId = event.startsWith("withdrawn-") ? event.slice("withdrawn-".length) : event.startsWith("offer-") ? event : null;
    const n = { ...await notice(), id: `demand-notice:${demandId}:1:${event}:user`, relatedHref: `/usdt-exchange/requests/${demandId}${offerId ? `?offer=${offerId}` : ""}` };
    expect(browserPushCategoryEnabled(n, { browserPush: true, browserPushListings: false, browserPushTradeUpdates: true })).toBe(true);
    expect(browserPushCategoryEnabled(n, { browserPush: true, browserPushListings: true, browserPushTradeUpdates: false })).toBe(false);
    const broadcast = { ...n, id: `demand-notice:${demandId}:1:new:user`, relatedHref: `/usdt-exchange/requests/${demandId}` };
    expect(browserPushCategoryEnabled(broadcast, { browserPush: true, browserPushListings: false, browserPushTradeUpdates: true })).toBe(false);
    expect(browserPushCategoryEnabled(broadcast, { browserPush: true, browserPushListings: true, browserPushTradeUpdates: false })).toBe(true);
  });
  it("recovers abandoned processing but stops after three failed attempts", async () => {
    await notice(); send.mockRejectedValue({ statusCode: 503 });
    await drainBrowserPush();
    await db.exec("update alpha_exchange.browser_push_deliveries set status='processing',updated_at=now()-interval '3 minutes'");
    await drainBrowserPush();
    await db.exec("update alpha_exchange.browser_push_deliveries set updated_at=now()-interval '3 minutes'");
    await drainBrowserPush();
    await db.exec("update alpha_exchange.browser_push_deliveries set updated_at=now()-interval '3 minutes'");
    await drainBrowserPush();
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("does not replay notifications from before a device subscribed", async () => {
    await notice();
    await db.query("update alpha_exchange.notifications set created_at=now()-interval '1 hour',payload=jsonb_set(payload,'{createdAt}',$1::jsonb)", [JSON.stringify(new Date(Date.now() - 3600_000).toISOString())]);
    expect((await drainBrowserPush()).sent).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
  it("delivers new messages even when their reused notification row was created days ago", async () => {
    await notice();
    const old = new Date(Date.now() - 7 * 86400_000).toISOString();
    const updated = new Date().toISOString();
    await db.query("update alpha_exchange.notifications set created_at=$1::timestamptz,payload=payload||$2::jsonb", [old, JSON.stringify({ createdAt: old, updatedAt: updated, category: "trade", title: "New Trade Room message", reason: "trade_room_message", relatedRequestId: "request-1" })]);
    expect((await drainBrowserPush()).sent).toBe(1);
    expect(JSON.parse(send.mock.calls[0][1]).url).toBe("/ar/trade-room/request-1?action=open-trade#chat");
    expect((await drainBrowserPush()).sent).toBe(0);
  });
  it("does not disable replacement subscription keys after an old send expires", async () => {
    await notice();
    const replacement = { ...subscription, keys: { ...subscription.keys, auth: Buffer.alloc(16, 2).toString("base64url") } };
    send.mockImplementationOnce(async () => {
      await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: replacement, locale: "en" });
      throw { statusCode: 410 };
    });
    await drainBrowserPush();
    expect((await db.query<{ active: boolean }>("select active from alpha_exchange.browser_push_subscriptions")).rows[0].active).toBe(true);
  });
  it("rechecks category opt-out while the delivery batch is running", async () => {
    await notice("one"); await notice("two");
    send.mockImplementationOnce(async () => {
      await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":true,"browserPushListings":false}}'`);
      return { statusCode: 201, headers: {}, body: "" };
    });
    await drainBrowserPush(); expect(send).toHaveBeenCalledTimes(1);
  });
  it("uses high delivery urgency for critical buyer/seller actions", async () => {
    await notice();
    await db.exec(`update alpha_exchange.notifications set payload=payload||'{"priority":"critical"}'::jsonb`);
    await drainBrowserPush();
    expect(send.mock.calls[0][2]).toMatchObject({ urgency: "high" });
  });
  it("prioritizes a critical trade action ahead of a full older listing broadcast", async () => {
    for (let index = 0; index < 31; index++) await notice(`listing-${index}`);
    await notice("urgent-trade");
    await db.exec(`update alpha_exchange.notifications set payload=payload||'{"priority":"critical","category":"trade"}'::jsonb where id='urgent-trade'`);
    await drainBrowserPush();
    expect(send).toHaveBeenCalledTimes(30);
    expect(JSON.parse(send.mock.calls[0][1]).tag).toBe("urgent-trade");
  });
  it.each(["https://web.push.apple.com/Q/device", "https://wns2-bl2p.notify.windows.com/w/?token=example", "https://updates.push.services.mozilla.com/wpush/v2/device"])("accepts supported provider endpoint %s", endpoint => {
    expect(parseBrowserPushSubscription({ ...subscription, endpoint })).not.toBeNull();
  });
  it.each(["https://127.0.0.1/push","https://fcm.googleapis.com.evil.test/push","http://fcm.googleapis.com/push","https://name:pass@fcm.googleapis.com/push","https://fcm.googleapis.com:8443/push"])("blocks untrusted endpoint %s",endpoint=>{
    expect(parseBrowserPushSubscription({...subscription,endpoint})).toBeNull();
  });
});

describe("VAPID key rotation", () => {
  it("refuses renewal after the original device has been disabled, including a preference change after preparation",async()=>{
    vi.stubEnv("WEB_PUSH_VAPID_PREVIOUS_PUBLIC_KEY",webpush.generateVAPIDKeys().publicKey);
    const next={...subscription,endpoint:subscription.endpoint+"-rotated"};
    expect(await mayRotateBrowserPush("user",subscription)).toBe(true);
    await db.query("update alpha_exchange.browser_push_subscriptions set active=false where endpoint_hash=$1",[pushHash(subscription.endpoint)]);
    expect(await mayRotateBrowserPush("user",subscription)).toBe(false);
    expect(await saveBrowserPush({userId:"user",sessionToken:"session",subscription:next,locale:"en",previous:subscription,applicationServerKey:keys.publicKey})).toBe(false);
    expect((await db.query("select count(*)::int as count from alpha_exchange.browser_push_subscriptions")).rows).toEqual([{count:1}]);
  });
  it("keeps the old endpoint and receipts intact and sends only to the verified replacement", async () => {
    const previousKey = webpush.generateVAPIDKeys().publicKey;
    vi.stubEnv("WEB_PUSH_VAPID_PREVIOUS_PUBLIC_KEY", previousKey);
    const next = { ...subscription, endpoint: subscription.endpoint + "-rotated" };
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription, locale: "en", applicationServerKey: keys.publicKey })).toBe(false);
    expect(await mayRotateBrowserPush("user", subscription)).toBe(true);
    expect(await mayRotateBrowserPush("other", subscription)).toBe(false);
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: next, locale: "en", applicationServerKey: keys.publicKey, requireExisting: true })).toBe(false);
    await notice("before");
    expect(await drainBrowserPush()).toEqual({ sent: 0 });
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: next,
      locale: "en", applicationServerKey: keys.publicKey, previous: subscription })).toBe(true);
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: next,
      locale: "en", applicationServerKey: keys.publicKey, requireExisting: true })).toBe(true);
    await notice("after");
    expect(await deliverBrowserPushNotification({ userId: "user", notificationId: "after" })).toEqual({ sent: 1 });
    expect(await deliverBrowserPushNotification({ userId: "user", notificationId: "after" })).toEqual({ sent: 0 });
    expect(send.mock.calls.every((call: Parameters<typeof webpush.sendNotification>) => call[0].endpoint === next.endpoint)).toBe(true);
    expect((await db.query("select active from alpha_exchange.browser_push_subscriptions where endpoint_hash=$1",[pushHash(subscription.endpoint)])).rows).toEqual([{ active: true }]);
    const unknown = { ...subscription, endpoint: subscription.endpoint + "-unknown" };
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: { ...next, endpoint: next.endpoint+"-2" }, locale: "en", applicationServerKey: keys.publicKey, previous: unknown })).toBe(false);
    await db.query("update alpha_exchange.users set payload=jsonb_set(payload,'{notificationPreferences,browserPush}','false') where id='user'");
    expect(await mayRotateBrowserPush("user", subscription)).toBe(false);
    expect(await saveBrowserPush({ userId: "user", sessionToken: "session", subscription: next, locale: "en", applicationServerKey: keys.publicKey, previous: subscription })).toBe(false);
  });
});


describe("sign-in recovery boundary", () => {
  it("does not replay pre-login unread notices after rebinding the same endpoint to a new session", async () => {
    const older = new Date(Date.now() - 3600_000).toISOString();
    const login = new Date(Date.now() - 60_000).toISOString();
    await notice("old-notice");
    await db.query("update alpha_exchange.notifications set payload=payload||$1::jsonb where id='old-notice'", [JSON.stringify({ createdAt: older })]);
    await db.exec("update alpha_exchange.browser_push_subscriptions set created_at=now()-interval '2 hours'");
    await db.query("insert into alpha_exchange.sessions(token_hash,user_id,expires_at,created_at) values($1,'user',now()+interval '1 day',$2)", [pushHash("new-session"), login]);
    await saveBrowserPush({ userId: "user", sessionToken: "new-session", subscription, locale: "en", requireExisting: true });
    await notice("after-login");
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(JSON.parse(send.mock.calls[0][1]).notificationId).toBe("after-login");
    expect((await db.query<{is_read:boolean}>("select is_read from alpha_exchange.notifications where id='old-notice'")).rows[0].is_read).toBe(false);
  });
  it("preserves genuine pending messages during an ordinary same-session registration refresh", async () => {
    await notice("genuine");
    await saveBrowserPush({ userId: "user", sessionToken: "session", subscription, locale: "en", requireExisting: true });
    expect(await drainBrowserPush()).toEqual({ sent: 1 });
    expect(JSON.parse(send.mock.calls[0][1]).notificationId).toBe("genuine");
  });
  it("rechecks a new login after the delivery claim but before provider send", async () => {
    await notice("before-login");
    const pool = state.pool as { query: (sql: string, args?: unknown[]) => Promise<unknown> };
    const original = pool.query;
    pool.query = async (sql, args) => {
      const result = await original(sql, args);
      if (sql.includes("insert into alpha_exchange.browser_push_deliveries")) {
        await db.query("insert into alpha_exchange.sessions(token_hash,user_id,expires_at,created_at) values($1,'user',now()+interval '1 day',now()+interval '1 second')", [pushHash("new-session")]);
        await saveBrowserPush({ userId: "user", sessionToken: "new-session", subscription, locale: "en", requireExisting: true });
      }
      return result;
    };
    expect(await drainBrowserPush()).toEqual({ sent: 0 }); expect(send).not.toHaveBeenCalled();
  });
});

it("applies the current-session cutoff immediately to already-bound subscriptions after deploy", async () => {
  await notice("pre-login-unread");
  const older = new Date(Date.now() - 3600_000).toISOString();
  await db.query("update alpha_exchange.notifications set payload=payload||$1::jsonb", [JSON.stringify({ createdAt: older })]);
  await db.exec("update alpha_exchange.browser_push_subscriptions set created_at=now()-interval '2 days'");
  // No saveBrowserPush/re-registration call: this is the already-running state.
  expect(await drainBrowserPush()).toEqual({ sent: 0 });
  expect((await db.query<{is_read:boolean}>("select is_read from alpha_exchange.notifications")).rows[0].is_read).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
