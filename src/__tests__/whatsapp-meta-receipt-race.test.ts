// @vitest-environment node

import { readFileSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as unknown }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => state.pool }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));

import { logEvent } from "@/lib/structured-logging";
import { POST } from "@/app/api/meta/whatsapp/webhook/route";
import { CURRENT_WHATSAPP_CONSENT_VERSION, deliverWhatsAppNotification, getWhatsAppChannelStatus, getWhatsAppDeliveryOperationsSummary, runWhatsAppDeliverySweep, updateWhatsAppSubscription } from "@/lib/whatsapp-notifications";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";
import { tradeRoomButtonEvidence } from "./fixtures/whatsapp-trade-room-button";

const appSecret = "local-test-app-secret";
const phone = "+972501234567";

function receipt(messageId: string, status: string, correlation?: string) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "123", changes: [{ field: "messages", value: {
      metadata: { phone_number_id: "456" },
      statuses: [{ id: messageId, status, timestamp: "1796904000", biz_opaque_callback_data: correlation }],
    } }] }],
  });
  return POST(new NextRequest("https://example.test/api/meta/whatsapp/webhook", {
    method: "POST", body,
    headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}` },
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

let db: PGlite;
const send = vi.fn<typeof fetch>();
const user = { id: "buyer", verifiedPhone: phone, phoneVerifiedAt: "2026-12-10T00:00:00Z" };

beforeAll(async () => {
  db = await PGlite.create();
  const migrations = process.cwd() + "/supabase/optional-migrations/";
  await db.exec(readFileSync(migrations + "20260912023000_alpha_exchange_whatsapp_notifications.sql", "utf8"));
  await db.exec(readFileSync(migrations + "20261210233000_alpha_exchange_whatsapp_meta_dispatch.sql", "utf8"));
  await db.exec(`
    create table alpha_exchange.users (id text primary key, payload jsonb);
    create table alpha_exchange.notifications (id text primary key, user_id text, category text, payload jsonb);
    create table alpha_exchange.purchase_requests (id text primary key, trade_id text, payload jsonb);
  `);
  await db.query("insert into alpha_exchange.users values ($1, $2)", [user.id, user]);
  await db.query("insert into alpha_exchange.purchase_requests values ($1, $2, $3)", [
    "request", "trade", { id: "request", buyerId: user.id, sellerId: "seller", status: "accepted" },
  ]);
});
afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  send.mockReset();
  vi.mocked(logEvent).mockClear();
  vi.stubGlobal("fetch", send);
  for (const [key, value] of Object.entries({
    ALPHA_EXCHANGE_WHATSAPP_PROVIDER: "meta",
    ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED: "true",
    ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVED: "true",
    ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVAL_REFERENCE: "local-test-only",
    ALPHA_EXCHANGE_WHATSAPP_CONSENT_UI_ENABLED: "true",
    ALPHA_EXCHANGE_WHATSAPP_PHONE_FINGERPRINT_SECRET: "local-fixture-secret-32-characters-long",
    META_WHATSAPP_WABA_ID: "123",
    META_WHATSAPP_PHONE_NUMBER_ID: "456",
    META_WHATSAPP_ACCESS_TOKEN: "local-test-token",
    META_WHATSAPP_GRAPH_VERSION: "v24.0",
    META_WHATSAPP_APP_SECRET: appSecret,
    META_WHATSAPP_WEBHOOK_VERIFY_TOKEN: "local-test-verify-token",
  })) vi.stubEnv(key, value);

  await db.exec(`truncate alpha_exchange.whatsapp_deliveries, alpha_exchange.whatsapp_meta_receipts,
    alpha_exchange.notifications, alpha_exchange.whatsapp_inbound_commands, alpha_exchange.whatsapp_consent_events,
    alpha_exchange.whatsapp_subscriptions`);
  const query = async (sql: string, params?: unknown[]) => {
    const result = await db.query(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  };
  state.pool = { query, connect: async () => ({ query, release: () => {} }) };
  await updateWhatsAppSubscription({
    userId: user.id, enabled: true, verifiedPhone: user.verifiedPhone, phoneVerifiedAt: user.phoneVerifiedAt,
    locale: "en", tradeUpdatesEnabled: true, chatMessagesEnabled: false,
    consentAccepted: true, consentVersion: CURRENT_WHATSAPP_CONSENT_VERSION,
  });
});

async function notification(id: string, fields: Partial<AlphaExchangeNotification> = {}): Promise<AlphaExchangeNotification> {
  const at = new Date().toISOString();
  const entry = {
    id, userId: user.id, category: "trade", relatedRequestId: "request",
    whatsappEventKey: `wae-${randomUUID()}`, whatsappEvent: "request_accepted", whatsappEventAt: at, createdAt: at, isRead: false, ...fields,
  } as AlphaExchangeNotification;
  await db.query("insert into alpha_exchange.notifications values ($1, $2, $3, $4)", [id, user.id, "trade", entry]);
  return entry;
}
const rows = async () => (await db.query("select status, provider_message_id, accepted_at, delivered_at, read_at from alpha_exchange.whatsapp_deliveries order by created_at")).rows;

it("keeps opt-out available when the dispatch migration is incomplete", async () => {
  await db.exec("alter index alpha_exchange.whatsapp_meta_dispatch_token rename to missing_token_index");
  try {
    expect(await getWhatsAppChannelStatus(user.id)).toMatchObject({
      available: false, sendingEnabled: false, active: true, currentConsent: true, reason: "storage_unavailable",
    });
    expect(await updateWhatsAppSubscription({ userId: user.id, enabled: false })).toMatchObject({
      active: false, currentConsent: false, available: false,
    });
    await expect(updateWhatsAppSubscription({
      userId: user.id, enabled: true, verifiedPhone: user.verifiedPhone, phoneVerifiedAt: user.phoneVerifiedAt,
      locale: "en", tradeUpdatesEnabled: true, chatMessagesEnabled: false,
      consentAccepted: true, consentVersion: CURRENT_WHATSAPP_CONSENT_VERSION,
    })).rejects.toThrow("not available yet");
    expect((await getWhatsAppChannelStatus(user.id)).active).toBe(false);
    expect(send).not.toHaveBeenCalled();
  } finally {
    await db.exec("alter index alpha_exchange.missing_token_index rename to whatsapp_meta_dispatch_token");
  }
});

it("commits STOP before a failed receipt and safely handles the signed retry", async () => {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "123", changes: [{ field: "messages", value: {
      metadata: { phone_number_id: "456" },
      messages: [{ id: "wamid.stop.batch", from: phone.slice(1), type: "text", text: { body: "STOP" } }],
      statuses: [{ id: "wamid.receipt.batch", status: "sent", timestamp: "1796904000" }],
    } }] }],
  });
  const postBatch = () => POST(new NextRequest("https://example.test/api/meta/whatsapp/webhook", {
    method: "POST", body,
    headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}` },
  }));
  await db.exec("alter table alpha_exchange.whatsapp_meta_receipts rename to temporarily_missing");
  try {
    expect((await postBatch()).status).toBe(500);
    expect((await getWhatsAppChannelStatus(user.id)).active).toBe(false);
    const revoked = await db.query("select revoked_count from alpha_exchange.whatsapp_inbound_commands where message_id = 'wamid.stop.batch'");
    expect(revoked.rows).toEqual([{ revoked_count: 1 }]);
  } finally {
    await db.exec("alter table alpha_exchange.temporarily_missing rename to whatsapp_meta_receipts");
  }
  expect((await postBatch()).status).toBe(204);
  const event = await db.query("select count(*)::int as total from alpha_exchange.whatsapp_consent_events where source = 'inbound_stop'");
  expect(event.rows).toEqual([{ total: 1 }]);
  expect(send).not.toHaveBeenCalled();
});

