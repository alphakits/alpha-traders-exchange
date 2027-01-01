import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const sha = value => createHash("sha256").update(value).digest("hex");
const synthetic = /^audit-(seller-([0-9]|1[0-4])|buyer-([0-9]|1[0-4])-[0-3])$/;
const deviceToken = userId => `ExpoPushToken[simulated-${userId}]`;

// Use the actual session and registration paths. Only the provider is simulated.
export async function registerAuditDevices(users, repository, register) {
  assert.equal(new Set(users).size, 75);
  assert.equal(users.length, 75);
  assert(users.every(id => synthetic.test(id)));
  for (const userId of users) {
    const sessionToken = randomUUID();
    await repository.upsertAuthSession({ userId, token: sha(sessionToken),
      createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString() });
    const result = await register({ userId, sessionToken, installationId: `simulated-${userId}`,
      expoPushToken: deviceToken(userId), platform: "android", locale: "en", appVersion: "1.0.0" });
    assert(result.registered && result.id);
  }
  return users.length;
}

// Never delegate to a real transport, even on an unexpected URL or malformed body.
export function simulateAuditPush(url, init, record) {
  assert.equal(url, "https://exp.host/--/api/v2/push/send");
  assert.equal(init?.method, "POST");
  assert(!new Headers(init.headers).has("authorization"));
  const messages = JSON.parse(init.body);
  assert(Array.isArray(messages) && messages.length > 0 && messages.length <= 100);
  const data = messages.map(({ to, data: { userId, notificationId, notificationRevision } }) => {
    assert(synthetic.test(userId) && to === deviceToken(userId));
    assert(typeof notificationId === "string" && notificationId && typeof notificationRevision === "string" && notificationRevision);
    const id = `audit-${randomUUID()}`;
    record({ userId, key: `${notificationId}:${sha(notificationRevision).slice(0, 20)}`, ticket: id, at: Date.now() });
    return { status: "ok", id };
  });
  return Response.json({ data });
}

export async function checkAuditBindings(pool, users) {
  const { rows } = await pool.query(`
    select p.user_id, p.expo_push_token from alpha_exchange.mobile_push_subscriptions p
    join alpha_exchange.sessions s on s.token_hash = p.session_token_hash and s.user_id = p.user_id
    join alpha_exchange.users u on u.id = p.user_id
    where p.active and s.expires_at > now() and u.payload->>'disabled' is distinct from 'true'
      and u.payload->'notificationPreferences'->>'inApp' is distinct from 'false'`);
  assert.deepEqual(rows.map(row => row.user_id).sort(), [...users].sort());
  assert(rows.every(row => row.expo_push_token === deviceToken(row.user_id)));
  return rows.length;
}

// A killed worker can leave an unsent processing claim. A normal sweep excludes
// it for 30 s. Use the actual database clock and leave all timestamps untouched.
export async function inspectInterruptedClaims(pool, sends) {
  const { rows: [delay] } = await pool.query(`
    select greatest(0, ceil(extract(epoch from (max(updated_at) + interval '31 seconds' - now())) * 1000))::int as ms
    from alpha_exchange.mobile_push_deliveries where status in ('processing', 'failed')`);
  assert(Number.isInteger(delay.ms) && delay.ms >= 0 && delay.ms <= 32000);
  if (delay.ms) await new Promise(resolve => setTimeout(resolve, delay.ms));
  const pending = (await readAuditClaims(pool)).filter(row => row.status !== "sent");
  for (const row of pending) {
    assert(row.stale && row.ticket_id === null && row.attempt_count === 1, "Unexpected interrupted claim");
    assert(!sends.some(send => send.key === row.notification_id && send.userId === row.user_id),
      "Provider dispatch without durable confirmation: do not replay");
  }
  return pending;
}

export async function readAuditClaims(pool) {
  const { rows } = await pool.query(`
    select d.notification_id, d.subscription_id, d.ticket_id, d.attempt_count, d.status, d.last_error_code,
           d.updated_at < now() - interval '30 seconds' as stale, p.user_id,
           s.token_hash is null as missing_session, u.payload->>'disabled' = 'true' as disabled
    from alpha_exchange.mobile_push_deliveries d
    join alpha_exchange.mobile_push_subscriptions p on p.id=d.subscription_id
    join alpha_exchange.users u on u.id=p.user_id
    left join alpha_exchange.sessions s on s.token_hash=p.session_token_hash and s.user_id=p.user_id`);
  return rows;
}

export function verifyAuditDeliveries(sends, claims, timings, interrupted = [], revoked = {}) {
  const tickets = new Map(sends.map(send => [send.ticket, send]));
  const recipients = new Set(sends.map(send => send.userId));
  assert(recipients.size >= 60, "Expected deliveries for the 15 sellers and 45 accepted buyers");
  assert.equal(tickets.size, sends.length, "Duplicate ticket");
  assert.equal(new Set(sends.map(send => JSON.stringify([send.key, send.userId]))).size, sends.length, "Duplicate send");
  for (const send of sends) {
    const cutoff = revoked[send.userId]?.at;
    assert(cutoff === undefined || send.at < cutoff, "Sent to a revoked session or disabled account");
  }

  const identity = row => JSON.stringify([row.subscription_id, row.notification_id]);
  const pending = new Map(interrupted.map(row => [identity(row), row]));
  assert.equal(pending.size, interrupted.length);
  let suppressed = 0, reclaimed = 0;
  for (const claim of claims) {
    const prior = pending.get(identity(claim));
    if (prior) {
      pending.delete(identity(claim));
      assert(prior.attempt_count === 1 && prior.stale && prior.ticket_id === null && prior.user_id === claim.user_id);
      const reason = revoked[claim.user_id]?.reason;
      if (reason) {
        // Only the two explicit fixture mutations qualify, and only when the
        // old binding was demonstrably ineligible both before and after the sweep.
        assert(["missing_session", "disabled"].includes(reason) && prior[reason] === true && claim[reason] === true);
        assert(prior.status === "processing" || (prior.status === "failed" && prior.last_error_code === "EXPO_PUSH_REJECTED"));
        assert.deepEqual(claim, prior, "Ineligible claim was changed by recovery");
        assert(!sends.some(send => send.key === claim.notification_id && send.userId === claim.user_id),
          "Unexpected delivery of a suppressed notification");
        suppressed++;
        continue;
      }
      assert.equal(prior.status, "processing");
      assert(!prior.disabled && !prior.missing_session);
      reclaimed++;
    }
    const send = tickets.get(claim.ticket_id);
    assert(send && send.key === claim.notification_id && send.userId === claim.user_id, "Unmatched ticket or recipient");
    assert.equal(claim.attempt_count, prior ? 2 : 1);
    assert.equal(claim.status, "sent");
    tickets.delete(claim.ticket_id);
  }
  assert.equal(pending.size, 0, "Claim disappeared during recovery");
  assert.equal(tickets.size, 0, "Sent without matching persisted claim");
  assert.equal(claims.length, sends.length + suppressed);
  const overlap = operation => sends.filter(send => timings.some(row =>
    row.operation === operation && row.startedAt <= send.at && send.at <= row.finishedAt)).length;
  return { simulated: true, sends: sends.length, claims: claims.length, recipients: recipients.size,
    suppressed, reclaimed, duringStatusCommands: overlap("status"), duringUploads: overlap("evidence") };
}
