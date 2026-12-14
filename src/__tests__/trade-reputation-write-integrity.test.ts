// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AlphaExchangeDb, AlphaExchangeUser } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/realtime", () => {
  const publishRealtimeEvent = vi.fn();
  return { publishRealtimeEvent, publishIsolatedRealtimeEvent: (event: unknown) => { publishRealtimeEvent(event); return true; } };
});
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({
  requireApiUser: async () => ({ user: { id: "buyer", role: "buyer" } }),
  requireMarketplaceVerificationForTrading: () => null,
}));

import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { invalidateAlphaExchangeStoreCache, moderateSellerReview, submitBuyerTradeReview } from "@/lib/alpha-exchange-store";
import { publishRealtimeEvent } from "@/lib/realtime";
import { POST as legacyReview } from "@/app/api/alpha-exchange/reviews/route";

const at = "2026-11-01T10:00:00.000Z";
function seed() {
  const users = ["buyer", "seller", "admin", "outsider"].map(id => ({
    id, fullName: id, email: `${id}@example.test`,
    role: id === "seller" ? "approved_seller" : id === "admin" ? "admin" : "buyer",
    roles: [id === "seller" ? "approved_seller" : id === "admin" ? "admin" : "buyer"],
    sellerStatus: id === "seller" ? "approved_seller" : "buyer", createdAt: at, updatedAt: at,
    notificationPreferences: { inApp: false, browserPush: false, email: false, sms: false },
  })) as AlphaExchangeUser[];
  return {
    users,
    purchaseRequests: [{ id: "reputation-trade", tradeId: "trade-reference", buyerId: "buyer", sellerId: "seller", buyerName: "Buyer", listingId: "listing", status: "completed", network: "TRC20", paymentMethod: "Bank Transfer", currency: "ILS", usdtAmount: "100", fiatAmount: "330", createdAt: at, completedAt: at, updatedAt: at, messages: [], timeline: [] }],
    sellerApplications: [], marketplaceListings: [], commissionRecords: [], auditLogs: [], authSessions: [], passwordResetTokens: [], notifications: [], activityLog: [], disputes: [], sellerReports: [], trustSnapshots: [], trustScoreHistory: [], tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [], betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [], sellerReviews: [], __runtimeVersion: 0,
  } as unknown as AlphaExchangeDb & { __runtimeVersion: number };
}
function snapshot() { return globalThis.__alphaExchangeMemorySnapshot as unknown as ReturnType<typeof seed>; }
function reset(db = seed()) {
  globalThis.__alphaExchangeMemorySnapshot = db as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
}
function addReview() {
  snapshot().purchaseRequests[0].buyerReview = { reviewerUserId: "buyer", rating: 4, comment: "Completed exchange", createdAt: at };
}
const reviewInput = { requestId: "reputation-trade", buyerUserId: "buyer", rating: 4, comment: "Completed exchange" };
const moderationInput = { reviewId: "review-reputation-trade", actorUserId: "admin", actorRole: "admin" as const, hidden: true, hiddenReason: "Moderated review" };

beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); reset(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("canonical review write integrity", () => {
  it.each([0, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])("rejects invalid buyer rating %s before any write", async rating => {
    await expect(submitBuyerTradeReview({ ...reviewInput, rating })).rejects.toThrow("Rating must be a whole number between 1 and 5.");
    expect(snapshot().purchaseRequests[0].buyerReview).toBeUndefined();
    expect(snapshot().auditLogs).toEqual([]);
    expect(snapshot().notifications).toEqual([]);
    expect(publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("rejects a missing rating through the existing legacy review route", async () => {
    const response = await legacyReview(new NextRequest("https://alpha.example.test/api/alpha-exchange/reviews", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: reviewInput.requestId, comment: reviewInput.comment }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Rating must be a whole number between 1 and 5." });
    expect(snapshot().purchaseRequests[0].buyerReview).toBeUndefined();
  });

  it("still commits a valid review once and makes an identical retry idempotent", async () => {
    const first = await submitBuyerTradeReview(reviewInput);
    const second = await submitBuyerTradeReview(reviewInput);
    expect(second.review).toMatchObject({ id: first.review.id, rating: 4, comment: reviewInput.comment, createdAt: first.review.createdAt });
    expect(snapshot().auditLogs.filter(entry => entry.action === "trade_review_submitted")).toHaveLength(1);
    await expect(submitBuyerTradeReview({ ...reviewInput, rating: 5 })).rejects.toThrow("already submitted");
  });

  it("refuses moderation from an unrelated caller with a forged role argument", async () => {
    addReview();
    await expect(moderateSellerReview({ ...moderationInput, actorUserId: "outsider" })).rejects.toThrow("Only admins can moderate reviews.");
    expect(snapshot().purchaseRequests[0].buyerReview?.hidden).not.toBe(true);
    expect(publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("preserves a concurrently committed seller reply when hiding the review", async () => {
    addReview();
    const repository = await getAlphaExchangeRepository();
    const save = repository.saveSnapshot.bind(repository);
    vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (db, options) => {
      const current = snapshot();
      current.purchaseRequests[0].sellerResponse = { responderUserId: "seller", message: "Thank you", createdAt: "2026-11-01T10:01:00.000Z" };
      current.purchaseRequests[0].updatedAt = "2099-01-01T00:00:00.000Z";
      current.__runtimeVersion += 1;
      return save(db, options);
    });
    const result = await moderateSellerReview(moderationInput);
    expect(result).toMatchObject({ hidden: true, sellerReply: "Thank you" });
    expect(snapshot().purchaseRequests[0].buyerReview).toMatchObject({ hidden: true, hiddenReason: moderationInput.hiddenReason });
    expect(snapshot().purchaseRequests[0].sellerResponse?.message).toBe("Thank you");
  });

  it("rechecks current moderator authority when a concurrent account update wins", async () => {
    addReview();
    const repository = await getAlphaExchangeRepository();
    const save = repository.saveSnapshot.bind(repository);
    vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (db, options) => {
      const current = snapshot();
      const admin = current.users.find(user => user.id === "admin")!;
      admin.role = "buyer"; admin.roles = ["buyer"];
      current.__runtimeVersion += 1;
      return save(db, options);
    });
    await expect(moderateSellerReview(moderationInput)).rejects.toThrow("Only admins can moderate reviews.");
    expect(snapshot().purchaseRequests[0].buyerReview?.hidden).not.toBe(true);
    expect(snapshot().users.find(user => user.id === "admin")?.role).toBe("buyer");
    expect(publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("publishes the current review total only to the seller when concurrent visibility changes", async () => {
    addReview();
    const repository = await getAlphaExchangeRepository();
    const save = repository.saveSnapshot.bind(repository);
    vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (db, options) => {
      const current = snapshot();
      current.purchaseRequests.push({ ...structuredClone(current.purchaseRequests[0]), id: "another-trade", tradeId: "another-reference" });
      current.users.find(user => user.id === "seller")!.showTradeStats = false;
      current.__runtimeVersion += 1;
      return save(db, options);
    });
    await moderateSellerReview(moderationInput);
    expect(publishRealtimeEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      type: "review.count_changed", recipientUserId: "seller",
      payload: expect.objectContaining({ sellerId: "seller", reviewCount: 1, averageRating: 4 }),
    }));
    expect(snapshot().purchaseRequests).toHaveLength(2);
  });

  it("supports hide, exact retry, and unhide without changing the buyer's feedback", async () => {
    addReview();
    await moderateSellerReview(moderationInput);
    const retry = await moderateSellerReview(moderationInput);
    expect(retry).toMatchObject({ rating: 4, comment: reviewInput.comment, hidden: true });
    expect(publishRealtimeEvent).toHaveBeenCalledTimes(1);
    const restored = await moderateSellerReview({ ...moderationInput, hidden: false });
    expect(restored).toMatchObject({ rating: 4, comment: reviewInput.comment, hidden: false });
    expect(restored.hiddenReason).toBeUndefined();
    expect(publishRealtimeEvent).toHaveBeenLastCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ reviewCount: 1, averageRating: 4 }),
    }));
  });

  it("leaves the review and metric notifications untouched when moderation persistence fails", async () => {
    addReview();
    const repository = await getAlphaExchangeRepository();
    vi.spyOn(repository, "saveSnapshot").mockRejectedValueOnce(new Error("Database unavailable"));
    await expect(moderateSellerReview(moderationInput)).rejects.toThrow("Database unavailable");
    expect(snapshot().purchaseRequests[0].buyerReview?.hidden).not.toBe(true);
    expect(publishRealtimeEvent).not.toHaveBeenCalled();
  });
});