it("gives a whole-second STOP priority in either order and preserves later consent on replay", async () => {
  const second = 1796904000;
  const postStop = (id: string, timestamp: number) => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ id: "123", changes: [{ field: "messages", value: {
        metadata: { phone_number_id: "456" },
        messages: [{ id, from: phone.slice(1), timestamp: String(timestamp), type: "text", text: { body: "STOP" } }],
      } }] }],
    });
    return POST(new NextRequest("https://example.test/api/meta/whatsapp/webhook", {
      method: "POST", body,
      headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}` },
    }));
  };
  const optIn = () => updateWhatsAppSubscription({
    userId: user.id, enabled: true, verifiedPhone: user.verifiedPhone, phoneVerifiedAt: user.phoneVerifiedAt,
    locale: "en", tradeUpdatesEnabled: true, chatMessagesEnabled: false,
    consentAccepted: true, consentVersion: CURRENT_WHATSAPP_CONSENT_VERSION,
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await updateWhatsAppSubscription({ userId: user.id, enabled: false });
    vi.setSystemTime(second * 1000 + 999);
    await optIn();
    expect((await postStop("wamid.same", second)).status).toBe(204);
    expect((await getWhatsAppChannelStatus(user.id)).active).toBe(false);
    await expect(optIn()).rejects.toThrow("opt-out");
    vi.setSystemTime((second + 1) * 1000);
    await optIn();
    expect((await postStop("wamid.same", second)).status).toBe(204);
    expect((await postStop("wamid.delayed", second)).status).toBe(204);
    expect((await getWhatsAppChannelStatus(user.id)).active).toBe(true);
    const commands = await db.query("select message_id, revoked_count from alpha_exchange.whatsapp_inbound_commands order by message_id");
    expect(commands.rows).toEqual([
      { message_id: "wamid.delayed", revoked_count: 0 },
      { message_id: "wamid.same", revoked_count: 1 },
    ]);
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("sends only the canonical participant's room or chat button when approved and opted in", async () => {
  vi.stubEnv("META_WHATSAPP_TRADE_ROOM_URL_BUTTON_CONTRACT", JSON.stringify(tradeRoomButtonEvidence("123")));
  await updateWhatsAppSubscription({
    userId: user.id, enabled: true, verifiedPhone: user.verifiedPhone, phoneVerifiedAt: user.phoneVerifiedAt,
    locale: "en", tradeUpdatesEnabled: true, chatMessagesEnabled: true,
    consentAccepted: true, consentVersion: CURRENT_WHATSAPP_CONSENT_VERSION,
  });
  const requestId = `purchase-${randomUUID()}`;
  const tradeId = `trade-${randomUUID()}`;
  await db.query("insert into alpha_exchange.purchase_requests values ($1, $2, $3)", [
    requestId, tradeId, { id: requestId, tradeId, buyerId: user.id, sellerId: "seller", status: "accepted" },
  ]);
  const legacyReference = {
    relatedRequestId: undefined, relatedTradeId: tradeId,
    actionHref: "/en/trade-room/wrong-stored-room#chat", relatedHref: "https://untrusted.invalid/stored",
  };
  for (const [event, reason, target] of [
    ["trade_room_message", "trade_room_message", `/en/trade-room/${requestId}?action=open-trade#chat`],
    ["trade_room_reminder", "trade_room_poke", `/en/trade-room/${requestId}?action=open-trade#chat`],
    ["trade_room_reminder", "automatic_trade_action_reminder", `/en/trade-room/${requestId}`],
  ] as const) {
    const stored = await notification(reason, { ...legacyReference, whatsappEvent: event, reason });
    const caller = {
      ...stored, relatedRequestId: "wrong-caller-room", reason: reason === "trade_room_poke" ? "automatic_trade_action_reminder" : "trade_room_poke",
      actionHref: "https://untrusted.invalid/caller", relatedHref: "/en/trade-room/wrong-caller-room",
    };
    expect(await deliverWhatsAppNotification({ ...caller, userId: "seller" })).toBe("suppressed");
    send.mockResolvedValueOnce(Response.json({ messages: [{ id: `wamid.${reason}` }] }));
    expect(await deliverWhatsAppNotification(caller)).toBe("accepted");
    const payload = JSON.parse(String(send.mock.lastCall?.[1]?.body));
    expect(payload.template.components).toEqual([{
      type: "button", sub_type: "url", index: "0",
      parameters: [{ type: "text", text: encodeURIComponent(target) }],
    }]);
  }
  await updateWhatsAppSubscription({ userId: user.id, enabled: false });
  const optedOut = await notification("opted-out", { ...legacyReference, whatsappEvent: "trade_room_reminder", reason: "trade_room_poke" });
  expect(await deliverWhatsAppNotification(optedOut)).toBe("suppressed");
  expect(send).toHaveBeenCalledTimes(3);
});

