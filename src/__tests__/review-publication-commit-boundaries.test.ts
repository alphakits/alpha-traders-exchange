// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: () => { throw new Error("Synthetic diagnostic failure"); } }));

import { invalidateAlphaExchangeStoreCache, moderateSellerReview, submitBuyerTradeReview,
  submitSellerBuyerReview, submitSellerReviewResponse } from "@/lib/alpha-exchange-store";
import { subscribeRealtimeEvents, type RealtimeEvent } from "@/lib/realtime";
import { scheduleMobilePushDelivery } from "@/lib/mobile-push";
import { demandTestDb, demandTestUser } from "@/test-utils/usdt-demand-fixtures";

const at = "2026-11-01T10:00:00.000Z";
const requestId = "publication-review-trade";
const unsubscribe: Array<() => void> = [];
function snapshot() { return globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb; }

beforeEach(() => {
  vi.clearAllMocks();
  const db = demandTestDb();
  const admin = demandTestUser("admin"); admin.role = "admin"; admin.roles = ["admin"];
  db.users.push(admin);
  for (const user of db.users) user.notificationPreferences = { inApp: true, email: false, sms: false };
  db.purchaseRequests = [{ id: requestId, tradeId: requestId, sellerId: "seller", buyerId: "buyer", buyerName: "Synthetic buyer",
    listingId: "listing-seller", status: "completed", network: "TRC20", paymentMethod: "Bank Transfer", currency: "ILS",
    usdtAmount: "100", fiatAmount: "330", createdAt: at, completedAt: at, updatedAt: at, messages: [], timeline: [] }];
  globalThis.__alphaExchangeMemorySnapshot = db;
  globalThis.__alphaExchangeRepositoryPromise = undefined;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => { for (const stop of unsubscribe.splice(0)) stop(); });

describe("committed review publication boundaries", () => {
  it.each(["buyer review", "seller rating", "seller reply", "moderation"] as const)(
    "returns the persisted %s despite a broken subscriber and diagnostic logger", async action => {
      if (action === "seller reply" || action === "moderation") {
        snapshot().purchaseRequests[0].buyerReview = { reviewerUserId: "buyer", rating: 5, comment: "Completed smoothly", createdAt: at };
      }
      const received: RealtimeEvent[] = [];
      unsubscribe.push(subscribeRealtimeEvents(() => { throw new Error("Synthetic subscriber failure"); }));
      unsubscribe.push(subscribeRealtimeEvents(event => { received.push(event); }));
      const invoke = () => action === "buyer review"
        ? submitBuyerTradeReview({ requestId, buyerUserId: "buyer", rating: 5, comment: "Completed smoothly" })
        : action === "seller rating"
          ? submitSellerBuyerReview({ requestId, sellerUserId: "seller", rating: 4, comment: "Prompt buyer" })
          : action === "seller reply"
            ? submitSellerReviewResponse({ requestId, sellerUserId: "seller", message: "Thank you" })
            : moderateSellerReview({ reviewId: `review-${requestId}`, actorUserId: "admin", actorRole: "admin", hidden: true });
      let failure: unknown;
      let result: unknown;
      try { result = await invoke(); } catch (error) { failure = error; }
      const persisted = snapshot().purchaseRequests[0];
      if (action === "buyer review") expect(persisted.buyerReview?.comment).toBe("Completed smoothly");
      if (action === "seller rating") expect(persisted.sellerBuyerReview?.comment).toBe("Prompt buyer");
      if (action === "seller reply") expect(persisted.sellerResponse?.message).toBe("Thank you");
      if (action === "moderation") expect(persisted.buyerReview?.hidden).toBe(true);
      expect(failure).toBeUndefined();
      expect(result).toBeDefined();
      if (action !== "seller reply") {
        expect(received.some(event => event.type === (action === "seller rating" ? "trade.status_changed" : "review.count_changed"))).toBe(true);
      }
      if (action !== "moderation") expect(scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
      const counts = { audits: snapshot().auditLogs.length, notifications: snapshot().notifications.length, events: received.length };
      await expect(invoke()).resolves.toBeDefined();
      expect(snapshot().auditLogs).toHaveLength(counts.audits);
      expect(snapshot().notifications).toHaveLength(counts.notifications);
      expect(received).toHaveLength(counts.events);
    },
  );
});
