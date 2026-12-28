import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest, UserRole } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));


import {
  activateBuyerOnboardingWithoutPhone,
  closePurchaseRequestManually,
  downloadTradeEvidenceContent,
  getMyPurchaseRequests,
  getPremiumSellerProfile,
  getTradeRoomData,
  invalidateAlphaExchangeStoreCache,
  markNotificationReadState,
  openTradeDispute,
  resolveTradeDisputeByAdmin,
  reportSeller,
  submitBuyerTradeReview,
  submitSellerReviewResponse,
  upsertUserProfileForAuth,
  uploadTradeEvidence,
} from "@/lib/alpha-exchange-store";
import { adminPurchaseRequestsDestination } from "@/lib/action-destinations";
import { DIRECT_CONTACT_CONTENT_ERROR } from "@/lib/privacy-redaction";
import { subscribeRealtimeEvents, type RealtimeEvent } from "@/lib/realtime";

const publishRealtimeEvent = vi.fn<(event: RealtimeEvent) => void>();
let stopRealtimeObservation: (() => void) | undefined;
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";

const BUYER_ID = "buyer-content-policy";
const SELLER_ID = "seller-content-policy";
const OWNER_ID = "owner-content-policy";
const REQUEST_ID = "trade-content-policy";
const TINY_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=";

function user(id: string, role: UserRole): AlphaExchangeUser {
  const now = new Date().toISOString();
  return {
    id,
    fullName: id,
    email: `${id}@example.test`,
    passwordHash: "test-hash",
    whatsappNumber: "+972500000000",
    role,
    roles: role === "owner" ? ["owner", "admin"] : [role],
    sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    availabilityStatus: "available",
    onlineStatus: "online",
    createdAt: now,
    updatedAt: now,
    preferredNetworks: ["TRC20"],
    preferredPaymentMethods: ["Bank Transfer"],
    profilePhotoUrl: "",
    languages: ["English"],
    bio: "",
    country: "Israel",
    city: "",
    coverBannerUrl: "",
    isFeaturedSeller: false,
    isProfileHidden: false,
    notificationPreferences: { inApp: false, email: false, sms: false },
    emailVerified: true,
    emailVerifiedAt: now,
    verifiedPhone: "+972500000000",
    phoneVerifiedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerPromotionHistory: [],
    sellerAchievements: [],
  };
}

function request(status: PurchaseRequest["status"] = "accepted"): PurchaseRequest {
  const now = new Date().toISOString();
  return {
    id: REQUEST_ID,
    tradeId: "TR-CONTENT-POLICY",
    buyerId: BUYER_ID,
    sellerId: SELLER_ID,
    listingId: "listing-content-policy",
    buyerName: "Buyer",
    usdtAmount: "100",
    fiatAmount: "300",
    currency: "ILS",
    network: "TRC20",
    paymentMethod: "Bank Transfer",
    timeline: [],
    status,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      user(BUYER_ID, "buyer"),
      user(SELLER_ID, "approved_seller"),
      user(OWNER_ID, "owner"),
    ],
    sellerApplications: [],
    marketplaceListings: [{
      id: "listing-content-policy",
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller",
      availableAmount: "1000",
      price: "3",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "10",
      maximumTrade: "1000",
      responseTime: "5 min",
      status: "in_trade",
      activeTradeRequestId: REQUEST_ID,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }] as AlphaExchangeDb["marketplaceListings"],
    purchaseRequests: [request()],
    commissionRecords: [],
    auditLogs: [],
    authSessions: [],
    passwordResetTokens: [],
    notifications: [],
    activityLog: [],
    disputes: [],
    sellerReports: [],
    trustSnapshots: [],
    trustScoreHistory: [],
    tradeEvidenceFiles: [],
    privateBetaInvites: [],
    privateBetaInviteUses: [],
    betaFeedback: [],
    betaAnnouncements: [],
    adminAnnouncementRuns: [],
    sellerReviews: [],
    __runtimeVersion: 0,
  } as AlphaExchangeDb & { __runtimeVersion: number };
}

function snapshot() {
  return globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
}

function reloadStoreFromSnapshot() {
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
}

