import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest } from "@/types/alpha-exchange";

const mocks = vi.hoisted(() => ({
  publishRealtimeEvent: vi.fn(() => true),
  scheduleMobilePushDelivery: vi.fn(),
  sendMarketplaceEmail: vi.fn(async () => ({ ok: true as const })),
}));

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtimeEvent: mocks.publishRealtimeEvent,
  publishIsolatedRealtimeEvent: mocks.publishRealtimeEvent,
}));

vi.mock("@/lib/mobile-push", () => ({
  scheduleMobilePushDelivery: mocks.scheduleMobilePushDelivery,
}));

vi.mock("@/lib/marketplace-email-delivery", () => ({
  sendMarketplaceEmail: mocks.sendMarketplaceEmail,
}));

import {
  invalidateAlphaExchangeStoreCache,
  getNotificationsForUser,
  openTradeDispute,
  runTradeActionReminders,
  sanitizePurchaseRequestForActor,
  TRADE_ACTION_REMINDER_INTERVAL_MS,
} from "@/lib/alpha-exchange-store";

const BUYER_ID = "buyer-reminder";
const SELLER_ID = "seller-reminder";
const NOW = new Date("2026-09-10T12:05:00.000Z");
const STALE = new Date(NOW.getTime() - TRADE_ACTION_REMINDER_INTERVAL_MS - 5 * 60_000).toISOString();

function user(id: string, role: "buyer" | "approved_seller", locale: "ar" | "en"): AlphaExchangeUser {
  return {
    id,
    fullName: id === BUYER_ID ? "Buyer Reminder" : "Seller Reminder",
    email: `${id}@example.test`,
    passwordHash: "not-used",
    whatsappNumber: "+972500000000",
    role,
    roles: [role],
    sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    availabilityStatus: "available",
    onlineStatus: "offline",
    createdAt: STALE,
    updatedAt: STALE,
    preferredNetworks: ["TRC20"],
    preferredPaymentMethods: ["Bank Transfer"],
    profilePhotoUrl: "",
    languages: locale === "ar" ? ["Arabic"] : ["English"],
    preferredLocale: locale,
    bio: "",
    country: "Israel",
    city: "",
    coverBannerUrl: "",
    isFeaturedSeller: false,
    isProfileHidden: false,
    // Required trade-safety reminders intentionally survive optional channel
    // preferences, just like the existing lifecycle and manual-Poke emails.
    notificationPreferences: { inApp: false, email: false, sms: false },
    emailVerified: true,
    emailVerifiedAt: STALE,
    verifiedPhone: "+972500000000",
    phoneVerifiedAt: STALE,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerPromotionHistory: [],
    sellerAchievements: [],
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      user(BUYER_ID, "buyer", "ar"),
      user(SELLER_ID, "approved_seller", "en"),
    ],
    sellerApplications: [],
    marketplaceListings: [],
    purchaseRequests: [],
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
    smsDeliveries: [],
    marketplaceEnforcementRecords: [],
    marketplaceEnforcementAuditLog: [],
    __runtimeVersion: 0,
  };
}

function currentSnapshot() {
  return globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
}

function requestForStatus(status: PurchaseRequest["status"], overrides: Partial<PurchaseRequest> = {}): PurchaseRequest {
  const stageFields: Partial<PurchaseRequest> = status === "accepted"
    ? { tradeCreatedAt: STALE }
    : status === "payment_sent"
      ? { tradeCreatedAt: STALE, paymentSentAt: STALE }
      : status === "funds_received"
        ? { tradeCreatedAt: STALE, paymentSentAt: STALE, fundsReceivedAt: STALE }
        : status === "usdt_release_pending"
          ? {
              tradeCreatedAt: STALE,
              paymentSentAt: STALE,
              fundsReceivedAt: STALE,
              usdtReleaseStartedAt: STALE,
              usdtReleaseDeadlineAt: new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS).toISOString(),
            }
          : status === "usdt_sent"
            ? { tradeCreatedAt: STALE, paymentSentAt: STALE, usdtSentAt: STALE }
            : {};
  return {
    id: `request-${status}`,
    tradeId: `trade-${status}`,
    buyerId: BUYER_ID,
    sellerId: SELLER_ID,
    listingId: "listing-reminder",
    buyerName: "Buyer Reminder",
    usdtAmount: "100",
    fiatAmount: "350",
    currency: "ILS",
    network: "TRC20",
    paymentMethod: "Bank Transfer",
    timeline: [],
    status,
    createdAt: STALE,
    updatedAt: STALE,
    ...stageFields,
    ...overrides,
  };
}

