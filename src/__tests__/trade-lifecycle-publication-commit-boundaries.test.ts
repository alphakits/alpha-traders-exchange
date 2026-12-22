import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequestStatus, UserRole } from "@/types/alpha-exchange";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import * as realtime from "@/lib/realtime";
import type { RealtimeEvent } from "@/lib/realtime";
import * as logging from "@/lib/structured-logging";
import * as mobilePush from "@/lib/mobile-push";
import * as browserPush from "@/lib/browser-push";
import * as whatsApp from "@/lib/whatsapp-notifications";
import {
  closePurchaseRequestManually, createEconomicNewsNotification, createPurchaseRequest,
  forceCancelTradeByAdmin, forceCloseTradeByOwner, forceCompleteTradeByAdmin,
  getTradeRoomData, invalidateAlphaExchangeStoreCache, openTradeDispute,
  postTradeRoomMessage, postTradeRoomPoke, reconcilePendingTradeTrust,
  resolveTradeDisputeByAdmin, runAlphaExchangeMaintenance, updatePurchaseRequestStatus, updateTradeTerms, updateUserSellerSettings,
} from "@/lib/alpha-exchange-store";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.05, getUsdtIlsReferenceRate: async () => 4 }));
vi.mock("@/lib/rate-limit", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/rate-limit")>(),
  checkSharedRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })) }));

const SELLER_ID = "face-seller-1";
const BUYER_ID = "face-buyer-1";
const OUTSIDER_ID = "face-outsider-1";
const OWNER_ID = "face-owner-1";
const FACE_TO_FACE = "Face-to-Face (Meet in Person)";

function createUser(id: string, role: "owner" | "buyer" | "approved_seller"): AlphaExchangeUser {
  const now = new Date().toISOString();
  const roles: UserRole[] = role === "owner" ? ["owner", "admin"] : [role];
  return {
    id,
    fullName: id,
    email: `${id}@example.test`,
    passwordHash: "hash",
    whatsappNumber: "+972500000000",
    role,
    roles,
    sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    sellerApprovalVerification: role === "approved_seller"
      ? createTestSellerApprovalVerification(now, OWNER_ID)
      : undefined,
    availabilityStatus: "available",
    onlineStatus: "online",
    createdAt: now,
    updatedAt: now,
    preferredNetworks: ["TRC20"],
    preferredPaymentMethods: [FACE_TO_FACE],
    profilePhotoUrl: "",
    languages: ["English"],
    bio: "",
    country: "Israel",
    city: "",
    coverBannerUrl: "",
    isFeaturedSeller: false,
    isProfileHidden: false,
    notificationPreferences: { inApp: true, email: false, sms: false },
    emailVerified: true,
    emailVerifiedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerPromotionHistory: [],
    sellerAchievements: [],
  } as AlphaExchangeUser;
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      createUser(SELLER_ID, "approved_seller"),
      createUser(BUYER_ID, "buyer"),
      createUser(OUTSIDER_ID, "buyer"),
      createUser(OWNER_ID, "owner"),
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
    __runtimeVersion: 0,
  } as AlphaExchangeDb & { __runtimeVersion: number };
}

function currentSnapshot() {
  return globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
}

function seedTrade(input: {
  requestId?: string;
  paymentMethod?: string;
  status?: PurchaseRequestStatus;
  amount?: string;
}) {
  const requestId = input.requestId ?? "face-request-1";
  const listingId = `listing-${requestId}`;
  const status = input.status ?? "accepted";
  const paymentMethod = input.paymentMethod ?? FACE_TO_FACE;
  const amount = input.amount ?? "250";
  const now = new Date().toISOString();
  const isActive = ["accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"].includes(status);
  const snapshot = currentSnapshot();

  snapshot.marketplaceListings.push({
    id: listingId,
    sellerId: SELLER_ID,
    sellerDisplayName: "Face Seller",
    originalAmount: "1000",
    availableAmount: "1000",
    price: "3.20",
    currency: "ILS",
    network: "TRC20",
    bankName: paymentMethod === "Cardless ATM Withdrawal" ? "Bank Hapoalim, Bank Leumi" : undefined,
    paymentMethods: [paymentMethod],
    paymentMethod,
    minimumTrade: "50",
    maximumTrade: "1000",
    status: isActive ? (status === "accepted" ? "matched" : "in_trade") : "active",
    activeTradeRequestId: isActive ? requestId : undefined,
    lockedAt: isActive ? now : undefined,
    createdAt: now,
    updatedAt: now,
  } as never);
  snapshot.purchaseRequests.push({
    id: requestId,
    tradeId: `trade-${requestId}`,
    listingId,
    buyerId: BUYER_ID,
    buyerName: "Face Buyer",
    sellerId: SELLER_ID,
    usdtAmount: amount,
    fiatAmount: String(Number(amount) * 3.2),
    pricePerUsdt: "3.20",
    listingPriceAtRequest: "3.20",
    currency: "ILS",
    network: "TRC20",
    paymentMethod,
    sellerBankAccountId: paymentMethod === "Bank Transfer" ? "demo-bank-account" : undefined,
    sellerBankAccountSnapshot: paymentMethod === "Bank Transfer" ? { accountHolderName: "Demo Seller", bankName: "Bank Leumi", branchNumber: "123", accountNumber: "12345678", accountLast4: "5678" } : undefined,
    status,
    sellerSafetyAcknowledged: true,
    timeline: [],
    createdAt: now,
    updatedAt: now,
  } as never);
  return { requestId, listingId };
}