it("suppresses an invalid canonical room before recording dispatch intent", async () => {
  vi.stubEnv("META_WHATSAPP_TRADE_ROOM_URL_BUTTON_CONTRACT", JSON.stringify(tradeRoomButtonEvidence("123")));
  const badId = "invalid/room";
  await db.query("insert into alpha_exchange.purchase_requests values ($1, null, $2)", [
    badId, { id: badId, buyerId: user.id, sellerId: "seller", status: "accepted" },
  ]);
  const invalid = await notification("invalid-room", { relatedRequestId: badId });
  await db.exec("alter table alpha_exchange.whatsapp_deliveries add constraint must_not_dispatch check (status <> 'awaiting_receipt')");
  try {
    expect(await deliverWhatsAppNotification(invalid)).toBe("suppressed");
  } finally {
    await db.exec("alter table alpha_exchange.whatsapp_deliveries drop constraint must_not_dispatch");
  }
  expect(await rows()).toMatchObject([{ status: "suppressed", provider_message_id: null }]);
  expect(send).not.toHaveBeenCalled();
});

it("suppresses the claim when sender readiness closes during canonical revalidation", async () => {
  const notice = await notification("closed-gate");
  const pool = state.pool as { query: (sql: string, params?: unknown[]) => Promise<unknown> };
  const originalPoolQuery = pool.query;
  let contextReads = 0;
  const query = vi.spyOn(pool, "query").mockImplementation(async (sql, params) => {
    const result = await originalPoolQuery(sql, params);
    if (sql.includes("select notification.payload as notification_payload") && ++contextReads === 2) {
      vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED", "false");
    }
    return result;
  });
  try {
    expect(await deliverWhatsAppNotification(notice)).toBe("suppressed");
    expect(contextReads).toBe(2);
    expect(query.mock.calls.some(([sql]) => /set status = 'awaiting_receipt'/.test(sql))).toBe(false);
    expect(await rows()).toMatchObject([{ status: "suppressed", provider_message_id: null }]);
    expect(send).not.toHaveBeenCalled();
  } finally {
    query.mockRestore();
  }
});

