// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pool: null as Pool | null, log: vi.fn() }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => mocks.pool }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.log }));
import { enqueueMarketplaceEmail, runMarketplaceEmailSweep, MARKETPLACE_EMAIL_OUTBOX_SCHEMA, type PreparedMarketplaceEmail } from "@/lib/marketplace-email-outbox";

let db: PGlite;
// PGlite supplies real PostgreSQL SQL semantics on one connection. Serialize
// checkouts so a transaction keeps its connection until COMMIT/ROLLBACK.
let tail = Promise.resolve();
async function lock() {
  const previous = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  return release;
}
async function query(sql: string, values?: unknown[]) {
  const result = sql === MARKETPLACE_EMAIL_OUTBOX_SCHEMA
    ? (await db.exec(sql)).at(-1)!
    : await db.query(sql, values);
  return { rows: result.rows, rowCount: result.affectedRows };
}
const pool = {
  async query(sql: string, values?: unknown[]) {
    const release = await lock();
    try { return await query(sql, values); } finally { release(); }
  },
  async connect() { return { query, release: await lock() }; },
} as unknown as Pool;

const email: PreparedMarketplaceEmail = {
  event: "listing_approved", recipientEmail: "buyer@example.com", idempotencyKey: "trade:one:buyer",
  body: JSON.stringify({ from: "Alpha <test@example.com>", to: ["buyer@example.com"], subject: "Accepted", html: "Original" }),
};
const sender = () => vi.fn().mockResolvedValue({ ok: true });
const openGate = () => db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() - interval '1 second'");
const rows = () => db.query<{ status: string; request_body: string | null; attempts: number; last_reason: string; recipient_email: string | null }>("select * from alpha_exchange.marketplace_email_outbox order by created_at");

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create schema alpha_exchange;
    create table alpha_exchange.users (id text primary key, email text not null, payload jsonb not null);
    create table alpha_exchange.purchase_requests (id text primary key, status text not null, buyer_id text, seller_id text, payload jsonb not null default '{}');
    create table alpha_exchange.disputes (purchase_request_id text not null, status text not null);
    create role email_client; grant usage on schema alpha_exchange to email_client;`);
}, 20_000);
beforeEach(async () => {
  vi.clearAllMocks(); mocks.pool = pool;
  await db.exec(MARKETPLACE_EMAIL_OUTBOX_SCHEMA);
  await db.exec(`truncate alpha_exchange.marketplace_email_outbox, alpha_exchange.users, alpha_exchange.purchase_requests, alpha_exchange.disputes;
    insert into alpha_exchange.users values ('buyer','buyer@example.com','{}');
    update alpha_exchange.marketplace_email_gate set available_at = now() - interval '1 second';`);
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(async () => { await db.close(); });

describe("durable marketplace email delivery", () => {
  it("recovers a frozen pending job when migrated tables and index have no gate singleton", async () => {
    const baseline = await readFile("supabase/migrations/20261017003000_runtime_table_baseline.sql", "utf8");
    const gateStart = baseline.indexOf('create table if not exists alpha_exchange."marketplace_email_gate"');
    const nextTable = baseline.indexOf('create table if not exists alpha_exchange."notification_analytics"');
    expect(gateStart).toBeGreaterThan(-1); expect(nextTable).toBeGreaterThan(gateStart);
    await db.exec("drop table alpha_exchange.marketplace_email_outbox, alpha_exchange.marketplace_email_gate");
    await db.exec(baseline.slice(gateStart, nextTable));
    expect((await db.query("select * from alpha_exchange.marketplace_email_gate")).rows).toHaveLength(0);
    expect((await db.query("select to_regclass('alpha_exchange.idx_marketplace_email_due') as ready")).rows[0]).toMatchObject({ ready: "alpha_exchange.idx_marketplace_email_due" });
    await db.query(`insert into alpha_exchange.marketplace_email_outbox
      (id,recipient_id,event,recipient_email,request_body,idempotency_key)
      values ('original-job','buyer',$1,$2,$3,$4)`, [email.event, email.recipientEmail, email.body, email.idempotencyKey]);
    mocks.pool = { query: pool.query.bind(pool), connect: pool.connect.bind(pool) } as Pool;
    const send = sender();
    expect(await enqueueMarketplaceEmail({ ...email, body: "must not replace the stored body" }, send)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledExactlyOnceWith(email);
    expect((await db.query("select id,status,attempts,idempotency_key,request_body from alpha_exchange.marketplace_email_outbox")).rows)
      .toEqual([{ id: "original-job", status: "sent", attempts: 1, idempotency_key: email.idempotencyKey, request_body: null }]);
    expect((await db.query("select singleton from alpha_exchange.marketplace_email_gate")).rows).toEqual([{ singleton: true }]);
  });

  it("preserves an existing future cooldown when a cold pool initializes", async () => {
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 hours'");
    const before = (await db.query("select available_at::text from alpha_exchange.marketplace_email_gate")).rows;
    mocks.pool = { query: pool.query.bind(pool), connect: pool.connect.bind(pool) } as Pool;
    const send = sender();
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: true, queued: true });
    expect(send).not.toHaveBeenCalled();
    expect((await db.query("select available_at::text from alpha_exchange.marketplace_email_gate")).rows).toEqual(before);
    expect((await rows()).rows[0]).toMatchObject({ status: "pending", attempts: 0, request_body: email.body });
  });

  it("seeds one gate across concurrent cold pools and sends a shared job once", async () => {
    await db.exec("delete from alpha_exchange.marketplace_email_gate");
    const send = sender();
    const results = await Promise.all(Array.from({ length: 4 }, () => {
      mocks.pool = { query: pool.query.bind(pool), connect: pool.connect.bind(pool) } as Pool;
      return enqueueMarketplaceEmail(email, send);
    }));
    expect(results.every(result => result?.ok)).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith(email);
    expect((await rows()).rows).toHaveLength(1);
    expect((await rows()).rows[0]).toMatchObject({ status: "sent", attempts: 1 });
    expect((await db.query("select singleton from alpha_exchange.marketplace_email_gate")).rows).toEqual([{ singleton: true }]);
  });

  it("the singleton migration is idempotent and preserves an existing cooldown and pending job", async () => {
    const migration = await readFile("supabase/migrations/20261025114000_marketplace_email_gate_seed.sql", "utf8");
    await db.exec("delete from alpha_exchange.marketplace_email_gate");
    await db.exec(migration);
    expect((await db.query("select singleton from alpha_exchange.marketplace_email_gate")).rows).toEqual([{ singleton: true }]);
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 hours'");
    await enqueueMarketplaceEmail(email, sender());
    const beforeGate = (await db.query("select * from alpha_exchange.marketplace_email_gate")).rows;
    const beforeJobs = (await rows()).rows;
    await db.exec(migration);
    expect((await db.query("select * from alpha_exchange.marketplace_email_gate")).rows).toEqual(beforeGate);
    expect((await rows()).rows).toEqual(beforeJobs);
  });

  it("refuses preview enqueue without consent or for a different mailbox before writing a job", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("ALPHA_EMAIL_STAGING_ALLOWLIST", "");
    const send = sender();
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: false, reason: "email_preview_not_configured" });
    vi.stubEnv("ALPHA_EMAIL_STAGING_ALLOWLIST", "someone-else@example.com");
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: false, reason: "email_delivery_terminal" });
    expect((await rows()).rows).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("rechecks the preview allowlist on recovery and suppresses a removed recipient", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("ALPHA_EMAIL_STAGING_ALLOWLIST", email.recipientEmail);
    const prepared = { ...email, body: JSON.stringify({ ...JSON.parse(email.body), subject: "[STAGING] Accepted" }) };
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    const send = sender();
    expect(await enqueueMarketplaceEmail(prepared, send)).toMatchObject({ ok: true, queued: true });
    vi.stubEnv("ALPHA_EMAIL_STAGING_ALLOWLIST", "someone-else@example.com");
    await openGate();
    expect(await runMarketplaceEmailSweep(send)).toMatchObject({ suppressed: 1, sent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect((await rows()).rows[0]).toMatchObject({ status: "suppressed", request_body: null, last_reason: "email_preview_recipient_blocked" });
  });

  it("keeps an ambiguous acceptance retryable with the frozen key and logs its eventual receipt", async () => {
    const send = sender().mockResolvedValueOnce({ ok: false, reason: "resend_invalid_response", providerStatus: 200, retryable: true })
      .mockResolvedValueOnce({ ok: true, providerReceiptId: "receipt-1" });
    await enqueueMarketplaceEmail(email, send);
    expect((await rows()).rows[0]).toMatchObject({ status: "pending", request_body: email.body });
    await db.exec("update alpha_exchange.marketplace_email_outbox set available_at = now() - interval '1 second'");
    await openGate();
    expect(await runMarketplaceEmailSweep(send)).toMatchObject({ sent: 1 });
    expect(send.mock.calls.map(call => call[0].idempotencyKey)).toEqual([email.idempotencyKey, email.idempotencyKey]);
    expect(mocks.log).toHaveBeenCalledWith("info", expect.objectContaining({ reason: "provider_accepted", metadata: expect.objectContaining({ providerReceiptId: "receipt-1" }) }));
  });

  it("persists before sending, deduplicates concurrent submissions and erases sent contents", async () => {
    const send = sender().mockImplementation(async () => {
      expect((await rows()).rows[0]).toMatchObject({ status: "processing", request_body: email.body, attempts: 1 });
      return { ok: true };
    });
    const results = await Promise.all(Array.from({ length: 6 }, () => enqueueMarketplaceEmail(email, send)));
    expect(results.every((result) => result?.ok)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await rows()).rows).toHaveLength(1);
    expect((await rows()).rows[0]).toMatchObject({ status: "sent", request_body: null, recipient_email: null });
  });

  it("preserves a throttled message and shared cooldown without waiting in the action", async () => {
    const send = sender().mockResolvedValue({ ok: false, reason: "resend_request_failed", providerStatus: 429, retryAfterMs: 120_000, retryable: true });
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: true, queued: true });
    expect((await rows()).rows[0]).toMatchObject({ status: "pending", request_body: email.body });
    const waits = await db.query<{ job: number; gate: number }>(`select
      extract(epoch from (job.available_at - now())) as job,
      extract(epoch from (gate.available_at - now())) as gate
      from alpha_exchange.marketplace_email_outbox job cross join alpha_exchange.marketplace_email_gate gate`);
    expect(Number(waits.rows[0].job)).toBeGreaterThan(119);
    expect(Number(waits.rows[0].gate)).toBeGreaterThan(119);
    await enqueueMarketplaceEmail({ ...email, idempotencyKey: "another-event" }, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("resumes the exact frozen request with the same key after a retry becomes due", async () => {
    const send = sender().mockResolvedValueOnce({ ok: false, reason: "resend_timeout", retryable: true });
    await enqueueMarketplaceEmail(email, send);
    await db.exec("update alpha_exchange.marketplace_email_outbox set available_at = now() - interval '1 second'");
    await openGate();
    await enqueueMarketplaceEmail({ ...email, body: "changed after deployment" }, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toEqual(email);
    expect((await rows()).rows[0].status).toBe("sent");
  });

  it("reclaims a crashed lease without changing the provider idempotency key", async () => {
    const send = sender().mockRejectedValueOnce(new Error("function interrupted"));
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: true });
    expect((await rows()).rows[0].status).toBe("processing");
    await db.exec("update alpha_exchange.marketplace_email_outbox set lease_until = now() - interval '1 second'");
    await openGate();
    await enqueueMarketplaceEmail(email, send);
    expect(send.mock.calls[1][0]).toEqual(email);
    expect((await rows()).rows[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("continues other deliveries after one interrupted attempt and retries its frozen message", async () => {
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    const second = { ...email, idempotencyKey: "trade:second:buyer", body: "second frozen message" };
    const send = sender().mockRejectedValueOnce(new Error("temporary private provider detail"));
    await enqueueMarketplaceEmail(email, send);
    await enqueueMarketplaceEmail(second, send);
    expect(send).not.toHaveBeenCalled();
    await openGate();
    expect(await runMarketplaceEmailSweep(send)).toMatchObject({ sent: 1, pending: 1, backlog: 1 });
    const interrupted = (await rows()).rows.find(row => row.status === "pending");
    expect(interrupted).toMatchObject({ request_body: email.body, attempts: 1,
      last_reason: "attempt_interrupted_retry_preserved" });
    expect(send.mock.calls.map(call => call[0])).toEqual([email, second]);
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("temporary private provider detail");
    await db.exec("update alpha_exchange.marketplace_email_outbox set available_at = now() - interval '1 second'");
    await openGate();
    expect(await runMarketplaceEmailSweep(send)).toMatchObject({ sent: 1, pending: 0, backlog: 0 });
    expect(send.mock.calls[2][0]).toEqual(email);
    expect((await rows()).rows.every(row => row.status === "sent" && row.request_body === null && row.recipient_email === null)).toBe(true);
  });

  it("fences an old worker result when a newer lease owns the job", async () => {
    const send = sender().mockImplementation(async () => {
      await db.exec("update alpha_exchange.marketplace_email_outbox set lease_token = 'new-worker'");
      return { ok: true };
    });
    await enqueueMarketplaceEmail(email, send);
    expect((await rows()).rows[0].status).toBe("processing");
  });

  it.each(["email_changed", "disabled", "deleted"])("does not send queued contents after the account is %s", async (change) => {
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    const send = sender();
    await enqueueMarketplaceEmail(email, send);
    if (change === "email_changed") await db.exec("update alpha_exchange.users set email = 'new@example.com'");
    if (change === "disabled") await db.exec(`update alpha_exchange.users set payload = '{"disabled":true}'`);
    if (change === "deleted") await db.exec("delete from alpha_exchange.users");
    await openGate();
    await runMarketplaceEmailSweep(send);
    expect(send).not.toHaveBeenCalled();
    if (change === "deleted") expect((await rows()).rows).toHaveLength(0);
    else expect((await rows()).rows[0]).toMatchObject({ status: "suppressed", request_body: null });
  });

  it("does not retry permanent provider rejections", async () => {
    const send = sender().mockResolvedValue({ ok: false, reason: "resend_request_failed", providerStatus: 422, retryable: false });
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: false });
    await openGate();
    await enqueueMarketplaceEmail(email, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await rows()).rows[0]).toMatchObject({ status: "failed", request_body: null });
  });

  it("parks exhausted quotas for later recovery instead of discarding the email", async () => {
    const send = sender().mockResolvedValue({ ok: false, reason: "resend_request_failed", providerStatus: 429, retryable: false, quotaExceeded: true });
    await enqueueMarketplaceEmail(email, send);
    expect((await rows()).rows[0]).toMatchObject({ status: "pending", request_body: email.body });
    expect((await runMarketplaceEmailSweep(send)).backlog).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("expires stale requests before the provider's deduplication window ends", async () => {
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    const send = sender();
    await enqueueMarketplaceEmail(email, send);
    await db.exec("update alpha_exchange.marketplace_email_outbox set expires_at = now() - interval '1 second'");
    const result = await runMarketplaceEmailSweep(send);
    expect(result.failed).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect((await rows()).rows[0]).toMatchObject({ status: "failed", request_body: null, last_reason: "retry_window_expired" });
  });

  it("sends due work from the scheduled sweep", async () => {
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    const send = sender();
    await enqueueMarketplaceEmail(email, send);
    await openGate();
    const result = await runMarketplaceEmailSweep(send);
    expect(result).toMatchObject({ sent: 1, backlog: 0 });
    expect(send).toHaveBeenCalledWith(email);
  });

  it("blocks client-role reads even if generic table privileges are granted", async () => {
    await db.exec("update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    await enqueueMarketplaceEmail(email, sender());
    await db.exec("grant select on alpha_exchange.marketplace_email_outbox to email_client; set role email_client");
    try { expect((await rows()).rows).toHaveLength(0); }
    finally { await db.exec("reset role"); }
  });

  it("does not bypass the queue when production storage is unavailable", async () => {
    vi.stubEnv("NODE_ENV", "production"); mocks.pool = null;
    const send = sender();
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: false, reason: "email_storage_unavailable" });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["new_buy_request", "pending", "seller", true],
    ["new_buy_request", "pending", "buyer", false],
    ["trade_accepted", "accepted", "buyer", true],
    ["trade_accepted", "accepted", "seller", false],
    ["trade_rejected", "declined", "buyer", true],
    ["trade_rejected", "declined", "seller", false],
    ["buyer_payment_sent", "payment_sent", "seller", true],
    ["buyer_payment_sent", "payment_sent", "buyer", false],
    ["seller_funds_received", "funds_received", "buyer", true],
    ["seller_funds_received", "funds_received", "seller", false],
    ["seller_usdt_release_started", "usdt_release_pending", "seller", false],
    ["seller_usdt_released", "usdt_sent", "seller", false],
    ["seller_usdt_released", "usdt_sent", "buyer", true],
    ["trade_cancelled", "cancelled", "other", false],
    ["trade_cancelled", "cancelled", "seller", true],
    ["trade_completed", "completed", "other", false],
    ["trade_completed", "completed", "buyer", true],
    ["trade_completed", "review_open", "seller", true],
    ["trade_accepted", "cancelled", "buyer", false],
  ] as const)("rechecks the current participant and stage for %s / %s / %s", async (event, status, recipientId, expected) => {
    await db.exec(`insert into alpha_exchange.users values ('seller','seller@example.com','{}'), ('other','other@example.com','{}')`);
    await db.query("insert into alpha_exchange.purchase_requests values ('room',$1,'buyer','seller',$2)",
      [status, JSON.stringify({ paymentMethod: "Bank Transfer" })]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event, recipientId, recipientEmail: recipientId + "@example.com",
      requestId: "room", requiredTradeStatuses: [status], idempotencyKey: `trade-lifecycle:room:${event}:${recipientId}` }, send);
    expect(send).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect((await rows()).rows[0].status).toBe(expected ? "sent" : "suppressed");
  });

  it.each(["trade_rejected", "trade_cancelled", "trade_accepted", "new_buy_request"])(
    "suppresses an unscoped legacy %s job", async event => {
      const send = sender();
      await enqueueMarketplaceEmail({ ...email, event }, send);
      expect(send).not.toHaveBeenCalled();
      expect((await rows()).rows[0].status).toBe("suppressed");
    });

  it.each([
    ["seller_funds_received", "funds_received", "seller", true],
    ["seller_funds_received", "funds_received", "buyer", false],
    ["seller_usdt_released", "usdt_sent", "seller", true],
  ] as const)("preserves in-person recipients for %s / %s / %s", async (event, status, recipientId, expected) => {
    await db.exec("insert into alpha_exchange.users values ('seller','seller@example.com','{}')");
    await db.query("insert into alpha_exchange.purchase_requests values ('room',$1,'buyer','seller',$2)",
      [status, JSON.stringify({ paymentMethod: "Face-to-Face", timeline: [{ type: "buyer_confirmed_funds" }] })]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event, recipientId, recipientEmail: recipientId + "@example.com",
      requestId: "room", requiredTradeStatuses: [status], idempotencyKey: `trade-lifecycle:room:${event}:${recipientId}` }, send);
    expect(send).toHaveBeenCalledTimes(expected ? 1 : 0);
  });

  it.each(["legacy", "prepared", "missing-kind", "wrong-room"])("checks a deferred ATM acceptance (%s)", async scenario => {
    await db.query("insert into alpha_exchange.purchase_requests values ('room','payment_sent','buyer','seller',$1)",
      [JSON.stringify({ paymentMethod: "Cardless ATM Withdrawal", sensitivePaymentKind: scenario === "missing-kind" ? null : "cardless_code" })]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_accepted", recipientId: "buyer", requestId: "room",
      requiredTradeStatuses: scenario === "legacy" ? ["accepted", "payment_sent"] : ["payment_sent"],
      idempotencyKey: `trade-lifecycle:${scenario === "wrong-room" ? "other" : "room"}:trade_accepted:buyer` }, send);
    expect(send).toHaveBeenCalledTimes(scenario === "prepared" ? 1 : 0);
  });

  it.each(["reported", "confirmed", "ordinary", "wrong-method", "disputed"])("rechecks a partial cash proposal (%s)", async scenario => {
    await db.exec(`update alpha_exchange.users set payload = '{"emailVerified":true}';
      insert into alpha_exchange.users values ('seller','seller@example.com','{"emailVerified":true}');`);
    if (scenario === "disputed") await db.exec("insert into alpha_exchange.disputes values ('room','open')");
    const status = scenario === "confirmed" ? "accepted" : "pending";
    const recipientId = status === "accepted" ? "seller" : "buyer";
    const termsProposal = { id: "proposal", status, kind: "amount_correction",
      partialDelivery: scenario === "ordinary" ? undefined : { reportedAgainst: "earlier" } };
    await db.query("insert into alpha_exchange.purchase_requests values ('room','funds_received','buyer','seller',$1)",
      [JSON.stringify({ termsProposal, paymentMethod: scenario === "wrong-method" ? "Bank Transfer" : "Face-to-Face" })]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_terms_updated", recipientId,
      recipientEmail: recipientId + "@example.com", requestId: "room",
      requiredTradeStatuses: ["funds_received", "usdt_release_pending", "usdt_sent"],
      idempotencyKey: `trade-terms:room:proposal:${status}:${recipientId}` }, send);
    expect(send).toHaveBeenCalledTimes(["reported", "confirmed"].includes(scenario) ? 1 : 0);
  });

  it.each([
    ["new_buy_request", "pending", "seller", "pending", "counter_offer", false],
    ["new_buy_request", "pending", "seller", "accepted", "amount_correction", false],
    ["trade_accepted", "accepted", "buyer", "pending", "amount_correction", false],
    ["trade_accepted", "accepted", "buyer", "withdrawn", "amount_correction", true],
    ["seller_funds_received", "funds_received", "seller", "pending", "partial", false],
    ["seller_funds_received", "funds_received", "seller", "accepted", "partial", false],
    ["seller_funds_received", "funds_received", "seller", "declined", "partial", false],
    ["seller_funds_received", "funds_received", "seller", "withdrawn", "partial", false],
    ["seller_funds_received", "funds_received", "seller", "accepted", "amount_correction", true],
  ] as const)("rechecks delayed %s instructions at the same stage %s for %s after %s %s", async (
    event, stage, recipientId, status, kind, expected,
  ) => {
    const recipientEmail = recipientId + "@example.com";
    const trade = { paymentMethod: "Face-to-Face (Meet in Person)", usdtAmount: "250",
      timeline: stage === "funds_received" ? [{ type: "buyer_confirmed_funds" }] : [] };
    await db.exec(`insert into alpha_exchange.users values ('seller','seller@example.com','{}');
      update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'`);
    await db.query("insert into alpha_exchange.purchase_requests values ('room',$1,'buyer','seller',$2)",
      [stage, JSON.stringify(trade)]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event, recipientId, recipientEmail, requestId: "room",
      body: JSON.stringify({ to: [recipientEmail] }), requiredTradeStatuses: [stage],
      idempotencyKey: `trade-lifecycle:room:${event}:${recipientId}` }, send);
    expect(send).not.toHaveBeenCalled();
    const termsProposal = { id: "proposal", status, kind: kind === "partial" ? "amount_correction" : kind,
      ...(kind === "partial" ? { partialDelivery: { originalUsdtAmount: "250", reportedAgainst: "earlier" } } : {}) };
    await db.query("update alpha_exchange.purchase_requests set payload = $1 where id = 'room'",
      [JSON.stringify({ ...trade, termsProposal, usdtAmount: status === "accepted" ? "200" : "250" })]);
    await openGate();
    await runMarketplaceEmailSweep(send);
    expect(send).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect((await rows()).rows[0]).toMatchObject({ status: expected ? "sent" : "suppressed", request_body: null });
  });

  it.each([
    ["seller_funds_received", "funds_received", "room", "open", false],
    ["seller_funds_received", "funds_received", "room", "resolved", true],
    ["seller_funds_received", "funds_received", "other", "open", true],
    ["trade_completed", "completed", "room", "open", true],
  ] as const)("rechecks %s at %s on retry with a dispute on %s (%s)", async (event, stage, requestId, status, expected) => {
    await db.exec("insert into alpha_exchange.users values ('seller','seller@example.com','{}')");
    await db.query("insert into alpha_exchange.purchase_requests values ('room',$1,'buyer','seller',$2)",
      [stage, JSON.stringify({ paymentMethod: "Face-to-Face", timeline: [{ type: "buyer_confirmed_funds" }] })]);
    const send = sender().mockResolvedValueOnce({ ok: false, reason: "temporary", retryable: true });
    await enqueueMarketplaceEmail({ ...email, event, recipientId: "seller", recipientEmail: "seller@example.com",
      body: JSON.stringify({ to: ["seller@example.com"] }), requestId: "room", requiredTradeStatuses: [stage],
      idempotencyKey: `trade-lifecycle:room:${event}:seller` }, send);
    expect(send).toHaveBeenCalledTimes(1);
    await db.query("insert into alpha_exchange.disputes values ($1,$2)", [requestId, status]);
    await db.exec("update alpha_exchange.marketplace_email_outbox set available_at=now()");
    await openGate();
    await runMarketplaceEmailSweep(send);
    expect(send).toHaveBeenCalledTimes(expected ? 2 : 1);
    expect((await rows()).rows[0]).toMatchObject({ status: expected ? "sent" : "suppressed", request_body: null });
  });

  it("suppresses a delayed action email after the trade advances", async () => {
    await db.exec("insert into alpha_exchange.purchase_requests(id,status,buyer_id,seller_id) values ('trade-one', 'accepted','buyer','seller'); update alpha_exchange.marketplace_email_gate set available_at = now() + interval '2 minutes'");
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_accepted", recipientId: "buyer", idempotencyKey: "trade-lifecycle:trade-one:trade_accepted:buyer", requestId: "trade-one", requiredTradeStatuses: ["accepted"] }, send);
    await db.exec("update alpha_exchange.purchase_requests set status = 'completed'");
    await openGate();
    expect((await runMarketplaceEmailSweep(send)).suppressed).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["unread", "read", "missing", "outgoing", "other-room", "unrelated-sender", "retry-read"] as const)(
    "revalidates the exact room reminder before email (%s)", async scenario => {
      const poke = { id: "poke-1", kind: "system", purchaseRequestId: scenario === "other-room" ? "room-2" : "room",
        senderUserId: scenario === "outgoing" ? "buyer" : scenario === "unrelated-sender" ? "stranger" : "seller",
        readByUserIds: scenario === "read" ? ["buyer"] : [] };
      const messages = scenario === "missing" ? [] : [poke];
      await db.query("insert into alpha_exchange.purchase_requests values ('room','accepted','buyer','seller',$1)",
        [JSON.stringify({ messages })]);
      const send = sender();
      if (scenario === "retry-read") send.mockResolvedValueOnce({ ok: false, reason: "temporary", retryable: true });
      await enqueueMarketplaceEmail({ ...email, event: "trade_room_poke", requestId: "room", requiredTradeStatuses: ["accepted"],
        recipientId: "buyer", idempotencyKey: "trade-room-poke:poke-1:buyer" }, send);
      if (scenario === "retry-read") {
        expect((await rows()).rows[0].status).toBe("pending");
        poke.readByUserIds.push("buyer");
        await db.query("update alpha_exchange.purchase_requests set payload=$1", [JSON.stringify({ messages })]);
        await db.exec("update alpha_exchange.marketplace_email_outbox set available_at=now()");
        await openGate();
        await runMarketplaceEmailSweep(send);
      }
      expect(send).toHaveBeenCalledTimes(["unread", "retry-read"].includes(scenario) ? 1 : 0);
      expect((await rows()).rows[0].status).toBe(scenario === "unread" ? "sent" : "suppressed");
    });

  it("suppresses a frozen completion receipt when the trade is corrected before a retry", async () => {
    await db.exec("insert into alpha_exchange.purchase_requests values ('room','completed','buyer','seller','{}')");
    const send = sender().mockResolvedValueOnce({ ok: false, reason: "temporary", retryable: true });
    await enqueueMarketplaceEmail({ ...email, event: "trade_completed", requestId: "room", requiredTradeStatuses: ["completed"],
      recipientId: "buyer", idempotencyKey: "trade-lifecycle:room:trade_completed:buyer" }, send);
    expect((await rows()).rows[0].status).toBe("pending");
    await db.exec(`update alpha_exchange.purchase_requests set payload='{"completedTradeCorrectionId":"corrected"}';
      update alpha_exchange.marketplace_email_outbox set available_at=now()`);
    await openGate();
    expect((await runMarketplaceEmailSweep(send)).suppressed).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await rows()).rows[0].request_body).toBeNull();
  });

  it("does not revive a read chat email for a confidential withdrawal update", async () => {
    const createdAt = new Date().toISOString();
    const messages = [
      { id: "chat", purchaseRequestId: "room", kind: "user", senderUserId: "buyer", readByUserIds: ["buyer", "seller"], createdAt },
      { id: "code", purchaseRequestId: "room", kind: "user", senderUserId: "buyer", readByUserIds: ["buyer"],
        credentialKind: "cardless_code", confidential: true, createdAt },
    ];
    await db.exec("insert into alpha_exchange.users values ('seller','seller@example.com','{}')");
    await db.query("insert into alpha_exchange.purchase_requests values ('room','payment_sent','buyer','seller',$1)",
      [JSON.stringify({ messages })]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_room_message", requestId: "room", requiredTradeStatuses: ["payment_sent"],
      recipientId: "seller", recipientEmail: "seller@example.com", idempotencyKey: "trade-room-message:chat:seller",
      body: JSON.stringify({ to: ["seller@example.com"] }) }, send);
    await db.exec("update alpha_exchange.marketplace_email_outbox set available_at = now() - interval '1 second'");
    expect((await runMarketplaceEmailSweep(send)).suppressed).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["read", "unread", "disputed", "other-message-read", "newer-unread", "newer-own", "newer-system-only", "newer-other-room", "later-burst", "not-participant", "missing-message", "retry-read"] as const)(
    "rechecks the exact chat message and recipient after the quiet period (%s)", async scenario => {
      const stage = scenario === "disputed" ? "payment_sent" : "accepted";
      const job = { ...email, event: "trade_room_message", requestId: "room", requiredTradeStatuses: [stage],
        recipientId: "buyer", idempotencyKey: "trade-room-message:message-1:buyer" };
      const messages = [
        { id: "message-1", senderUserId: "seller", readByUserIds: ["seller"], createdAt: new Date().toISOString() },
        { id: "message-2", senderUserId: "seller", readByUserIds: ["seller", "buyer"], createdAt: new Date().toISOString() },
      ];
      await db.query("insert into alpha_exchange.purchase_requests values ('room',$1,$2,'seller',$3)",
        [stage, scenario === "not-participant" ? "other" : "buyer", JSON.stringify({ messages })]);
      if (scenario === "disputed") await db.exec("insert into alpha_exchange.disputes values ('room','open')");
      const send = sender();
      if (scenario === "retry-read") send.mockResolvedValueOnce({ ok: false, reason: "temporary", retryable: true });
      await enqueueMarketplaceEmail(job, send);
      expect(send).not.toHaveBeenCalled();
      expect((await db.query("select available_at >= created_at + interval '120 seconds' as delayed from alpha_exchange.marketplace_email_outbox")).rows)
        .toEqual([{ delayed: true }]);
      const makeDue = () => db.exec("update alpha_exchange.marketplace_email_outbox set available_at = now() - interval '1 second'");
      if (scenario === "retry-read") {
        await makeDue();
        await runMarketplaceEmailSweep(send);
        expect(send).toHaveBeenCalledTimes(1);
        await openGate();
      }
      if (scenario === "missing-message") messages.shift();
      if (["read", "retry-read", "newer-unread", "newer-own", "newer-system-only", "newer-other-room", "later-burst"].includes(scenario)) messages[0].readByUserIds.push("buyer");
      if (scenario.startsWith("newer-") || scenario === "later-burst") {
        messages[1].createdAt = new Date(Date.now() + (scenario === "later-burst" ? 125_000 : 115_000)).toISOString();
        messages[1].senderUserId = scenario === "newer-own" ? "buyer" : "seller";
        messages[1].readByUserIds = [];
        if (scenario === "newer-system-only") Object.assign(messages[1], { kind: "system" });
        if (scenario === "newer-other-room") Object.assign(messages[1], { purchaseRequestId: "another" });
      }
      await db.query("update alpha_exchange.purchase_requests set payload = $1", [JSON.stringify({ messages })]);
      await makeDue();
      await runMarketplaceEmailSweep(send);
      const shouldSend = ["unread", "disputed", "other-message-read", "newer-unread"].includes(scenario);
      expect(send).toHaveBeenCalledTimes(shouldSend || scenario === "retry-read" ? 1 : 0);
      expect((await rows()).rows[0]).toMatchObject({ status: shouldSend ? "sent" : "suppressed", request_body: null });
    },
  );

  it.each([
    ["pending", "buyer", "pending", true], ["withdrawn", "buyer", "withdrawn", true],
    ["accepted", "seller", "accepted", true], ["declined", "seller", "declined", true],
    ["accepted", "buyer", "accepted", false], ["pending", "buyer", "accepted", false],
    ["pending", "buyer", "replaced", false], ["pending", "buyer", "unverified", false],
  ] as const)("checks the current proposal and recipient for %s → %s (%s)", async (status, recipientId, current, expected) => {
    await db.exec(`update alpha_exchange.users set payload = '{"emailVerified":true}';
      insert into alpha_exchange.users values ('seller','seller@example.com','{"emailVerified":true}');`);
    const termsProposal = { id: current === "replaced" ? "proposal-2" : "proposal-1",
      status: current === "unverified" || current === "replaced" ? status : current };
    await db.query("insert into alpha_exchange.purchase_requests values ('room','pending','buyer','seller',$1)",
      [JSON.stringify({ termsProposal })]);
    if (current === "unverified") await db.exec(`update alpha_exchange.users set payload = '{"emailVerified":false}'`);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_terms_updated", recipientId,
      recipientEmail: recipientId + "@example.com", requestId: "room", requiredTradeStatuses: ["accepted", "pending"],
      idempotencyKey: `trade-terms:room:proposal-1:${status}:${recipientId}` }, send);
    expect(send).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect((await rows()).rows[0].status).toBe(expected ? "sent" : "suppressed");
  });

  it.each([
    ["unchanged proposal", "pending", "buyer", true],
    ["wrong actor", "pending", "seller", false],
    ["replaced proposal", "pending", "buyer", false],
    ["resolved proposal", "accepted", "buyer", false],
    ["old stage", "payment_sent", "buyer", false],
    ["old repeated noncritical claim", "accepted", "buyer", false],
    ["unchanged post-payment claim", "payment_sent", "seller", true],
    ["disputed post-payment claim", "payment_sent", "seller", false],
  ] as const)("revalidates an automatic action reminder at delivery: %s", async (scenario, status, side, expected) => {
    const start = "2026-09-10T09:00:00.000Z";
    const after = "2026-09-10T10:00:00.000Z";
    const count = scenario.includes("noncritical") || scenario.includes("post-payment") ? 2 : 1;
    const claimStage = scenario === "old stage" ? "accepted" : status;
    if (scenario === "disputed post-payment claim") await db.exec("insert into alpha_exchange.disputes values ('room','open')");
    const payload = {
      createdAt: start, tradeCreatedAt: start, paymentSentAt: start, paymentMethod: "Bank Transfer",
      termsProposal: status === "pending" || scenario === "resolved proposal" ? {
        id: "proposal", kind: status === "pending" ? "counter_offer" : "amount_correction",
        status: scenario === "resolved proposal" ? "withdrawn" : "pending",
        createdAt: scenario === "replaced proposal" ? after : start,
        ...(scenario === "resolved proposal" ? { resolvedAt: after } : {}),
      } : undefined,
      actionReminderState: { stage: claimStage, actionStartedAt: start, [side]: { userId: side, lastSentAt: after, reminderCount: count } },
    };
    await db.exec("insert into alpha_exchange.users values ('seller','seller@example.com','{}')");
    await db.query("insert into alpha_exchange.purchase_requests values ('room',$1,'buyer','seller',$2)", [status, JSON.stringify(payload)]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_action_reminder", recipientId: side,
      recipientEmail: side + "@example.com", requestId: "room", requiredTradeStatuses: ["pending", "accepted", "payment_sent"],
      idempotencyKey: `trade-action-reminder:room:${claimStage}:${Date.parse(start)}:${side}:${count}` }, send);
    expect(send).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect((await rows()).rows[0].status).toBe(expected ? "sent" : "suppressed");
  });

  it.each([
    ["pending", "seller", "", false],
    ["accepted", "seller", "", false],
    ["accepted", "seller", ":partial:old-report", false],
    ["pending", "buyer", ":partial:report", true],
    ["accepted", "seller", ":partial:report", true],
  ] as const)("rechecks a partial delivery reminder with a colliding stage clock (%s, %s, %s)", async (status, side, suffix, expected) => {
    const start = "2026-09-10T09:00:00.000Z";
    const payload = {
      fundsReceivedAt: start, paymentMethod: "Face-to-Face",
      termsProposal: {
        id: "report", kind: "amount_correction", status,
        createdAt: status === "pending" ? start : "2026-09-10T08:59:00.000Z",
        resolvedAt: status === "accepted" ? start : undefined,
        partialDelivery: { originalUsdtAmount: "100", originalFiatAmount: "350", currency: "ILS" },
      },
      actionReminderState: { stage: "funds_received", actionStartedAt: start,
        [side]: { userId: side, lastSentAt: "2026-09-10T10:00:00.000Z", reminderCount: 1 } },
    };
    await db.exec("insert into alpha_exchange.users values ('seller','seller@example.com','{}')");
    await db.query("insert into alpha_exchange.purchase_requests values ('room','funds_received','buyer','seller',$1)", [JSON.stringify(payload)]);
    const send = sender();
    await enqueueMarketplaceEmail({ ...email, event: "trade_action_reminder", recipientId: side,
      recipientEmail: side + "@example.com", requestId: "room", requiredTradeStatuses: ["funds_received"],
      idempotencyKey: `trade-action-reminder:room:funds_received:${Date.parse(start)}:${side}:1${suffix}` }, send);
    expect(send).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect((await rows()).rows[0].status).toBe(expected ? "sent" : "suppressed");
  });

  it("bootstraps an absent queue schema before accepting messages", async () => {
    await db.exec("drop table alpha_exchange.marketplace_email_outbox, alpha_exchange.marketplace_email_gate");
    mocks.pool = { query: pool.query.bind(pool), connect: pool.connect.bind(pool) } as Pool;
    const send = sender();
    expect(await enqueueMarketplaceEmail(email, send)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
