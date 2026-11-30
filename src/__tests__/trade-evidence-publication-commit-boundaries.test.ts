// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: () => { throw new Error("Synthetic diagnostic failure"); } }));

import { invalidateAlphaExchangeStoreCache, uploadTradeEvidence } from "@/lib/alpha-exchange-store";
import { subscribeRealtimeEvents, type RealtimeEvent } from "@/lib/realtime";
import { scheduleMobilePushDelivery } from "@/lib/mobile-push";
import { demandTestDb } from "@/test-utils/usdt-demand-fixtures";

const at = "2026-11-01T10:00:00.000Z";
const requestId = "evidence-publication-trade";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=", "base64");
const unsubscribe: Array<() => void> = [];
function snapshot() { return globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb; }

beforeEach(() => {
  vi.clearAllMocks();
  const db = demandTestDb();
  for (const user of db.users) user.notificationPreferences = { inApp: true, email: false, sms: false };
  db.marketplaceListings[0].status = "in_trade";
  db.marketplaceListings[0].activeTradeRequestId = requestId;
  db.purchaseRequests = [{ id: requestId, tradeId: requestId, sellerId: "seller", buyerId: "buyer", buyerName: "Synthetic buyer",
    listingId: "listing-seller", status: "accepted", network: "TRC20", paymentMethod: "Bank Transfer", currency: "ILS",
    usdtAmount: "100", fiatAmount: "320", createdAt: at, updatedAt: at, messages: [], timeline: [] }];
  globalThis.__alphaExchangeMemorySnapshot = db;
  globalThis.__alphaExchangeMemoryEvidenceContent = new Map();
  globalThis.__alphaExchangeRepositoryPromise = undefined;
  invalidateAlphaExchangeStoreCache();
});

afterEach(() => {
  for (const stop of unsubscribe.splice(0)) stop();
  invalidateAlphaExchangeStoreCache();
  globalThis.__alphaExchangeRepositoryPromise = undefined;
  globalThis.__alphaExchangeMemorySnapshot = undefined;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined;
});

describe("committed trade-evidence publication", () => {
  it.each((["buyer", "seller"] as const).flatMap(side => [false, true].map(withReminder => ({ side, withReminder }))))(
    "returns the committed $side receipt with reminder=$withReminder despite broken subscribers and logging", async ({ side, withReminder }) => {
      const request = snapshot().purchaseRequests[0];
      request.status = side === "buyer" ? "accepted" : "usdt_release_pending";
      if (withReminder) snapshot().notifications.push({ id: "pending-action-reminder", userId: side,
        category: "trade", title: "Synthetic reminder", message: "Complete the required action", isRead: false,
        state: "unread", reason: "automatic_trade_action_reminder", relatedRequestId: requestId,
        createdAt: at, updatedAt: at });
      const received: RealtimeEvent[] = [];
      unsubscribe.push(subscribeRealtimeEvents(() => { throw new Error("Synthetic subscriber failure"); }));
      unsubscribe.push(subscribeRealtimeEvents(event => { received.push(event); }));
      const invoke = () => uploadTradeEvidence({ purchaseRequestId: requestId, actorUserId: side,
        actorRole: side === "buyer" ? "buyer" : "approved_seller", side,
        fileName: "synthetic-receipt.png", mimeType: "image/png", sizeBytes: png.length, contentBase64: png.toString("base64") });

      let failure: unknown;
      let result: Awaited<ReturnType<typeof uploadTradeEvidence>> | undefined;
      try { result = await invoke(); } catch (error) { failure = error; }
      // Check the durable outcome before asserting the response, so the baseline
      // proves an apparent failure after a successful save, not a rejected upload.
      const saved = snapshot().purchaseRequests[0];
      expect(saved.status).toBe(side === "buyer" ? "payment_sent" : "usdt_sent");
      expect(snapshot().tradeEvidenceFiles).toHaveLength(1);
      const evidenceId = snapshot().tradeEvidenceFiles[0].id;
      expect(Buffer.from(globalThis.__alphaExchangeMemoryEvidenceContent!.get(evidenceId)!)).toEqual(png);
      expect(failure).toBeUndefined();
      expect(result?.request.id).toBe(requestId);
      expect(received.some(event => event.type === "trade.status_changed" && event.payload.requestId === requestId)).toBe(true);
      const counterpartyId = side === "buyer" ? "seller" : "buyer";
      const notice = snapshot().notifications.find(item => item.userId === counterpartyId)!;
      expect(notice).toBeDefined();
      expect(received.filter(event => event.type === "notification.created")).toHaveLength(1);
      expect(received).toContainEqual({ type: "notification.created", payload: {
        notification: expect.objectContaining({ id: notice.id, userId: counterpartyId }),
      } });
      if (withReminder) {
        expect(snapshot().notifications.find(item => item.id === "pending-action-reminder")).toMatchObject({ state: "archived", isRead: true });
        expect(received.some(event => event.type === "notification.updated" && event.payload.notification.id === "pending-action-reminder")).toBe(true);
      }
      expect(scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
      const durableBeforeRetry = JSON.stringify(snapshot());
      const eventCount = received.length;
      await expect(invoke()).resolves.toMatchObject({ request: { id: requestId }, metrics: { replayed: true } });
      expect(JSON.stringify(snapshot())).toBe(durableBeforeRetry);
      expect(received).toHaveLength(eventCount);
      expect(scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
    },
  );
});