function partialReport(): NonNullable<PurchaseRequest["termsProposal"]> {
  return {
    id: "report-1", kind: "amount_correction", status: "pending", createdAt: NOW.toISOString(),
    usdtAmount: "80", fiatAmount: "280", pricePerUsdt: "3.50",
    partialDelivery: { originalUsdtAmount: "100", originalFiatAmount: "350", currency: "ILS", reportedAgainst: STALE },
  };
}

describe("automatic hourly Trade Room action reminders", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    mocks.sendMarketplaceEmail.mockResolvedValue({ ok: true });
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("archives the outstanding instruction on dispute and pauses hourly alerts until resolution", async () => {
    const trade = requestForStatus("funds_received", { paymentMethod: "Face-to-Face (Meet in Person)" });
    currentSnapshot().purchaseRequests.push(trade);
    await runTradeActionReminders({ now: NOW });
    const first = currentSnapshot().notifications[0]!;
    expect(first).toMatchObject({ userId: SELLER_ID, state: "unread", messageEn: expect.stringContaining("Send USDT") });

    vi.clearAllMocks();
    await openTradeDispute({ purchaseRequestId: trade.id, openedByUserId: BUYER_ID, reason: "Amount needs review" });
    expect(currentSnapshot().notifications.filter(n => n.category === "dispute").map(n => n.userId).sort())
      .toEqual([BUYER_ID, SELLER_ID]);
    expect(currentSnapshot().notifications.find(n => n.id === first.id)).toMatchObject({ state: "archived", isRead: true });
    expect(mocks.publishRealtimeEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: "notification.updated", payload: { notification: expect.objectContaining({ id: first.id, state: "archived" }) },
    }));
    expect(mocks.scheduleMobilePushDelivery).toHaveBeenCalledTimes(2);
    vi.clearAllMocks();
    const now = new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
    expect(await runTradeActionReminders({ now })).toMatchObject({ notificationsCreated: 0, emailsSent: 0 });
    expect(mocks.sendMarketplaceEmail).not.toHaveBeenCalled();
    expect(mocks.scheduleMobilePushDelivery).not.toHaveBeenCalled();

    currentSnapshot().disputes[0]!.status = "resolved";
    expect(await runTradeActionReminders({ now })).toMatchObject({ notificationsCreated: 1, emailsSent: 1 });
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledWith(expect.objectContaining({
      recipientId: SELLER_ID, idempotencyKey: expect.stringMatching(/:seller:2$/),
    }));
  });

  it("discards a stale reminder claim when a dispute commits before the write", async () => {
    const trade = requestForStatus("funds_received", { paymentMethod: "Face-to-Face (Meet in Person)" });
    currentSnapshot().purchaseRequests.push(trade);
    const repository = await getAlphaExchangeRepository();
    const stale = await repository.loadSnapshot();
    await openTradeDispute({ purchaseRequestId: trade.id, openedByUserId: BUYER_ID, reason: "Review delivery" });
    vi.clearAllMocks();
    const read = vi.spyOn(repository, "loadSnapshot").mockResolvedValueOnce(stale);
    try {
      expect(await runTradeActionReminders({ now: NOW })).toMatchObject({ notificationsCreated: 0, emailsSent: 0 });
      expect(read).toHaveBeenCalled();
      expect(currentSnapshot().disputes[0]?.status).toBe("open");
      expect(currentSnapshot().notifications.map(n => n.category)).toEqual(["dispute", "dispute"]);
      expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
      expect(mocks.scheduleMobilePushDelivery).not.toHaveBeenCalled();
      expect(mocks.sendMarketplaceEmail).not.toHaveBeenCalled();
    } finally { read.mockRestore(); }
  });

  it("hides legacy unread instructions in a paused room without changing the saved inbox", async () => {
    const trade = requestForStatus("funds_received", { paymentMethod: "Face-to-Face (Meet in Person)" });
    currentSnapshot().purchaseRequests.push(trade);
    await runTradeActionReminders({ now: NOW });
    const first = currentSnapshot().notifications[0]!;
    await openTradeDispute({ purchaseRequestId: trade.id, openedByUserId: BUYER_ID, reason: "Review delivery" });
    const saved = currentSnapshot().notifications.find(n => n.id === first.id)!;
    Object.assign(saved, { state: "unread", isRead: false, archivedAt: undefined });
    invalidateAlphaExchangeStoreCache();
    const inbox = await getNotificationsForUser({ userId: SELLER_ID, includeActivity: false });
    expect(inbox.notifications.map(n => n.category)).toEqual(["dispute"]);
    expect(inbox.unreadCount).toBe(1);
    expect(currentSnapshot().notifications.find(n => n.id === first.id)?.state).toBe("unread");
  });

  it("pauses a disputed partial delivery without blocking an unrelated room for the same users", async () => {
    const trade = requestForStatus("funds_received", {
      paymentMethod: "Face-to-Face (Meet in Person)", termsProposal: partialReport(),
    });
    const other = requestForStatus("payment_sent");
    currentSnapshot().purchaseRequests.push(trade, other);
    await openTradeDispute({ purchaseRequestId: trade.id, openedByUserId: BUYER_ID, reason: "Review delivery" });
    vi.clearAllMocks();
    const now = new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
    expect(await runTradeActionReminders({ now })).toMatchObject({ notificationsCreated: 1, emailsSent: 1 });
    expect(currentSnapshot().notifications.filter(n => n.reason === "automatic_trade_action_reminder")
      .map(n => n.relatedRequestId)).toEqual([other.id]);
    expect(mocks.scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledWith(expect.objectContaining({
      recipientId: SELLER_ID, actionPath: `/trade-room/${other.id}`,
    }));
  });

  it("counts idle requests without loading the full store or publishing", async () => {
    const repository = await getAlphaExchangeRepository();
    const probe = seedDb();
    probe.users = [];
    probe.purchaseRequests.push(
      requestForStatus("pending", { actionReminderState: { stage: "pending", actionStartedAt: STALE,
        seller: { userId: SELLER_ID, lastSentAt: STALE, reminderCount: 1 } } }),
      requestForStatus("accepted", { tradeCreatedAt: NOW.toISOString() }),
    );
    vi.spyOn(repository, "loadTradeReminderProbe").mockResolvedValue(probe);
    const read = vi.spyOn(repository, "loadSnapshot");
    const save = vi.spyOn(repository, "saveSnapshot");
    expect(await runTradeActionReminders({ now: NOW })).toEqual({
      activeTradesChecked: 2, notificationsCreated: 0, emailsSent: 0, emailFailures: 0,
    });
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(mocks.sendMarketplaceEmail).not.toHaveBeenCalled();
    expect(mocks.scheduleMobilePushDelivery).not.toHaveBeenCalled();
  });

  it("rechecks a due probe against canonical state before claiming anything", async () => {
    const repository = await getAlphaExchangeRepository();
    const probe = seedDb();
    probe.users = [];
    probe.purchaseRequests.push(requestForStatus("accepted"));
    vi.spyOn(repository, "loadTradeReminderProbe").mockResolvedValue(probe);
    const read = vi.spyOn(repository, "loadSnapshot");
    currentSnapshot().purchaseRequests.push(requestForStatus("completed"));
    expect(await runTradeActionReminders({ now: NOW })).toMatchObject({ activeTradesChecked: 0, notificationsCreated: 0 });
    expect(read).toHaveBeenCalled();
    expect(mocks.sendMarketplaceEmail).not.toHaveBeenCalled();
  });

  it.each(["positive", "failed", "incomplete"])("keeps critical retries on a %s probe", async mode => {
    const repository = await getAlphaExchangeRepository();
    const request = requestForStatus("payment_sent", {
      actionReminderState: { stage: "payment_sent", actionStartedAt: STALE,
        seller: { userId: SELLER_ID, lastSentAt: STALE, reminderCount: 1 } },
    });
    currentSnapshot().purchaseRequests.push(request);
    const probe = vi.spyOn(repository, "loadTradeReminderProbe");
    if (mode === "failed") probe.mockRejectedValue(new Error("probe unavailable"));
    else probe.mockResolvedValue(mode === "incomplete" ? null : { ...seedDb(), users: [], purchaseRequests: [structuredClone(request)] });
    expect(await runTradeActionReminders({ now: NOW })).toMatchObject({ notificationsCreated: 1, emailsSent: 1 });
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["pending", SELLER_ID],
    ["accepted", BUYER_ID],
    ["payment_sent", SELLER_ID],
    ["funds_received", SELLER_ID],
    ["usdt_release_pending", SELLER_ID],
    ["usdt_sent", SELLER_ID],
  ] as const)("targets only the participant responsible during %s", async (status, recipientUserId) => {
    currentSnapshot().purchaseRequests.push(requestForStatus(status));

    const result = await runTradeActionReminders({ now: NOW });

    expect(result).toEqual({
      activeTradesChecked: 1,
      notificationsCreated: 1,
      emailsSent: 1,
      emailFailures: 0,
    });
    expect(currentSnapshot().notifications).toHaveLength(1);
    expect(currentSnapshot().notifications[0]).toMatchObject({
      userId: recipientUserId,
      state: "unread",
      reason: "automatic_trade_action_reminder",
      actionHref: `/trade-room/request-${status}`,
      actionLabel: "Open Trade Room",
      titleAr: status === "pending" ? "تذكير بمراجعة طلب الصفقة" : "إجراء مطلوب في صفقتك",
    });
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledWith(expect.objectContaining({
      event: "trade_action_reminder",
      to: `${recipientUserId}@example.test`,
      actionPath: `/trade-room/request-${status}`,
    }));
    expect(mocks.scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
  });

  it("waits a full hour, deduplicates retries, and repeats critical payment reminders only after another full hour", async () => {
    currentSnapshot().purchaseRequests.push(requestForStatus("payment_sent"));

    await runTradeActionReminders({ now: NOW });
    await runTradeActionReminders({ now: NOW });
    expect(currentSnapshot().notifications).toHaveLength(1);
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(1);

    const almostNextHour = new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS - 1);
    vi.setSystemTime(almostNextHour);
    await runTradeActionReminders({ now: almostNextHour });
    expect(currentSnapshot().notifications).toHaveLength(1);

    const nextHour = new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
    vi.setSystemTime(nextHour);
    await runTradeActionReminders({ now: nextHour });
    expect(currentSnapshot().notifications).toHaveLength(2);
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(2);
    expect(currentSnapshot().purchaseRequests[0]?.actionReminderState?.seller?.reminderCount).toBe(2);
  });

  it.each(["pending", "accepted"] as const)("sends one reminder per unchanged pre-payment decision in %s", async status => {
    currentSnapshot().purchaseRequests.push(requestForStatus(status));
    await runTradeActionReminders({ now: NOW });
    await runTradeActionReminders({ now: new Date(NOW.getTime() + 4 * TRADE_ACTION_REMINDER_INTERVAL_MS) });
    expect(currentSnapshot().notifications).toHaveLength(1);
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["pending", "counter_offer", "counteroffer"],
    ["pending", "amount_correction", "different amount"],
    ["accepted", "amount_correction", "different amount"],
  ] as const)("waits for the buyer's decision on a %s %s", async (status, kind, expected) => {
    const proposal = { id: "proposal-1", kind, status: "pending" as const, pricePerUsdt: "3.30", usdtAmount: "100", fiatAmount: "330", createdAt: NOW.toISOString() };
    currentSnapshot().purchaseRequests.push(requestForStatus(status, { termsProposal: proposal }));
    const due = new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
    expect((await runTradeActionReminders({ now: new Date(due.getTime() - 1) })).notificationsCreated).toBe(0);
    expect((await runTradeActionReminders({ now: due })).notificationsCreated).toBe(1);
    expect(currentSnapshot().notifications[0]).toMatchObject({
      userId: BUYER_ID, titleEn: "Trade terms to review", titleAr: "تذكير بمراجعة شروط الصفقة",
      messageEn: expect.stringContaining(expected), priority: "normal",
    });
    expect(currentSnapshot().notifications[0].messageEn).not.toMatch(/payment proof|payment sent|take action now/i);
    const later = new Date(due.getTime() + 2 * TRADE_ACTION_REMINDER_INTERVAL_MS);
    expect((await runTradeActionReminders({ now: later })).notificationsCreated).toBe(0);
    const request = currentSnapshot().purchaseRequests[0]!;
    request.termsProposal = { ...proposal, status: "withdrawn", resolvedAt: later.toISOString() };
    expect((await runTradeActionReminders({ now: later })).notificationsCreated).toBe(0);
    const resumed = new Date(later.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
    expect((await runTradeActionReminders({ now: resumed })).notificationsCreated).toBe(1);
    expect(currentSnapshot().notifications[0].userId).toBe(status === "accepted" ? BUYER_ID : SELLER_ID);
    expect(currentSnapshot().purchaseRequests[0].actionReminderState?.actionStartedAt).toBe(later.toISOString());
  });

  it.each(["funds_received", "usdt_release_pending", "usdt_sent"] as const)(
    "reminds only the current participant once per partial delivery decision in %s", async stage => {
      const report = partialReport();
      currentSnapshot().purchaseRequests.push(requestForStatus(stage, {
        tradeId: "TRD-A121", paymentMethod: "Face-to-Face (Meet in Person)", termsProposal: report,
      }));
      const due = new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
      expect((await runTradeActionReminders({ now: new Date(due.getTime() - 1) })).notificationsCreated).toBe(0);
      expect((await runTradeActionReminders({ now: due })).notificationsCreated).toBe(1);
      expect(currentSnapshot().notifications[0]).toMatchObject({
        userId: BUYER_ID, priority: "normal", actionHref: `/trade-room/request-${stage}`,
        messageEn: expect.stringContaining("Review both reported amounts"), messageAr: expect.stringContaining("راجع المبلغين"),
      });
      expect(mocks.sendMarketplaceEmail).toHaveBeenCalledWith(expect.objectContaining({
        recipientId: BUYER_ID, idempotencyKey: expect.stringContaining(":buyer:1:partial:report-1"),
      }));
      const confirmed = new Date(due.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
      expect((await runTradeActionReminders({ now: confirmed })).notificationsCreated).toBe(0);

      const stored = currentSnapshot().purchaseRequests[0]!;
      stored.termsProposal = { ...report, status: "accepted", resolvedAt: confirmed.toISOString() };
      stored.usdtAmount = report.usdtAmount;
      stored.fiatAmount = report.fiatAmount;
      const next = new Date(confirmed.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
      expect((await runTradeActionReminders({ now: new Date(next.getTime() - 1) })).notificationsCreated).toBe(0);
      expect((await runTradeActionReminders({ now: next })).notificationsCreated).toBe(1);
      expect(currentSnapshot().notifications[0]).toMatchObject({
        userId: SELLER_ID, priority: "normal", actionHref: `/trade-room/request-${stage}`,
        messageEn: expect.stringContaining("before completing"), messageAr: expect.stringContaining("قبل إتمام"),
      });
      expect(mocks.sendMarketplaceEmail).toHaveBeenLastCalledWith(expect.objectContaining({
        recipientId: SELLER_ID, idempotencyKey: expect.stringContaining(":seller:1:partial:report-1"),
      }));
      for (const alert of currentSnapshot().notifications) {
        expect(alert.messageEn).not.toMatch(/send|release|transfer/i);
        expect(alert.messageAr).not.toMatch(/أرسل|إرسال|تحويل/);
      }
      expect((await runTradeActionReminders({ now: new Date(next.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS) })).notificationsCreated).toBe(0);
      expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(2);
      expect(mocks.scheduleMobilePushDelivery).toHaveBeenCalledTimes(2);
    },
  );

  it("starts a fresh reminder interval when a confirmed partial delivery is marked sent", async () => {
    const report = { ...partialReport(), status: "accepted" as const, createdAt: STALE, resolvedAt: NOW.toISOString() };
    currentSnapshot().purchaseRequests.push(requestForStatus("funds_received", {
      paymentMethod: "Face-to-Face (Meet in Person)", termsProposal: report,
      usdtAmount: report.usdtAmount, fiatAmount: report.fiatAmount,
    }));
    const first = NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS;
    expect((await runTradeActionReminders({ now: new Date(first) })).notificationsCreated).toBe(1);
    const sentAt = new Date(first + 60_000);
    const stored = currentSnapshot().purchaseRequests[0]!;
    stored.status = "usdt_sent";
    stored.usdtSentAt = sentAt.toISOString();
    stored.actionReminderState = undefined;
    const dueAt = sentAt.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS;
    expect((await runTradeActionReminders({ now: new Date(dueAt - 1) })).notificationsCreated).toBe(0);
    expect((await runTradeActionReminders({ now: new Date(dueAt) })).notificationsCreated).toBe(1);
    expect(currentSnapshot().purchaseRequests[0]!.actionReminderState?.actionStartedAt).toBe(sentAt.toISOString());
    expect(mocks.sendMarketplaceEmail).toHaveBeenLastCalledWith(expect.objectContaining({
      recipientId: SELLER_ID, idempotencyKey: expect.stringContaining(":usdt_sent:" + sentAt.getTime() + ":seller:1:partial:report-1"),
    }));
  });

  it("suppresses unsafe partial delivery reminders for invalid, declined or withdrawn reports", async () => {
    const report = { ...partialReport(), createdAt: STALE };
    const overrides: Partial<PurchaseRequest>[] = [
      { termsProposal: { ...report, kind: "counter_offer" } },
      { termsProposal: { ...report, createdAt: "invalid" } },
      { termsProposal: { ...report, status: "accepted" } },
      { termsProposal: { ...report, status: "accepted", resolvedAt: "invalid" } },
      { termsProposal: { ...report, status: "declined", resolvedAt: NOW.toISOString() } },
      { termsProposal: { ...report, status: "withdrawn", resolvedAt: NOW.toISOString() } },
      { paymentMethod: "Bank Transfer" }, { status: "accepted" },
    ];
    currentSnapshot().purchaseRequests.push(...overrides.map((override, index) => requestForStatus("funds_received", {
      id: `invalid-${index}`, paymentMethod: "Face-to-Face (Meet in Person)", termsProposal: report, ...override,
    })));
    expect((await runTradeActionReminders({ now: new Date(NOW.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS) })).notificationsCreated).toBe(0);
    expect(mocks.sendMarketplaceEmail).not.toHaveBeenCalled();
    expect(mocks.scheduleMobilePushDelivery).not.toHaveBeenCalled();
  });

  it("does not let chat activity, reconnects, or refresh timestamps postpone the required action", async () => {
    currentSnapshot().purchaseRequests.push(requestForStatus("accepted", {
      updatedAt: new Date(NOW.getTime() - 10_000).toISOString(),
      messages: [{
        id: "message-recent",
        purchaseRequestId: "request-accepted",
        kind: "user",
        senderUserId: SELLER_ID,
        senderRole: "approved_seller",
        message: "Still here",
        createdAt: new Date(NOW.getTime() - 10_000).toISOString(),
        readByUserIds: [SELLER_ID],
      }],
    }));

    const result = await runTradeActionReminders({ now: NOW });

    expect(result.notificationsCreated).toBe(1);
    expect(currentSnapshot().notifications[0]?.userId).toBe(BUYER_ID);
  });

  it("starts a fresh one-hour clock after a real lifecycle action and changes the recipient", async () => {
    currentSnapshot().purchaseRequests.push(requestForStatus("accepted"));
    await runTradeActionReminders({ now: NOW });

    const actionAt = new Date(NOW.getTime() + 5 * 60_000);
    const stored = currentSnapshot().purchaseRequests[0]!;
    stored.status = "payment_sent";
    stored.paymentSentAt = actionAt.toISOString();
    stored.updatedAt = actionAt.toISOString();

    const tooEarly = new Date(actionAt.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS - 1);
    vi.setSystemTime(tooEarly);
    await runTradeActionReminders({ now: tooEarly });
    expect(currentSnapshot().notifications).toHaveLength(1);

    const due = new Date(actionAt.getTime() + TRADE_ACTION_REMINDER_INTERVAL_MS);
    vi.setSystemTime(due);
    await runTradeActionReminders({ now: due });
    expect(currentSnapshot().notifications).toHaveLength(2);
    expect(currentSnapshot().notifications[0]?.userId).toBe(SELLER_ID);
    expect(currentSnapshot().purchaseRequests[0]?.actionReminderState).toMatchObject({
      stage: "payment_sent",
      seller: { userId: SELLER_ID, reminderCount: 1 },
    });
  });

  it("reminds only the buyer to confirm the next Face-to-Face cash step", async () => {
    currentSnapshot().purchaseRequests.push(requestForStatus("accepted", {
      paymentMethod: "Face-to-Face (Meet in Person)",
    }));

    const result = await runTradeActionReminders({ now: NOW });

    expect(result.notificationsCreated).toBe(1);
    expect(currentSnapshot().notifications[0]).toMatchObject({
      userId: BUYER_ID,
      message: expect.stringContaining("No photo is required"),
    });
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(1);
  });

  it("stops immediately for completed, closed, or timed-out trades", async () => {
    currentSnapshot().purchaseRequests.push(
      requestForStatus("review_open", { completedAt: STALE }),
      requestForStatus("accepted", { id: "request-closed", closedAt: STALE }),
      requestForStatus("payment_sent", { id: "request-timeout", timedOutAt: STALE }),
    );

    const result = await runTradeActionReminders({ now: NOW });

    expect(result.notificationsCreated).toBe(0);
    expect(currentSnapshot().notifications).toHaveLength(0);
    expect(mocks.sendMarketplaceEmail).not.toHaveBeenCalled();
  });

  it("atomically prevents duplicate notification and email sends from concurrent cron invocations", async () => {
    currentSnapshot().purchaseRequests.push(requestForStatus("payment_sent"));

    await Promise.all([
      runTradeActionReminders({ now: NOW }),
      runTradeActionReminders({ now: NOW }),
    ]);

    expect(currentSnapshot().notifications).toHaveLength(1);
    expect(mocks.sendMarketplaceEmail).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleMobilePushDelivery).toHaveBeenCalledTimes(1);
  });

  it("never exposes server-owned reminder delivery markers in Trade Room payloads", async () => {
    currentSnapshot().purchaseRequests.push(requestForStatus("accepted"));
    await runTradeActionReminders({ now: NOW });
    const stored = currentSnapshot().purchaseRequests[0]!;

    expect(stored.actionReminderState).toBeTruthy();
    expect(sanitizePurchaseRequestForActor(stored, BUYER_ID, "buyer").actionReminderState).toBeUndefined();
    expect(sanitizePurchaseRequestForActor(stored, "admin-1", "admin").actionReminderState).toBeUndefined();
  });
});