function publishedDisputeNotices() {
  return vi.mocked(publishRealtimeEvent).mock.calls.flatMap(([event]) =>
    (event.type === "notification.created" || event.type === "notification.updated")
      && event.payload.notification.title === "Dispute opened" ? [event.payload.notification] : []);
}

describe("Trade content policy", () => {
  beforeEach(() => {
    vi.mocked(publishRealtimeEvent).mockClear();
    stopRealtimeObservation?.();
    stopRealtimeObservation = subscribeRealtimeEvents(publishRealtimeEvent);
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    reloadStoreFromSnapshot();
  });

  afterEach(() => {
    stopRealtimeObservation?.();
    stopRealtimeObservation = undefined;
  });

  it("saves buyer and seller feedback without full-snapshot reads or unrelated maintenance", async () => {
    const completed = snapshot().purchaseRequests[0];
    completed.status = "review_open";
    completed.completedAt = new Date().toISOString();
    const repository = await getAlphaExchangeRepository();
    const readSelected = vi.spyOn(repository, "loadSelectedSnapshot").mockImplementation(async () => structuredClone(snapshot()) as never);
    const readFull = vi.spyOn(repository, "loadSnapshot").mockRejectedValue(new Error("Unrelated full snapshot timed out"));
    try {
      const result = await submitBuyerTradeReview({ requestId: REQUEST_ID, buyerUserId: BUYER_ID, rating: 5, comment: "Done" });
      expect(result.review.comment).toBe("Done");
      await expect(submitSellerReviewResponse({ requestId: REQUEST_ID, sellerUserId: SELLER_ID, message: "Thank you" })).resolves.toMatchObject({ sellerReply: "Thank you" });
      expect(readFull).not.toHaveBeenCalled();
      expect(readSelected).toHaveBeenCalledTimes(2);
      expect(snapshot().purchaseRequests[0].buyerReview?.comment).toBe("Done");
    } finally { readSelected.mockRestore(); readFull.mockRestore(); }
  });

  it("rejects direct contact content at close, dispute, report, review, and reply write boundaries", async () => {
    snapshot().purchaseRequests[0]!.status = "pending";
    await expect(closePurchaseRequestManually({
      requestId: REQUEST_ID,
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      reason: "Call 050-123-4567",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    await expect(closePurchaseRequestManually({
      requestId: REQUEST_ID,
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      reason: "No longer available",
      explanation: "Email buyer@example.test",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    snapshot().purchaseRequests[0]!.status = "accepted";
    await expect(openTradeDispute({
      purchaseRequestId: REQUEST_ID,
      openedByUserId: BUYER_ID,
      reason: "Email buyer@example.test",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    await expect(reportSeller({
      reporterUserId: BUYER_ID,
      sellerId: SELLER_ID,
      reason: "WhatsApp https://wa.me/972501234567",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);

    const reviewRequest = snapshot().purchaseRequests[0]!;
    reviewRequest.status = "review_open";
    reviewRequest.completedAt = new Date().toISOString();
    reloadStoreFromSnapshot();
    await expect(submitBuyerTradeReview({
      requestId: REQUEST_ID,
      buyerUserId: BUYER_ID,
      rating: 5,
      comment: "Telegram: @buyer_private",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);

    snapshot().purchaseRequests[0]!.buyerReview = {
      reviewerUserId: BUYER_ID,
      rating: 5,
      comment: "Good trade",
      createdAt: new Date().toISOString(),
      hidden: false,
    };
    reloadStoreFromSnapshot();
    await expect(submitSellerReviewResponse({
      requestId: REQUEST_ID,
      sellerUserId: SELLER_ID,
      message: "mailto:seller@example.test",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);

    expect(snapshot().disputes).toEqual([]);
    expect(snapshot().sellerReports).toEqual([]);
    expect(snapshot().purchaseRequests[0]?.closedAt).toBeUndefined();
    expect(snapshot().purchaseRequests[0]?.sellerResponse).toBeUndefined();
  });

  it("rejects contact-bearing display text during a new server-auth profile upsert", async () => {
    await expect(upsertUserProfileForAuth({
      fullName: "Email buyer@example.test",
      email: "new-auth-profile@example.test",
      whatsappNumber: "",
      emailVerified: true,
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    await expect(activateBuyerOnboardingWithoutPhone({
      userId: BUYER_ID,
      firstName: "Buyer",
      lastName: "User",
      displayName: "Telegram: @buyer_private",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    expect(snapshot().users.some((entry) => entry.email === "new-auth-profile@example.test")).toBe(false);
  });

  it("uses a generated evidence filename in workspace, Trade Room, and download projections", async () => {
    const uploaded = await uploadTradeEvidence({
      purchaseRequestId: REQUEST_ID,
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      side: "buyer",
      fileName: "buyer-050-123-4567@example.test.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: TINY_PNG_BASE64,
    });

    expect(uploaded.request.buyerEvidence?.fileName).toBe("buyer-payment-evidence.png");
    const workspace = await getMyPurchaseRequests(SELLER_ID, "approved_seller");
    const room = await getTradeRoomData({
      purchaseRequestId: REQUEST_ID,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      markMessagesRead: false,
    });
    const downloaded = await downloadTradeEvidenceContent({
      evidenceId: uploaded.request.buyerEvidence!.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
    });

    for (const value of [JSON.stringify(workspace), JSON.stringify(room), downloaded.evidence.fileName]) {
      expect(value).not.toContain("050-123-4567");
      expect(value).not.toContain("example.test");
    }
    expect(room.request.buyerEvidence?.fileName).toBe("buyer-payment-evidence.png");
    expect(downloaded.evidence.fileName).toBe("buyer-payment-evidence.png");
  });

  it("commits simultaneous identical buyer review submissions exactly once", async () => {
    const completed = snapshot().purchaseRequests[0]!;
    snapshot().users.find((entry) => entry.id === SELLER_ID)!.notificationPreferences = { inApp: true, email: false, sms: false };
    completed.status = "review_open";
    completed.completedAt = new Date().toISOString();
    reloadStoreFromSnapshot();

    const submit = () => submitBuyerTradeReview({
      requestId: REQUEST_ID,
      buyerUserId: BUYER_ID,
      rating: 5,
      comment: "Fast and professional trade",
    });
    const [first, replay] = await Promise.all([submit(), submit()]);

    expect(replay.review.id).toBe(first.review.id);
    const saved = snapshot();
    expect(saved.purchaseRequests[0]?.buyerReview).toMatchObject({
      rating: 5,
      comment: "Fast and professional trade",
    });
    expect(saved.auditLogs.filter((entry) => entry.action === "trade_review_submitted")).toHaveLength(1);
    expect(saved.notifications.filter((entry) => entry.title === "Buyer left a review")).toHaveLength(1);
    expect(saved.activityLog.filter((entry) => entry.title === "Review submitted")).toHaveLength(1);
  });

  it("commits simultaneous identical seller review responses exactly once", async () => {
    const completed = snapshot().purchaseRequests[0]!;
    snapshot().users.find((entry) => entry.id === BUYER_ID)!.notificationPreferences = { inApp: true, email: false, sms: false };
    completed.status = "review_open";
    completed.completedAt = new Date().toISOString();
    completed.buyerReview = {
      reviewerUserId: BUYER_ID,
      rating: 5,
      comment: "Fast and professional trade",
      createdAt: new Date().toISOString(),
      hidden: false,
    };
    reloadStoreFromSnapshot();

    const submit = () => submitSellerReviewResponse({
      requestId: REQUEST_ID,
      sellerUserId: SELLER_ID,
      message: "Thank you for the smooth trade",
    });
    const [first, replay] = await Promise.all([submit(), submit()]);

    expect(replay.sellerReply).toBe(first.sellerReply);
    const saved = snapshot();
    expect(saved.purchaseRequests[0]?.sellerResponse?.message).toBe("Thank you for the smooth trade");
    expect(saved.auditLogs.filter((entry) => entry.action === "trade_review_responded")).toHaveLength(1);
    expect(saved.notifications.filter((entry) => entry.title === "Seller replied to your review")).toHaveLength(1);
    expect(saved.activityLog.filter((entry) => entry.title === "Review response sent")).toHaveLength(1);
  });

  it("commits simultaneous identical dispute submissions exactly once", async () => {
    snapshot().purchaseRequests[0]!.status = "payment_sent";
    reloadStoreFromSnapshot();

    const submit = () => openTradeDispute({
      purchaseRequestId: REQUEST_ID,
      openedByUserId: BUYER_ID,
      reason: "Payment confirmation needs admin review",
    });
    const [first, replay] = await Promise.all([submit(), submit()]);

    expect(replay.id).toBe(first.id);
    const saved = snapshot();
    expect(saved.disputes).toHaveLength(1);
    expect(saved.purchaseRequests[0]?.timeline.filter((entry) => entry.type === "dispute_opened")).toHaveLength(1);
    expect(saved.notifications.filter((entry) => entry.title === "Dispute opened")).toHaveLength(3);
    expect(saved.notifications.filter((entry) => entry.title === "Dispute opened").every((entry) => (
      entry.state === "unread" && !entry.isRead && entry.whatsappChannelOnly !== true
    ))).toBe(true);
    expect(saved.notifications.filter((entry) => entry.title === "Dispute opened" && entry.whatsappEvent === "trade_update").map((entry) => entry.userId).sort())
      .toEqual([BUYER_ID, SELLER_ID].sort());
    expect(saved.activityLog.filter((entry) => entry.title === "Dispute opened")).toHaveLength(1);
    const publishedNotices = publishedDisputeNotices().map(notice => notice.id);
    expect(publishedNotices.sort()).toEqual(saved.notifications.filter((entry) => entry.title === "Dispute opened").map((entry) => entry.id).sort());
    expect(vi.mocked(publishRealtimeEvent).mock.calls.filter(([event]) => (
      event.type === "trade.status_changed" && event.payload.request?.id === REQUEST_ID
    ))).toHaveLength(1);
  });

  it.each([[BUYER_ID, "owner"], [SELLER_ID, "admin"]] as const)(
    "publishes one dispute alert for a participant with an extra role (%s, %s)", async (participantId, role) => {
      const account = snapshot().users.find(user => user.id === participantId)!;
      account.roles = [account.role, role];
      snapshot().purchaseRequests[0]!.status = "payment_sent";
      reloadStoreFromSnapshot();

      const input = { purchaseRequestId: REQUEST_ID, openedByUserId: BUYER_ID, reason: "Payment needs review" };
      const dispute = await openTradeDispute(input);
      expect((await openTradeDispute(input)).id).toBe(dispute.id);

      const notices = snapshot().notifications.filter(n => n.title === "Dispute opened");
      expect(notices.map(n => n.userId).sort()).toEqual([BUYER_ID, SELLER_ID, OWNER_ID].sort());
      for (const id of [BUYER_ID, SELLER_ID]) {
        expect(notices.find(n => n.userId === id)).toMatchObject({
          eventKey: `trade-dispute:${dispute.id}:opened:participant:${id}`,
          actionHref: `/trade-room/${REQUEST_ID}`, whatsappEvent: "trade_update",
        });
      }
      expect(notices.find(n => n.userId === OWNER_ID)).toMatchObject({
        eventKey: `trade-dispute:${dispute.id}:opened:admin:${OWNER_ID}`,
        actionHref: adminPurchaseRequestsDestination(REQUEST_ID),
      });
      expect(publishedDisputeNotices().map(n => n.id).sort()).toEqual(notices.map(n => n.id).sort());
    },
  );

  it("allows only one winner when two different buyer disputes are submitted simultaneously", async () => {
    for (const account of snapshot().users) {
      account.notificationPreferences = { inApp: true, email: false, sms: false };
    }
    snapshot().purchaseRequests[0]!.status = "payment_sent";
    reloadStoreFromSnapshot();

    const results = await Promise.allSettled([
      openTradeDispute({
        purchaseRequestId: REQUEST_ID,
        openedByUserId: BUYER_ID,
        reason: "Buyer requests an admin review",
      }),
      openTradeDispute({
        purchaseRequestId: REQUEST_ID,
        openedByUserId: BUYER_ID,
        reason: "Buyer reports a different problem",
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const saved = snapshot();
    expect(saved.disputes).toHaveLength(1);
    expect(saved.purchaseRequests[0]?.timeline.filter((entry) => entry.type === "dispute_opened")).toHaveLength(1);
    expect(saved.notifications.filter((entry) => entry.title === "Dispute opened")).toHaveLength(3);
    expect(saved.activityLog.filter((entry) => entry.title === "Dispute opened")).toHaveLength(1);
    const publishedNotices = publishedDisputeNotices().map(notice => notice.id);
    expect(publishedNotices.sort()).toEqual(saved.notifications.filter((entry) => entry.title === "Dispute opened").map((entry) => entry.id).sort());
    expect(vi.mocked(publishRealtimeEvent).mock.calls.filter(([event]) => (
      event.type === "trade.status_changed" && event.payload.request?.id === REQUEST_ID
    ))).toHaveLength(1);
  });

  it("alerts both participants once when an admin resolves their active trade dispute", async () => {
    snapshot().purchaseRequests[0]!.status = "payment_sent";
    reloadStoreFromSnapshot();
    const dispute = await openTradeDispute({ purchaseRequestId: REQUEST_ID, openedByUserId: BUYER_ID, reason: "Payment needs review" });
    const input = { disputeId: dispute.id, actorUserId: OWNER_ID, actorRole: "owner" as const, resolutionNotes: "Review complete; continue in the Trade Room" };
    await resolveTradeDisputeByAdmin(input);
    await resolveTradeDisputeByAdmin(input);
    const alerts = snapshot().notifications.filter((entry) => entry.title === "Dispute review resolved");
    expect(alerts.map((entry) => entry.userId).sort()).toEqual([BUYER_ID, SELLER_ID].sort());
    expect(alerts.every((entry) => entry.state === "unread" && !entry.isRead && entry.whatsappChannelOnly !== true)).toBe(true);
    expect(alerts.every((entry) => entry.whatsappEvent === "trade_update" && entry.relatedRequestId === REQUEST_ID)).toBe(true);
  });

  it("keeps a second dispute in the same room separate from acknowledged notices and exact retries", async () => {
    snapshot().purchaseRequests[0]!.status = "payment_sent";
    reloadStoreFromSnapshot();
    const cycle = async (reason: string) => {
      const open = { purchaseRequestId: REQUEST_ID, openedByUserId: BUYER_ID, reason };
      const dispute = await openTradeDispute(open);
      expect((await openTradeDispute(open)).id).toBe(dispute.id);
      const resolve = { disputeId: dispute.id, actorUserId: OWNER_ID, actorRole: "owner" as const, resolutionNotes: "Review complete" };
      await resolveTradeDisputeByAdmin(resolve);
      await resolveTradeDisputeByAdmin(resolve);
    };

    await cycle("Payment needs review");
    const first = snapshot().notifications.filter(n => n.category === "dispute");
    expect(first).toHaveLength(5);
    for (const n of first) await markNotificationReadState({ userId: n.userId, notificationId: n.id, isRead: true });
    vi.mocked(publishRealtimeEvent).mockClear();
    await cycle("Please review the new receipt");

    const all = snapshot().notifications.filter(n => n.category === "dispute");
    const fresh = all.filter(n => !n.isRead);
    expect(all.filter(n => n.isRead).map(n => n.id).sort()).toEqual(first.map(n => n.id).sort());
    expect(fresh.filter(n => n.title === "Dispute opened").map(n => n.userId).sort()).toEqual([OWNER_ID, BUYER_ID, SELLER_ID].sort());
    expect(fresh.filter(n => n.title === "Dispute review resolved").map(n => n.userId).sort()).toEqual([BUYER_ID, SELLER_ID].sort());
    expect(fresh.filter(n => n.userId !== OWNER_ID).every(n => n.relatedRequestId === REQUEST_ID && n.actionHref === `/trade-room/${REQUEST_ID}`)).toBe(true);
    expect(new Set(all.map(n => n.eventKey)).size).toBe(10);
    const published = publishRealtimeEvent.mock.calls.flatMap(([event]) => event.type === "notification.created"
      && event.payload.notification.category === "dispute" ? [event.payload.notification.id] : []);
    expect(published.sort()).toEqual(fresh.map(n => n.id).sort());
  });

  it("publishes no dispute notice when persistence fails and publishes each committed notice once after retry", async () => {
    snapshot().purchaseRequests[0]!.status = "payment_sent";
    reloadStoreFromSnapshot();
    const repository = await getAlphaExchangeRepository();
    const persist = repository.saveSnapshot.bind(repository);
    let rejectedDisputeWrites = 0;
    const save = vi.spyOn(repository, "saveSnapshot").mockImplementation(async (db, options) => {
      if (options?.selectedTables?.includes("disputes")) {
        rejectedDisputeWrites += 1;
        throw new Error("Injected dispute persistence failure");
      }
      return persist(db, options);
    });
    const input = { purchaseRequestId: REQUEST_ID, openedByUserId: BUYER_ID, reason: "Payment confirmation needs review" };
    try {
      await expect(openTradeDispute(input)).rejects.toThrow("Injected dispute persistence failure");
      expect(rejectedDisputeWrites).toBe(1);
      expect(snapshot().disputes).toHaveLength(0);
      expect(publishedDisputeNotices()).toHaveLength(0);
    } finally { save.mockRestore(); }
    reloadStoreFromSnapshot();
    await openTradeDispute(input);
    expect(publishedDisputeNotices()).toHaveLength(3);
    expect(publishedDisputeNotices().map(notice => notice.id).sort()).toEqual(snapshot().notifications.filter(notice => notice.title === "Dispute opened").map(notice => notice.id).sort());
  });

  it("redacts legacy close and review content in counterparty workspace, Trade Room, and public seller profile", async () => {
    const legacy = snapshot().purchaseRequests[0]!;
    legacy.status = "review_open";
    legacy.completedAt = new Date().toISOString();
    legacy.closeReason = "Call 050-123-4567";
    legacy.closeExplanation = "Email buyer@example.test";
    legacy.buyerReview = {
      reviewerUserId: BUYER_ID,
      rating: 5,
      comment: "Telegram: @buyer_private",
      createdAt: new Date().toISOString(),
      hidden: false,
    };
    legacy.sellerResponse = {
      responderUserId: SELLER_ID,
      message: "WhatsApp https://wa.me/972501234567",
      createdAt: new Date().toISOString(),
    };
    reloadStoreFromSnapshot();

    const workspace = await getMyPurchaseRequests(SELLER_ID, "approved_seller");
    const room = await getTradeRoomData({
      purchaseRequestId: REQUEST_ID,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      markMessagesRead: false,
    });
    const profile = await getPremiumSellerProfile({
      sellerId: SELLER_ID,
      viewerUserId: BUYER_ID,
      viewerRole: "buyer",
    });
    const serialized = JSON.stringify({ workspace, room, profile });

    expect(serialized).not.toContain("050-123-4567");
    expect(serialized).not.toContain("buyer@example.test");
    expect(serialized).not.toContain("@buyer_private");
    expect(serialized).not.toContain("wa.me");
    expect(serialized).not.toContain("t.me");
  });

  it("projects a legacy cancelled trade on idempotent close retry", async () => {
    const legacy = snapshot().purchaseRequests[0]!;
    legacy.status = "cancelled";
    legacy.closedAt = new Date().toISOString();
    legacy.buyerWhatsapp = "+972 50-123-4567";
    legacy.buyerNotes = "Email buyer@example.test";
    legacy.closeReason = "Call 555-123-4567";
    legacy.closeExplanation = "Telegram: @buyer_private";
    reloadStoreFromSnapshot();

    const repeatedClose = await closePurchaseRequestManually({
      requestId: REQUEST_ID,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      reason: "Already closed",
    });

    const serialized = JSON.stringify(repeatedClose);
    expect(repeatedClose).not.toHaveProperty("buyerWhatsapp");
    expect(repeatedClose).not.toHaveProperty("buyerNotes");
    expect(serialized).not.toContain("050-123-4567");
    expect(serialized).not.toContain("buyer@example.test");
    expect(serialized).not.toContain("555-123-4567");
    expect(serialized).not.toContain("@buyer_private");
  });
});
