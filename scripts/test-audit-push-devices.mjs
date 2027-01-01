// Standalone checks: node --test scripts/test-audit-push-devices.mjs
// Measure each condition once, separately, on fresh disposable PostgreSQL databases.
// Set ALPHA_AUDIT_DATABASE_URL to the dedicated loopback alpha_exchange_ci URL.
// Start with the unmodified device-free gate, then switch to a NEW empty cluster.
//   node scripts/check-postgres-concurrency.mjs
//   node scripts/check-postgres-performance.mjs
//   # switch clusters, same schema name and settings, no concurrent workloads
//   node scripts/check-postgres-concurrency.mjs --with-push-devices
//   node scripts/check-postgres-performance.mjs test-results/postgres-concurrency-75-devices/results.json
// Require both processes in each pair to succeed. The timing gate alone cannot
// certify delivery. Keep both result folders and use a new checkout for a new run.
// No real Expo service, credentials, device receipt or production latency is tested.

import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { checkAuditBindings, registerAuditDevices, simulateAuditPush, verifyAuditDeliveries } from "./integration/audit-push-devices.mjs";

const users = Array.from({ length: 15 }, (_, i) =>
  [`audit-seller-${i}`, ...Array.from({ length: 4 }, (_, j) => `audit-buyer-${i}-${j}`)]).flat();
const token = id => `ExpoPushToken[simulated-${id}]`;
const url = "https://exp.host/--/api/v2/push/send";
const init = (userId, to = token(userId)) => ({ method: "POST",
  body: JSON.stringify([{ to, data: { userId, notificationId: "n1", notificationRevision: "2026-12-31T12:00:00Z" } }]) });

test("all 75 unique fixture identities must have registered and still have the correct active binding", async () => {
  const tokens = new Map();
  const repository = { async upsertAuthSession({ userId, token }) { tokens.set(userId, token); } };
  const rows = [];
  const register = async ({ userId, sessionToken, expoPushToken }) => {
    assert.equal(tokens.get(userId), createHash("sha256").update(sessionToken).digest("hex"));
    rows.push({ user_id: userId, expo_push_token: expoPushToken });
    return { registered: true, id: userId };
  };
  await assert.rejects(registerAuditDevices([...users.slice(1), users[1]], repository, register));
  await assert.rejects(registerAuditDevices([...users.slice(1), "audit-owner"], repository, register));
  assert.equal(await registerAuditDevices(users, repository, register), 75);
  const pool = { query: async () => ({ rows }) };
  assert.equal(await checkAuditBindings(pool, users), 75);
  rows[0].expo_push_token = rows[1].expo_push_token;
  await assert.rejects(checkAuditBindings(pool, users));
  rows.shift();
  await assert.rejects(checkAuditBindings(pool, users));
});

test("transport rejects unexpected URLs, credentials, wrong recipients and non-fixture tokens", () => {
  const user = users[0];
  const sends = [];
  const record = send => sends.push(send);
  assert.throws(() => simulateAuditPush(url + "?x", init(user), record));
  assert.throws(() => simulateAuditPush(url, { ...init(user), headers: { authorization: "forbidden" } }, record));
  assert.throws(() => simulateAuditPush(url, init(user, token(users[1])), record));
  assert.throws(() => simulateAuditPush(url, init("audit-owner"), record));
  assert.throws(() => simulateAuditPush(url, init(user, "ExpoPushToken[unknown]"), record));
  assert.equal(sends.length, 0);
});

test("claim matching requires unique revision, recipient, ticket, successful status and one attempt", async () => {
  const sends = [];
  for (const id of users) {
    const response = simulateAuditPush(url, init(id), send => sends.push(send));
    assert.deepEqual((await response.json()).data, [{ status: "ok", id: sends.at(-1).ticket }]);
  }
  const claims = sends.map(send => ({ notification_id: send.key, user_id: send.userId,
    ticket_id: send.ticket, attempt_count: 1, status: "sent" }));
  const windows = [{ operation: "status", startedAt: sends[0].at, finishedAt: sends.at(-1).at }];
  assert.equal(verifyAuditDeliveries(sends, claims, windows).duringStatusCommands, 75);
  for (const change of [{ ticket_id: null }, { status: "processing" }, { attempt_count: 2 },
    { user_id: users[1] }, { notification_id: "stale" }, { ticket_id: sends[1].ticket }]) {
    assert.throws(() => verifyAuditDeliveries(sends, [{ ...claims[0], ...change }, ...claims.slice(1)], windows));
  }
  assert.throws(() => verifyAuditDeliveries(sends, claims.slice(1), windows));
  assert.throws(() => verifyAuditDeliveries([...sends, { ...sends[0], ticket: "another" }], claims, windows));
  assert.throws(() => verifyAuditDeliveries([], [], windows));
});

test("interrupted claims distinguish a confirmed revocation from a recoverable unsent dispatch", async () => {
  const sends = users.map((userId, index) => ({ userId, ticket: `t-${index}`, key: "n1", at: 1 }));
  const claims = sends.map(send => ({ notification_id: send.key, user_id: send.userId,
    subscription_id: send.userId, ticket_id: send.ticket, attempt_count: 1, status: "sent" }));
  const revoked = { [users[0]]: { at: 3, reason: "missing_session" }, [users[1]]: { at: 3, reason: "disabled" } };
  const lost = { ...claims[0], notification_id: "n2", status: "processing", ticket_id: null, stale: true, missing_session: true };
  const blocked = { ...claims[1], notification_id: "n3", status: "failed", last_error_code: "EXPO_PUSH_REJECTED",
    ticket_id: null, stale: true, disabled: true };
  const interrupted = { ...claims[2], status: "processing", stale: true, ticket_id: null, missing_session: false };
  const recovered = claims.map((row, i) => i === 2 ? { ...row, attempt_count: 2 } : row);
  const pending = [lost, blocked, interrupted];
  const finalRows = [...recovered, lost, blocked];
  const report = verifyAuditDeliveries(sends, finalRows, [], pending, revoked);
  assert.equal(report.suppressed, 2);
  assert.equal(report.reclaimed, 1);
  assert.equal(report.sends, 75);
  assert.throws(() => verifyAuditDeliveries(sends, finalRows, [], pending, {}));
  assert.throws(() => verifyAuditDeliveries(sends, finalRows.slice(0, -1), [], pending, revoked));
  assert.throws(() => verifyAuditDeliveries(sends, [...recovered, { ...lost, missing_session: false }, blocked], [], pending, revoked));
  assert.throws(() => verifyAuditDeliveries(sends, [...recovered, { ...lost, attempt_count: 2 }, blocked], [], pending, revoked));
  assert.throws(() => verifyAuditDeliveries(sends, [...claims, lost, blocked], [], pending, revoked));
  assert.throws(() => verifyAuditDeliveries([{ ...sends[0], at: 4 }, ...sends.slice(1)], finalRows, [], pending, revoked));
  const { inspectInterruptedClaims } = await import("./integration/audit-push-devices.mjs");
  const pool = { query: async sql => ({ rows: sql.includes("as ms") ? [{ ms: 0 }] : pending }) };
  assert.deepEqual(await inspectInterruptedClaims(pool, []), pending);
  await assert.rejects(inspectInterruptedClaims(pool, sends), /without durable confirmation/);
});