it.each(["delivered", "failed"] as const)("reports a signed %s receipt that precedes the HTTP acknowledgement", async (status) => {
  const first = await notification("early");
  send.mockImplementationOnce(async (_url, options) => {
    const token = JSON.parse(String(options?.body)).biz_opaque_callback_data;
    expect(token).toEqual(expect.any(String));
    expect((await receipt("wamid.early", status, token)).status).toBe(204);
    return Response.json({ messages: [{ id: "wamid.early" }] });
  });
  expect(await deliverWhatsAppNotification(first)).toBe(status);
  const failed = status === "failed";
  expect(await rows()).toMatchObject([{ status, provider_message_id: "wamid.early", delivered_at: failed ? null : expect.any(Date) }]);
  expect(logEvent).toHaveBeenCalledWith(failed ? "warn" : "info", expect.objectContaining({
    event: "whatsapp_notification_delivery", outcome: failed ? "failed" : "success",
    reason: failed ? "provider_failed" : undefined, metadata: expect.objectContaining({ status }),
  }));
  expect((await runWhatsAppDeliverySweep()).claimed).toBe(0);
  expect(send).toHaveBeenCalledTimes(1);
});

it("reconciles a lost acknowledgement write without letting an expired lease send twice", async () => {
  const second = await notification("write-failure");
  let correlation: string | undefined;
  send.mockImplementationOnce(async (_url, options) => {
    correlation = JSON.parse(String(options?.body)).biz_opaque_callback_data;
    return Response.json({ messages: [{ id: "wamid.later" }] });
  });
  await db.exec(`alter table alpha_exchange.whatsapp_deliveries
    add constraint simulated_failure check (provider_message_id is null)`);
  try {
    await expect(deliverWhatsAppNotification(second)).rejects.toThrow("simulated_failure");
  } finally {
    await db.exec("alter table alpha_exchange.whatsapp_deliveries drop constraint simulated_failure");
  }
  expect(await rows()).toMatchObject([{ status: "awaiting_receipt", provider_message_id: null, accepted_at: null }]);
  await db.exec("update alpha_exchange.whatsapp_deliveries set lease_expires_at = now() - interval '1 minute'");
  await runWhatsAppDeliverySweep();
  await deliverWhatsAppNotification(second);
  expect(send).toHaveBeenCalledTimes(1);

  for (const status of ["read", "failed", "sent", "read"]) {
    expect((await receipt("wamid.later", status, correlation)).status).toBe(204);
  }
  expect(await rows()).toMatchObject([
    { status: "read", provider_message_id: "wamid.later", accepted_at: expect.any(Date), read_at: expect.any(Date) },
  ]);
});