async function failingSubscriber<T>(types: RealtimeEvent["type"][], action: () => Promise<T>) {
  const delivered: RealtimeEvent[] = [];
  const stopFailing = realtime.subscribeRealtimeEvents(event => {
    if (types.includes(event.type)) throw new Error("Synthetic subscriber details must not enter diagnostics");
  });
  const stopHealthy = realtime.subscribeRealtimeEvents(event => {
    if (types.includes(event.type)) delivered.push(event);
  });
  let result: T | undefined;
  let error: unknown;
  try { result = await action(); } catch (caught) { error = caught; }
  finally { stopFailing(); stopHealthy(); }
  return { result, error, delivered };
}
function completion(requestId: string) {
  return { requestId, actorUserId: SELLER_ID, actorRole: "approved_seller" as const,
    nextStatus: "completed" as const, completionMode: "seller" as const, usdtSentConfirmed: true };
}
function expectAcknowledged(observation: Awaited<ReturnType<typeof failingSubscriber>>, type: RealtimeEvent["type"]) {
  expect(observation.error).toBeUndefined();
  expect(observation.delivered.some(event => event.type === type)).toBe(true);
}

describe("committed trade publication boundaries", () => {
  beforeEach(() => {
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
    vi.spyOn(logging, "logEvent").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("External network is disabled in this synthetic test"); }));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("keeps a saved proposal successful, reaches healthy listeners and does not consume another adjustment on retry", async () => {
    const { requestId } = seedTrade({ status: "accepted" });
    const command = { requestId, actorUserId: SELLER_ID, action: "propose_amount" as const,
      value: "200", expectedUpdatedAt: currentSnapshot().purchaseRequests[0].updatedAt };
    const observed = await failingSubscriber(["trade.status_changed"], () => updateTradeTerms(command));
    expect(currentSnapshot().purchaseRequests[0].termsProposal).toMatchObject({ status: "pending", usdtAmount: "200", fiatAmount: "640.00" });
    expect(currentSnapshot().purchaseRequests[0].amountAdjustmentCount).toBe(1);
    expect(currentSnapshot().auditLogs).toHaveLength(1);
    await expect(updateTradeTerms(command)).rejects.toThrow(/changed|current proposal/);
    expect(currentSnapshot().purchaseRequests[0].amountAdjustmentCount).toBe(1);
    expectAcknowledged(observed, "trade.status_changed");
    expect(logging.logEvent).toHaveBeenCalledWith("warn", expect.objectContaining({ reason: "delivery_failed", metadata: { eventType: "trade.status_changed" } }));
    expect(JSON.stringify(vi.mocked(logging.logEvent).mock.calls)).not.toContain("Synthetic subscriber details");
  });

  it("keeps buyer approval successful without changing accepted amounts or adding history on replay", async () => {
    const { requestId } = seedTrade({ status: "accepted" });
    const proposed = await updateTradeTerms({ requestId, actorUserId: SELLER_ID, action: "propose_amount", value: "200", expectedUpdatedAt: currentSnapshot().purchaseRequests[0].updatedAt });
    const command = { requestId, actorUserId: BUYER_ID, action: "accept_amount" as const, proposalId: proposed.termsProposal!.id };
    const observed = await failingSubscriber(["trade.status_changed"], () => updateTradeTerms(command));
    expect(currentSnapshot().purchaseRequests[0]).toMatchObject({ usdtAmount: "200", fiatAmount: "640.00", amountAdjustmentCount: 1 });
    const after = structuredClone(currentSnapshot());
    await updateTradeTerms(command);
    expect(currentSnapshot().purchaseRequests).toEqual(after.purchaseRequests);
    expect(currentSnapshot().auditLogs).toEqual(after.auditLogs);
    expectAcknowledged(observed, "trade.status_changed");
  });

  it("acknowledges settlement and preserves one commission and one inventory deduction on retry", async () => {
    const { requestId, listingId } = seedTrade({ status: "usdt_sent" });
    const observed = await failingSubscriber(["trade.status_changed"], () => updatePurchaseRequestStatus(completion(requestId)));
    expect(currentSnapshot().purchaseRequests[0]).toMatchObject({ status: "review_open", completedAt: expect.any(String) });
    expect(currentSnapshot().commissionRecords).toHaveLength(1);
    expect(currentSnapshot().commissionRecords[0].commissionAmount).toBe(2.5);
    expect(currentSnapshot().marketplaceListings.find(row => row.id === listingId)?.availableAmount).toBe("750");
    const retry = await updatePurchaseRequestStatus(completion(requestId));
    expect(retry.statusChanged).toBe(false);
    expect(currentSnapshot().commissionRecords).toHaveLength(1);
    expect(currentSnapshot().marketplaceListings[0].availableAmount).toBe("750");
    expectAcknowledged(observed, "trade.status_changed");
  });

  it("archives every satisfied reminder and continues to the committed status event", async () => {
    const { requestId } = seedTrade({ status: "accepted" });
    const now = currentSnapshot().purchaseRequests[0].updatedAt;
    for (const [index, userId] of [BUYER_ID, BUYER_ID].entries()) currentSnapshot().notifications.push({
      id: `reminder-${index}`, userId, category: "trade", centerCategory: "trades", title: "Action required",
      message: "Complete the next trade action", state: "unread", isRead: false,
      reason: "automatic_trade_action_reminder", relatedRequestId: requestId, createdAt: now,
    });
    const observed = await failingSubscriber(["notification.updated", "trade.status_changed"], () => updatePurchaseRequestStatus({
      requestId, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "funds_received",
    }));
    expect(currentSnapshot().purchaseRequests[0].status).toBe("funds_received");
    expect(currentSnapshot().notifications.filter(n => n.id.startsWith("reminder-")).every(n => n.state === "archived")).toBe(true);
    expectAcknowledged(observed, "trade.status_changed");
    expect(observed.delivered.filter(event => event.type === "notification.updated")).toHaveLength(2);
  });

  it("retires the prior trade action only on a committed partial delivery change, never on replay", async () => {
    const { requestId } = seedTrade({ status: "funds_received" });
    const initial = currentSnapshot().purchaseRequests[0];
    initial.feePolicyVersion = "buyer_seller_1pct_v1";
    initial.commissionCalculationVersion = "usdt_6dp_v2";
    initial.fiatAmount = "808.00";
    initial.actionReminderState = { stage: "funds_received", actionStartedAt: initial.updatedAt,
      seller: { userId: SELLER_ID, lastSentAt: initial.updatedAt, reminderCount: 1 } };
    const reminder = (id: string, userId: string, relatedRequestId = requestId) => currentSnapshot().notifications.push({
      id, userId, category: "trade", title: "Action required", message: "Complete the next action",
      reason: "automatic_trade_action_reminder", relatedRequestId, state: "unread", isRead: false, createdAt: initial.updatedAt,
    });
    reminder("seller-action", SELLER_ID);
    reminder("other-room", SELLER_ID, "another-request");
    const report = { requestId, actorUserId: SELLER_ID, action: "report_partial_delivery" as const,
      value: "200", actualCash: "646.40", expectedUpdatedAt: initial.updatedAt };
    const repository = await getAlphaExchangeRepository();
    vi.spyOn(repository, "saveSnapshot").mockRejectedValueOnce(new Error("Synthetic storage rejection"));
    const rejected = await failingSubscriber(["notification.updated"], () => updateTradeTerms(report));
    expect(rejected.error).toMatchObject({ message: "Synthetic storage rejection" });
    expect(rejected.delivered).toHaveLength(0);
    expect(currentSnapshot().notifications.every(row => row.state === "unread")).toBe(true);

    const saved = await failingSubscriber(["notification.updated"], () => updateTradeTerms(report));
    expect(saved.error).toBeUndefined();
    expect(currentSnapshot().notifications.find(row => row.id === "seller-action")).toMatchObject({ state: "archived", isRead: true });
    expect(currentSnapshot().notifications.find(row => row.id === "other-room")?.state).toBe("unread");
    expect(currentSnapshot().purchaseRequests[0].actionReminderState).toBeUndefined();
    expect(saved.delivered).toMatchObject([{ payload: { notification: { id: "seller-action", state: "archived" } } }]);

    const pending = currentSnapshot().purchaseRequests[0];
    reminder("buyer-action", BUYER_ID);
    const marker = { stage: "funds_received" as const, actionStartedAt: pending.termsProposal!.createdAt,
      buyer: { userId: BUYER_ID, lastSentAt: pending.updatedAt, reminderCount: 1 } };
    pending.actionReminderState = marker;
    const replay = await failingSubscriber(["notification.updated", "notification.created"], () => updateTradeTerms(report));
    expect(replay.error).toBeUndefined();
    expect(replay.delivered).toHaveLength(0);
    expect(currentSnapshot().purchaseRequests[0].actionReminderState).toEqual(marker);
    expect(currentSnapshot().notifications.find(row => row.id === "buyer-action")?.state).toBe("unread");
  });

  it("returns a participant's committed close and retains the canonical cancellation on replay", async () => {
    const { requestId } = seedTrade({ status: "pending" });
    const command = { requestId, actorUserId: BUYER_ID, actorRole: "buyer" as const, reason: "Buyer cancelled before payment" };
    const observed = await failingSubscriber(["trade.status_changed"], () => closePurchaseRequestManually(command));
    expect(currentSnapshot().purchaseRequests[0].status).toBe("cancelled");
    const beforeRetry = structuredClone(currentSnapshot());
    await closePurchaseRequestManually(command);
    expect(currentSnapshot().purchaseRequests).toEqual(beforeRetry.purchaseRequests);
    expect(currentSnapshot().commissionRecords).toHaveLength(0);
    expectAcknowledged(observed, "trade.status_changed");
  });

  it("keeps owner cancellation committed and publishes both trade and listing events after a failed listener", async () => {
    const { requestId } = seedTrade({ status: "funds_received" });
    const command = { requestId, actorUserId: OWNER_ID, reason: "Owner reviewed the disputed payment", ownerOnly: true };
    const observed = await failingSubscriber(["trade.status_changed", "listing.status_changed"], () => forceCancelTradeByAdmin(command));
    expect(currentSnapshot().purchaseRequests[0]).toMatchObject({ status: "cancelled", closedByUserId: OWNER_ID });
    expect(currentSnapshot().commissionRecords).toHaveLength(0);
    expect(currentSnapshot().marketplaceListings[0].availableAmount).toBe("1000");
    await forceCancelTradeByAdmin(command);
    expect(currentSnapshot().auditLogs.filter(row => row.details?.startsWith("Owner cancelled trade"))).toHaveLength(1);
    expectAcknowledged(observed, "trade.status_changed");
    expect(observed.delivered.some(event => event.type === "listing.status_changed")).toBe(true);
  });

  it("returns an owner's administrative close without changing settled financial history", async () => {
    const { requestId } = seedTrade({ status: "usdt_sent" });
    await updatePurchaseRequestStatus(completion(requestId));
    const before = structuredClone(currentSnapshot());
    const command = { requestId, actorUserId: OWNER_ID, reason: "Owner reviewed the completed record" };
    const observed = await failingSubscriber(["trade.status_changed"], () => forceCloseTradeByOwner(command));
    expect(currentSnapshot().purchaseRequests[0]).toMatchObject({ status: "review_open", closedByUserId: OWNER_ID, completedAt: before.purchaseRequests[0].completedAt });
    expect(currentSnapshot().commissionRecords).toEqual(before.commissionRecords);
    expect(currentSnapshot().marketplaceListings).toEqual(before.marketplaceListings);
    await forceCloseTradeByOwner(command);
    expect(currentSnapshot().auditLogs.filter(row => row.details?.startsWith("Owner closed the completed trade"))).toHaveLength(1);
    expectAcknowledged(observed, "trade.status_changed");
  });

  it("returns the durable chat message and delivers its notices while exact retries remain duplicate-free", async () => {
    const { requestId } = seedTrade({ status: "accepted" });
    const command = { purchaseRequestId: requestId, actorUserId: BUYER_ID, message: "Ready at the agreed meeting place", clientMessageId: "127c60a4-4f4f-4de5-8e92-a074870d4d52" };
    const observed = await failingSubscriber(["trade.message_created"], () => postTradeRoomMessage(command));
    expect(currentSnapshot().purchaseRequests[0].messages?.filter(m => m.message === command.message)).toHaveLength(1);
    expect(currentSnapshot().notifications.some(n => n.relatedRequestId === requestId)).toBe(true);
    const retry = await postTradeRoomMessage(command);
    expect(retry.created).toBe(false);
    expect(currentSnapshot().purchaseRequests[0].messages?.filter(m => m.message === command.message)).toHaveLength(1);
    expectAcknowledged(observed, "trade.message_created");
  });

  it("returns the room after read receipts commit and does not repeat those receipt events", async () => {
    const { requestId } = seedTrade({ status: "accepted" });
    const sent = await postTradeRoomMessage({ purchaseRequestId: requestId, actorUserId: BUYER_ID, message: "Ready for the agreed exchange" });
    const command = { purchaseRequestId: requestId, actorUserId: SELLER_ID, actorRole: "approved_seller" as const, strongConsistency: true };
    const observed = await failingSubscriber(["trade.message_updated"], () => getTradeRoomData(command));
    expect(currentSnapshot().purchaseRequests[0].messages?.find(m => m.id === sent.message.id)?.readByUserIds).toContain(SELLER_ID);
    const replay = await failingSubscriber(["trade.message_updated"], () => getTradeRoomData(command));
    expect(replay.error).toBeUndefined();
    expect(replay.delivered).toHaveLength(0);
    expectAcknowledged(observed, "trade.message_updated");
  });

  it("returns a saved poke without bypassing the persisted cooldown on retry", async () => {
    const { requestId } = seedTrade({ status: "accepted" });
    const command = { purchaseRequestId: requestId, actorUserId: BUYER_ID, requestHeaders: new Headers() };
    const observed = await failingSubscriber(["trade.message_created"], () => postTradeRoomPoke(command));
    expect(currentSnapshot().purchaseRequests[0].messages).toHaveLength(1);
    await expect(postTradeRoomPoke(command)).rejects.toMatchObject({ code: "POKE_COOLDOWN_ACTIVE" });
    expect(currentSnapshot().purchaseRequests[0].messages).toHaveLength(1);
    expectAcknowledged(observed, "trade.message_created");
  });

  it.each(["open", "resolve"] as const)("keeps a committed dispute %s successful and idempotent", async phase => {
    const { requestId } = seedTrade({ status: "payment_sent" });
    const open = { purchaseRequestId: requestId, openedByUserId: BUYER_ID, reason: "Payment progress needs review" };
    const dispute = phase === "resolve" ? await openTradeDispute(open) : undefined;
    const action = () => phase === "open" ? openTradeDispute(open) : resolveTradeDisputeByAdmin({
      disputeId: dispute!.id, actorUserId: OWNER_ID, actorRole: "owner", resolutionNotes: "Both participants clarified the payment status",
    });
    const observed = await failingSubscriber(["trade.status_changed"], action);
    expect(currentSnapshot().disputes).toHaveLength(1);
    expect(currentSnapshot().disputes[0].status).toBe(phase === "open" ? "open" : "resolved");
    const auditCount = currentSnapshot().auditLogs.length;
    await action();
    expect(currentSnapshot().disputes).toHaveLength(1);
    expect(currentSnapshot().auditLogs).toHaveLength(auditCount);
    expectAcknowledged(observed, "trade.status_changed");
  });

  it("returns a committed purchase request when its creation subscriber fails", async () => {
    const { listingId } = seedTrade({ status: "pending" });
    currentSnapshot().purchaseRequests = [];
    currentSnapshot().marketplaceListings[0].network = "BEP20";
    const observed = await failingSubscriber(["trade.request_created"], () => createPurchaseRequest({
      buyerId: BUYER_ID, actorUserId: BUYER_ID, listingId, buyerName: "Synthetic buyer", usdtAmount: "250",
      buyerReceivingWalletAddress: "0x1111111111111111111111111111111111111111", receivingNetwork: "BEP20",
      paymentMethod: FACE_TO_FACE, safetyAcknowledged: true,
    }));
    expect(currentSnapshot().purchaseRequests).toHaveLength(1);
    expect(currentSnapshot().purchaseRequests[0]).toMatchObject({ status: "pending", usdtAmount: "250" });
    expect(currentSnapshot().commissionRecords).toHaveLength(0);
    expectAcknowledged(observed, "trade.request_created");
  });

  it("publishes seller and monitor alerts once each only after the purchase commits", async () => {
    const { listingId } = seedTrade({ status: "pending" });
    currentSnapshot().purchaseRequests = [];
    currentSnapshot().marketplaceListings[0].network = "BEP20";
    const submit = () => createPurchaseRequest({
      buyerId: BUYER_ID, actorUserId: BUYER_ID, listingId, buyerName: "Synthetic buyer", usdtAmount: "250",
      buyerReceivingWalletAddress: "0x1111111111111111111111111111111111111111", receivingNetwork: "BEP20",
      paymentMethod: FACE_TO_FACE, safetyAcknowledged: true,
    });
    const repository = await getAlphaExchangeRepository();
    vi.spyOn(repository, "saveSnapshot").mockRejectedValueOnce(new Error("Synthetic canonical storage rejection"));
    const alerts: { userId: string; committed: boolean }[] = [];
    const unsubscribe = realtime.subscribeRealtimeEvents(event => {
      if (event.type !== "notification.created" && event.type !== "notification.updated") return;
      const { id, userId, relatedRequestId } = event.payload.notification;
      const snapshot = currentSnapshot();
      alerts.push({
        userId,
        committed: snapshot.purchaseRequests.some(request => request.id === relatedRequestId)
          && snapshot.notifications.some(row => row.id === id && row.userId === userId && row.relatedRequestId === relatedRequestId),
      });
    });
    try {
      await expect(submit()).rejects.toThrow("Synthetic canonical storage rejection");
      expect(alerts).toEqual([]);
      expect(currentSnapshot().purchaseRequests).toHaveLength(0);
      expect(currentSnapshot().notifications).toHaveLength(0);
      await submit();
      expect(alerts).toHaveLength(2);
      expect(alerts).toEqual(expect.arrayContaining([
        { userId: SELLER_ID, committed: true },
        { userId: OWNER_ID, committed: true },
      ]));
    } finally { unsubscribe(); }
  });

  it("keeps a staff seller's request and a staff buyer's acceptance on their participant routes only", async () => {
    const { listingId } = seedTrade({ status: "pending" });
    currentSnapshot().purchaseRequests = [];
    currentSnapshot().marketplaceListings[0].network = "BEP20";
    for (const user of currentSnapshot().users.filter(u => u.id === SELLER_ID || u.id === BUYER_ID)) {
      user.roles = [user.role, "admin"];
    }
    await createPurchaseRequest({
      buyerId: BUYER_ID, actorUserId: BUYER_ID, listingId, buyerName: "Synthetic buyer", usdtAmount: "250",
      buyerReceivingWalletAddress: "0x1111111111111111111111111111111111111111", receivingNetwork: "BEP20",
      paymentMethod: FACE_TO_FACE, safetyAcknowledged: true,
    });
    const requestId = currentSnapshot().purchaseRequests[0].id;
    const notices = (userId: string) => currentSnapshot().notifications.filter(n => n.userId === userId && n.category === "trade");
    expect(notices(SELLER_ID).map(n => n.relatedHref)).toEqual([`/trade-room/${requestId}`]);
    expect(notices(OWNER_ID)).toHaveLength(1);
    await updatePurchaseRequestStatus({ requestId, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted", safetyAcknowledged: true });
    expect(notices(BUYER_ID).map(n => n.relatedHref)).toEqual([`/trade-room/${requestId}`]);
    expect(notices(OWNER_ID).map(n => n.title).sort()).toEqual(["New Trade Request Submitted", "Trade Request Accepted"]);
  });

  it("keeps the overdue alert unique for staff participants while preserving independent monitoring", async () => {
    seedTrade({ status: "usdt_release_pending", paymentMethod: "Bank Transfer" });
    currentSnapshot().purchaseRequests[0].usdtReleaseDeadlineAt = new Date(Date.now() - 60_000).toISOString();
    currentSnapshot().users.find(u => u.id === BUYER_ID)!.roles = ["buyer", "admin"];
    await runAlphaExchangeMaintenance();
    const alerts = currentSnapshot().notifications.filter(n => /overdue/i.test(n.title));
    expect(alerts.filter(n => n.userId === BUYER_ID).map(n => n.title)).toEqual(["Trade overdue"]);
    expect(alerts.filter(n => n.userId === OWNER_ID).map(n => n.title)).toEqual(["Trade overdue alert"]);
  });

  it("returns saved seller presence and retains its recipient scope", async () => {
    currentSnapshot().users.find(user => user.id === SELLER_ID)!.showLastActive = false;
    const observed = await failingSubscriber(["seller.status_changed"], () => updateUserSellerSettings({ userId: SELLER_ID, onlineStatus: "offline" }));
    expect(currentSnapshot().users.find(user => user.id === SELLER_ID)?.onlineStatus).toBe("offline");
    expectAcknowledged(observed, "seller.status_changed");
    expect(observed.delivered[0].recipientUserId).toBe(SELLER_ID);
  });

  it("keeps a committed news notice successful without adding delivery channels or reopening it on retry", async () => {
    const mobile = vi.spyOn(mobilePush, "scheduleMobilePushDelivery").mockImplementation(() => undefined);
    const browser = vi.spyOn(browserPush, "scheduleBrowserPushDelivery").mockImplementation(() => undefined);
    const whatsapp = vi.spyOn(whatsApp, "scheduleWhatsAppNotificationDelivery").mockReturnValue(false);
    const command = { userId: BUYER_ID, eventId: "te-123", titleEn: "Synthetic event", titleAr: "حدث تجريبي", messageEn: "Synthetic update", messageAr: "تحديث تجريبي" };
    const observed = await failingSubscriber(["notification.created"], () => createEconomicNewsNotification(command));
    expect(currentSnapshot().notifications).toHaveLength(1);
    currentSnapshot().notifications[0].isRead = true;
    currentSnapshot().notifications[0].state = "read";
    invalidateAlphaExchangeStoreCache();
    await createEconomicNewsNotification(command);
    expect(currentSnapshot().notifications).toHaveLength(1);
    expect(currentSnapshot().notifications[0].isRead).toBe(true);
    expectAcknowledged(observed, "notification.created");
    expect(mobile).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    expect(whatsapp).not.toHaveBeenCalled();
  });

  it.each(["proposal", "completion", "owner_cancel", "chat", "dispute"] as const)("does not publish the %s result when canonical persistence rejects it", async operation => {
    const { requestId } = seedTrade({ status: operation === "completion" ? "usdt_sent" : operation === "dispute" ? "payment_sent" : "accepted" });
    const before = structuredClone(currentSnapshot());
    const repository = await getAlphaExchangeRepository();
    vi.spyOn(repository, "saveSnapshot").mockRejectedValueOnce(new Error("Synthetic canonical storage rejection"));
    const action: () => Promise<unknown> = () => operation === "proposal" ? updateTradeTerms({ requestId, actorUserId: SELLER_ID, action: "propose_amount", value: "200", expectedUpdatedAt: before.purchaseRequests[0].updatedAt })
      : operation === "completion" ? updatePurchaseRequestStatus(completion(requestId))
      : operation === "owner_cancel" ? forceCancelTradeByAdmin({ requestId, actorUserId: OWNER_ID, reason: "Owner cancellation review", ownerOnly: true })
      : operation === "chat" ? postTradeRoomMessage({ purchaseRequestId: requestId, actorUserId: BUYER_ID, message: "Synthetic pending message" })
      : openTradeDispute({ purchaseRequestId: requestId, openedByUserId: BUYER_ID, reason: "Synthetic payment question" });
    const observed = await failingSubscriber(["trade.status_changed", "trade.message_created", "notification.created", "notification.updated", "listing.status_changed"], action);
    expect(observed.error).toBeInstanceOf(Error);
    expect((observed.error as Error).message).toBe("Synthetic canonical storage rejection");
    expect(observed.delivered).toHaveLength(0);
    expect(currentSnapshot().purchaseRequests).toEqual(before.purchaseRequests);
    expect(currentSnapshot().commissionRecords).toEqual(before.commissionRecords);
    expect(currentSnapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(currentSnapshot().disputes).toEqual(before.disputes);
  });

  it.each(["proposal", "completion", "owner_close"] as const)("acknowledges %s even if the committed dispatcher and diagnostic sink both throw", async operation => {
    const { requestId } = seedTrade({ status: operation === "proposal" ? "accepted" : "usdt_sent" });
    if (operation === "owner_close") await updatePurchaseRequestStatus(completion(requestId));
    vi.spyOn(realtime, "publishIsolatedRealtimeEvent").mockImplementation(() => { throw new Error("Synthetic dispatcher details"); });
    vi.mocked(logging.logEvent).mockImplementation(() => { throw new Error("Synthetic diagnostic failure"); });
    const action = operation === "proposal" ? updateTradeTerms({ requestId, actorUserId: SELLER_ID, action: "propose_amount", value: "200", expectedUpdatedAt: currentSnapshot().purchaseRequests[0].updatedAt })
      : operation === "completion" ? updatePurchaseRequestStatus(completion(requestId))
      : forceCloseTradeByOwner({ requestId, actorUserId: OWNER_ID, reason: "Owner checked the completed record" });
    await expect(action).resolves.toBeTruthy();
    expect(realtime.publishIsolatedRealtimeEvent).toHaveBeenCalled();
    expect(logging.logEvent).toHaveBeenCalled();
    expect(currentSnapshot().purchaseRequests[0].status).toBe(operation === "proposal" ? "accepted" : "review_open");
  });

  it.each(["disabled", "revoked"] as const)("preserves canonical owner denial for a %s account before a close is saved", async authority => {
    const { requestId } = seedTrade({ status: "accepted" });
    const owner = currentSnapshot().users.find(user => user.id === OWNER_ID)!;
    if (authority === "disabled") owner.disabled = true;
    else { owner.role = "buyer"; owner.roles = ["buyer"]; }
    const before = structuredClone(currentSnapshot());
    const observed = await failingSubscriber(["trade.status_changed"], () => forceCloseTradeByOwner({ requestId, actorUserId: OWNER_ID, reason: "Attempt without current authority" }));
    expect(observed.error).toBeInstanceOf(Error);
    expect(observed.delivered).toHaveLength(0);
    expect(currentSnapshot().purchaseRequests).toEqual(before.purchaseRequests);
  });

  it.each([false, true])("keeps owner completion acknowledged while failed deferred trust work remains recoverable (diagnostic throws=%s)", async diagnosticThrows => {
    const { requestId } = seedTrade({ status: "usdt_sent" });
    const repository = await getAlphaExchangeRepository();
    const persist = repository.saveSnapshot.bind(repository);
    const save = vi.spyOn(repository, "saveSnapshot").mockImplementation(async (incoming, options) => {
      if (options?.selectedTables?.includes("trust_snapshots")) throw new Error("Synthetic trust persistence interruption");
      return persist(incoming, options);
    });
    if (diagnosticThrows) vi.mocked(logging.logEvent).mockImplementation(() => { throw new Error("Synthetic diagnostic failure"); });
    let error: unknown;
    try { await forceCompleteTradeByAdmin({ requestId, actorUserId: OWNER_ID, reason: "Owner verified both sides" }); }
    catch (caught) { error = caught; }
    expect(currentSnapshot().purchaseRequests[0].status).toBe("review_open");
    expect(currentSnapshot().purchaseRequests[0].trustReconciliation?.reconciledAt).toBeUndefined();
    const intent = structuredClone(currentSnapshot().purchaseRequests[0].trustReconciliation!);
    expect(intent).toMatchObject({ requestedByUserId: OWNER_ID, requestedAt: expect.any(String) });
    expect(logging.logEvent).toHaveBeenCalledWith("warn", { event: "owner_trade_trust_followup", outcome: "failed", reason: "post_commit_followup_failed" });
    const fees = structuredClone(currentSnapshot().commissionRecords);
    expect(fees).toHaveLength(1);
    save.mockRestore();
    vi.mocked(logging.logEvent).mockImplementation(() => undefined);
    expect(await reconcilePendingTradeTrust()).toEqual({ reconciled: 1 });
    expect(currentSnapshot().purchaseRequests[0].trustReconciliation).toMatchObject({ ...intent, reconciledAt: expect.any(String) });
    expect(currentSnapshot().commissionRecords).toEqual(fees);
    expect(await reconcilePendingTradeTrust()).toEqual({ reconciled: 0 });
    expect(currentSnapshot().marketplaceListings[0].availableAmount).toBe("750");
    expect(error).toBeUndefined();
  });

  it.each(["canonical_save", "disabled_owner", "revoked_owner"] as const)("keeps owner completion failure visible before commit (%s)", async failure => {
    const { requestId } = seedTrade({ status: "usdt_sent" });
    const owner = currentSnapshot().users.find(user => user.id === OWNER_ID)!;
    if (failure === "disabled_owner") owner.disabled = true;
    if (failure === "revoked_owner") { owner.role = "buyer"; owner.roles = ["buyer"]; }
    const before = structuredClone(currentSnapshot());
    const repository = await getAlphaExchangeRepository();
    const save = vi.spyOn(repository, "saveSnapshot");
    if (failure === "canonical_save") save.mockRejectedValueOnce(new Error("Synthetic canonical completion rejection"));
    const observed = await failingSubscriber(["trade.status_changed", "reputation.updated"], () =>
      forceCompleteTradeByAdmin({ requestId, actorUserId: OWNER_ID, reason: "Owner completion attempt" }));
    expect(observed.error).toBeInstanceOf(Error);
    if (failure === "canonical_save") expect((observed.error as Error).message).toBe("Synthetic canonical completion rejection");
    else expect(save).not.toHaveBeenCalled();
    expect(observed.delivered).toHaveLength(0);
    expect(currentSnapshot().purchaseRequests).toEqual(before.purchaseRequests);
    expect(currentSnapshot().commissionRecords).toEqual(before.commissionRecords);
    expect(currentSnapshot().marketplaceListings).toEqual(before.marketplaceListings);
  });

  it("publishes committed deferred reputation to healthy listeners without repeating trust or settlement", async () => {
    const { requestId } = seedTrade({ status: "usdt_sent" });
    const result = await updatePurchaseRequestStatus(completion(requestId));
    const observed = await failingSubscriber(["reputation.updated"], () => result.deferredTrustWrite!());
    expect(currentSnapshot().purchaseRequests[0].trustReconciliation?.reconciledAt).toEqual(expect.any(String));
    const before = structuredClone(currentSnapshot());
    await result.deferredTrustWrite!();
    expect(currentSnapshot()).toEqual(before);
    expectAcknowledged(observed, "reputation.updated");
  });
});
