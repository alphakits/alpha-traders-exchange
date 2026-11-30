// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ pool: null as unknown }));
vi.mock("./postgres-runtime", () => ({ getRuntimePostgresPool: () => state.pool }));
import { getBrowserPushNotificationStates } from "./browser-push-state";
let db: PGlite;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
beforeEach(async () => {
  db = new PGlite();
  await db.exec(`create schema alpha_exchange;
    create table alpha_exchange.users(id text, payload jsonb);
    insert into alpha_exchange.users values('owner','{"notificationPreferences":{"browserPush":true,"inApp":true}}'),('other','{}');
    create table alpha_exchange.sessions(token_hash text, user_id text, created_at timestamptz, expires_at timestamptz);
    create table alpha_exchange.notifications(id text, user_id text, is_read boolean, payload jsonb);
    insert into alpha_exchange.notifications values
      ('read','owner',true,'{"title":"Trade update","category":"trade","createdAt":"2026-11-30T06:00:00Z","updatedAt":"2026-11-30T06:01:00Z","state":"read"}'),
      ('new','owner',false,'{"title":"Trade update","category":"trade","createdAt":"2026-11-30T06:02:00Z","state":"unread"}'),
      ('private','other',true,'{"title":"Trade update","category":"trade","createdAt":"2026-11-30T06:00:00Z","message":"PRIVATE"}'),
      ('deleted','owner',true,'{"title":"Trade update","category":"trade","createdAt":"2026-11-30T06:00:00Z","deletedAt":"2026-11-30T06:01:00Z"}');`);
  await db.query("insert into alpha_exchange.sessions values ($1,'owner','2026-11-30T05:59:00Z',now()+interval '1 day')", [digest("session")]);
  state.pool = { query: (sql: string, values: unknown[]) => db.query(sql, values) };
});
afterEach(async () => { state.pool = null; await db.close(); });

it("reads only the caller's committed states and returns no notification copy", async () => {
  const result = await getBrowserPushNotificationStates({ userId: "owner", sessionToken: "session", notificationIds: ["read", "new", "private", "deleted"] });
  expect(result).toEqual({ userId: "owner", sessionStartedAt: "2026-11-30T05:59:00.000Z", notifications: [
    { id: "read", userId: "owner", revision: "2026-11-30T06:01:00Z", isRead: true },
    { id: "new", userId: "owner", revision: "2026-11-30T06:02:00Z", isRead: false },
  ] });
  expect(JSON.stringify(result)).not.toContain("PRIVATE");
});
it("observes a newer unread revision immediately after an earlier read", async () => {
  await getBrowserPushNotificationStates({ userId: "owner", sessionToken: "session", notificationIds: ["read"] });
  await db.exec(`update alpha_exchange.notifications set is_read=false, payload=payload||'{"state":"unread","updatedAt":"2026-11-30T06:03:00Z"}' where id='read'`);
  expect((await getBrowserPushNotificationStates({ userId: "owner", sessionToken: "session", notificationIds: ["read"] }))?.notifications)
    .toEqual([{ id: "read", userId: "owner", revision: "2026-11-30T06:03:00Z", isRead: false }]);
});
it("rejects expired or cross-account sessions and never guesses a missing notification", async () => {
  expect(await getBrowserPushNotificationStates({ userId: "other", sessionToken: "session", notificationIds: ["private"] })).toBeNull();
  expect((await getBrowserPushNotificationStates({ userId: "owner", sessionToken: "session", notificationIds: ["missing"] }))?.notifications).toEqual([]);
  await db.exec("update alpha_exchange.sessions set expires_at=now()-interval '1 second'");
  expect(await getBrowserPushNotificationStates({ userId: "owner", sessionToken: "session", notificationIds: ["read"] })).toBeNull();
});

it("keeps read receipts available after notification preferences are disabled", async () => {
  await db.exec(`update alpha_exchange.users set payload='{"notificationPreferences":{"browserPush":false,"inApp":true}}' where id='owner'`);
  const result = await getBrowserPushNotificationStates({ userId: "owner", sessionToken: "session", notificationIds: ["read", "new"] });
  expect(result?.notifications).toEqual([
    { id: "read", userId: "owner", revision: "2026-11-30T06:01:00Z", isRead: true },
    { id: "new", userId: "owner", revision: "2026-11-30T06:02:00Z", isRead: false },
  ]);
});