it("commits duplicate uncorrelated receipts in the inbox until the send response supplies the WAMID", async () => {
  const pending = await notification("uncorrelated");
  send.mockImplementationOnce(async () => {
    for (const status of ["delivered", "sent", "delivered"]) {
      expect((await receipt("wamid.inbox", status)).status).toBe(204);
    }
    const inbox = await db.query("select status from alpha_exchange.whatsapp_meta_receipts order by status");
    expect(inbox.rows).toEqual([{ status: "delivered" }, { status: "sent" }]);
    return Response.json({ messages: [{ id: "wamid.inbox" }] });
  });
  expect(await deliverWhatsAppNotification(pending)).toBe("delivered");
  expect(await rows()).toMatchObject([{ status: "delivered", provider_message_id: "wamid.inbox" }]);
  expect((await db.query("select 1 from alpha_exchange.whatsapp_meta_receipts")).rows).toEqual([]);
  expect(send).toHaveBeenCalledTimes(1);
});

it("returns a retryable HTTP failure when the receipt inbox cannot commit", async () => {
  await db.exec("alter table alpha_exchange.whatsapp_meta_receipts add constraint simulated_failure check (false)");
  try {
    expect((await receipt("wamid.rollback", "sent")).status).toBe(500);
  } finally {
    await db.exec("alter table alpha_exchange.whatsapp_meta_receipts drop constraint simulated_failure");
  }
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED", "false");
  await db.exec(`insert into alpha_exchange.whatsapp_meta_receipts (provider_message_id, status, occurred_at, received_at)
    values ('wamid.expired', 'sent', now() - interval '8 days', now() - interval '8 days')`);
  expect((await receipt("wamid.rollback", "sent")).status).toBe(204);
  expect((await db.query("select status from alpha_exchange.whatsapp_meta_receipts")).rows).toEqual([{ status: "sent" }]);
  expect(send).not.toHaveBeenCalled();
});

it("holds an ambiguous network result but retries an explicit rate-limit rejection", async () => {
  send.mockRejectedValueOnce(new Error("simulated lost response"));
  expect(await deliverWhatsAppNotification(await notification("ambiguous"))).toBe("awaiting_receipt");
  send.mockResolvedValueOnce(Response.json({ error: { code: 130429 } }, { status: 429 }));
  expect(await deliverWhatsAppNotification(await notification("limited"))).toBe("retry_scheduled");
  await db.exec("update alpha_exchange.whatsapp_deliveries set next_attempt_at = now() where status = 'retry_scheduled'");
  send.mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.retry" }] }));
  expect((await runWhatsAppDeliverySweep()).accepted).toBe(1);
  expect(await rows()).toMatchObject([{ status: "awaiting_receipt", accepted_at: null }, { status: "accepted", delivered_at: null }]);
  expect(send).toHaveBeenCalledTimes(3);
});

it("holds a gateway error without a Meta rejection code for receipt reconciliation", async () => {
  send.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
  const item = await notification("gateway");
  expect(await deliverWhatsAppNotification(item)).toBe("awaiting_receipt");
  await runWhatsAppDeliverySweep();
  await deliverWhatsAppNotification(item);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  ["receipt inbox", "alter table alpha_exchange.whatsapp_meta_receipts rename to missing_receipt_inbox"],
  ["receipt key", "alter table alpha_exchange.whatsapp_meta_receipts drop constraint whatsapp_meta_receipts_pkey"],
  ["status check", "alter table alpha_exchange.whatsapp_deliveries drop constraint whatsapp_deliveries_status_check"],
  ["unique token index", "drop index alpha_exchange.whatsapp_meta_dispatch_token"],
  ["index predicate", `drop index alpha_exchange.whatsapp_meta_dispatch_token;
    create unique index whatsapp_meta_dispatch_token on alpha_exchange.whatsapp_deliveries (lease_token)
    where status = 'accepted'`],
] as const)("blocks direct and scheduled sends before any claim with a broken %s", async (_label, damage) => {
  const item = await notification("partial-migration");
  expect((await getWhatsAppDeliveryOperationsSummary()).storageAvailable).toBe(true);
  const connect = vi.spyOn(state.pool as { connect: () => Promise<unknown> }, "connect");
  await db.exec("begin");
  try {
    await db.exec(damage);
    // Revert a failed SQL statement before probing the next entry point.
    await db.exec("savepoint probe");
    expect((await getWhatsAppDeliveryOperationsSummary()).storageAvailable).toBe(false);
    await db.exec("rollback to savepoint probe");
    await expect(deliverWhatsAppNotification(item)).rejects.toThrow();
    await db.exec("rollback to savepoint probe");
    await expect(runWhatsAppDeliverySweep()).rejects.toThrow();
    await db.exec("rollback to savepoint probe");
    expect(send).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  } finally {
    connect.mockRestore();
    await db.exec("rollback");
  }
  expect((await getWhatsAppDeliveryOperationsSummary()).storageAvailable).toBe(true);
  send.mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.restored" }] }));
  expect(await deliverWhatsAppNotification(item)).toBe("accepted");
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["sent", "delivered", "read", "failed"] as const)(
  "reports the signed %s receipt when the HTTP response is lost",
  async (status) => {
    const item = await notification("receipt-before-error");
    send.mockImplementationOnce(async (_url, options) => {
      const token = JSON.parse(String(options?.body)).biz_opaque_callback_data;
      const callback = await receipt("wamid.confirmed", status, token);
      expect(callback.status).toBe(204);
      throw new Error("simulated lost response after callback");
    });

    expect(await deliverWhatsAppNotification(item)).toBe(status);
    expect(await rows()).toMatchObject([{ status, provider_message_id: "wamid.confirmed" }]);
    const failed = status === "failed";
    expect(logEvent).toHaveBeenCalledWith(failed ? "warn" : "info", expect.objectContaining({
      event: "whatsapp_notification_delivery",
      outcome: failed ? "failed" : "success",
      reason: failed ? "provider_failed" : undefined,
      metadata: expect.objectContaining({ status }),
    }));
    expect((await runWhatsAppDeliverySweep()).claimed).toBe(0);
    await deliverWhatsAppNotification(item);
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["delivered", "lost"], ["failed", "lost"], ["awaiting_receipt", "lost"],
  ["delivered", "accepted"], ["failed", "accepted"], ["delivered", "rejected"],
] as const)(
  "counts the %s outcome once when the recovery send's HTTP response is %s",
  async (status, response) => {
    const item = await notification("sweep-outcome");
    send.mockImplementationOnce(async (_url, options) => {
      if (status !== "awaiting_receipt") {
        const token = JSON.parse(String(options?.body)).biz_opaque_callback_data;
        await receipt("wamid.sweep", status, token);
      }
      if (response === "lost") throw new Error("simulated ambiguous transport result");
      if (response === "rejected") return Response.json({ error: { code: 130429 } }, { status: 429 });
      return Response.json({ messages: [{ id: "wamid.sweep" }] });
    });

    expect(await runWhatsAppDeliverySweep()).toMatchObject({
      claimed: 1, accepted: 0, retried: 0, failed: status === "failed" ? 1 : 0,
      confirmed: status === "delivered" ? 1 : 0, awaitingReceipt: status === "awaiting_receipt" ? 1 : 0,
    });
    expect(await rows()).toMatchObject([{ status }]);
    if (status === "awaiting_receipt") {
      expect(logEvent).toHaveBeenCalledWith("warn", expect.objectContaining({
        event: "whatsapp_notification_delivery", outcome: "pending",
        metadata: expect.objectContaining({ status }),
      }));
    }
    expect((await runWhatsAppDeliverySweep()).claimed).toBe(0);
    await deliverWhatsAppNotification(item);
    expect(send).toHaveBeenCalledTimes(1);
  },
);
