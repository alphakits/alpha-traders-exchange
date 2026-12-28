import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest, PurchaseRequestStatus, UserRole } from "@/types/alpha-exchange";

const mocks = vi.hoisted(() => ({
  checkSharedRateLimit: vi.fn(),
  publishRealtimeEvent: vi.fn(),
}));

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

vi.mock("@/lib/rate-limit", () => ({
  checkSharedRateLimit: mocks.checkSharedRateLimit,
}));


vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));

import {
  getMyPurchaseRequests,
  getTradeRoomData,
  invalidateAlphaExchangeStoreCache,
  markNotificationReadState,
  postTradeRoomMessage,
  postTradeRoomPoke,
  sanitizeNotificationForClient,
  updateNotificationState,
} from "@/lib/alpha-exchange-store";
import { DIRECT_CONTACT_CONTENT_ERROR } from "@/lib/privacy-redaction";
import { publicAccountId } from "@/lib/public-account-identity";
import { OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH } from "@alpha-traders/contracts";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { encryptCardlessCredential } from "@/lib/cardless-credential-crypto";
import { subscribeRealtimeEvents } from "@/lib/realtime";

let stopRealtimeObservation: (() => void) | undefined;

const BUYER_ID = "buyer-1";
const SELLER_ID = "seller-1";
const OUTSIDER_ID = "outsider-1";
const ADMIN_ID = "admin-1";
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
    roles: role === "admin" ? ["admin", "buyer"] : [role],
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

function trade(id: string, status: PurchaseRequestStatus = "accepted"): PurchaseRequest {
  const now = new Date().toISOString();
  return {
    id,
    tradeId: `TR-${id}`,
    buyerId: BUYER_ID,
    sellerId: SELLER_ID,
    listingId: "listing-1",
    buyerName: "Buyer",
    buyerWhatsapp: "+972500000000",
    buyerNotes: "",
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

function seedDb(requests = [trade("trade-1")]): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      user(BUYER_ID, "buyer"),
      user(SELLER_ID, "approved_seller"),
      user(OUTSIDER_ID, "buyer"),
      user(ADMIN_ID, "admin"),
      user("owner-1", "owner"),
    ],
    sellerApplications: [],
    marketplaceListings: [],
    purchaseRequests: requests,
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

describe("Trade Room participant communication", () => {
  beforeEach(() => {
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
    mocks.publishRealtimeEvent.mockReset();
    stopRealtimeObservation?.();
    stopRealtimeObservation = subscribeRealtimeEvents(mocks.publishRealtimeEvent);
    mocks.checkSharedRateLimit.mockReset();
    mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0, reason: null });
  });
  afterEach(() => {
    stopRealtimeObservation?.();
    stopRealtimeObservation = undefined;
  });

  const meetingPoint = { version: 1, latitude: 32.123456, longitude: 35.654321, source: "meeting_point" } as const;
  it.each([BUYER_ID, SELLER_ID])("lets only the actual participant %s share a face-to-face location without changing financial terms", async actorUserId => {
    const request = snapshot().purchaseRequests[0]!; request.paymentMethod = "Face-to-Face (Meet in Person)";
    const before = { amount: request.usdtAmount, fiat: request.fiatAmount, status: request.status };
    const posted = await postTradeRoomMessage({ purchaseRequestId: request.id, actorUserId, message: "", location: meetingPoint });
    expect(posted.message.location).toEqual(meetingPoint);
    const counterpartId = actorUserId === BUYER_ID ? SELLER_ID : BUYER_ID;
    const room = await getTradeRoomData({ purchaseRequestId: request.id, actorUserId: counterpartId, actorRole: counterpartId === BUYER_ID ? "buyer" : "approved_seller", markMessagesRead: false });
    expect(room.messages.some(message => message.location?.latitude === meetingPoint.latitude)).toBe(true);
    const after = snapshot().purchaseRequests[0]!;
    expect({ amount: after.usdtAmount, fiat: after.fiatAmount, status: after.status }).toEqual(before);
    expect(snapshot().commissionRecords).toHaveLength(0);
    expect(JSON.stringify(snapshot().notifications)).not.toContain("32.123456");
    expect(JSON.stringify(snapshot().notifications)).not.toContain("35.654321");
  });
  it.each([BUYER_ID, SELLER_ID])("delivers a labelled alternate wallet from %s without changing settlement", async actorUserId => {
    const trade = snapshot().purchaseRequests[0]!;
    Object.assign(trade, { paymentMethod: "Face-to-Face", network: "TRC20" });
    const message = "BEP20: 0x1234567890abcdef1234567890abcdef12345678";
    await postTradeRoomMessage({ purchaseRequestId: trade.id, actorUserId, message });
    const buyerReceives = actorUserId === SELLER_ID;
    const room = await getTradeRoomData({ purchaseRequestId: trade.id, actorUserId: buyerReceives ? BUYER_ID : SELLER_ID,
      actorRole: buyerReceives ? "buyer" : "approved_seller", markMessagesRead: false });
    expect(room.messages.map(item => item.message)).toContain(message);
    expect(snapshot().purchaseRequests[0]?.network).toBe("TRC20");
    for (const invalid of ["BEP20: 050-123-4567", message + " https://wa.me/1234567"]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: trade.id, actorUserId, message: invalid })).rejects.toThrow();
    }
  });

  it.each([BUYER_ID, SELLER_ID])("shows a replacement wallet from %s after the original across reloads and retries", async actorUserId => {
    const trade = snapshot().purchaseRequests[0]!;
    Object.assign(trade, { paymentMethod: "Face-to-Face", network: "TRC20" });
    const first = "BEP20: 0x1234567890abcdef1234567890abcdef12345678";
    const replacement = "BEP20: 0xaaaa567890abcdef1234567890abcdef12345678";
    const input = { purchaseRequestId: trade.id, actorUserId };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await postTradeRoomMessage({ ...input, message: first });
      const correction = { ...input, message: replacement, clientMessageId: "00000000000000000000000000000001" };
      expect((await postTradeRoomMessage(correction)).created).toBe(true);
      const notificationCount = snapshot().notifications.length;
      expect((await postTradeRoomMessage(correction)).created).toBe(false);
      expect(snapshot().notifications).toHaveLength(notificationCount);
      invalidateAlphaExchangeStoreCache();
      const buyerReceives = actorUserId === SELLER_ID;
      const room = await getTradeRoomData({ purchaseRequestId: trade.id, actorUserId: buyerReceives ? BUYER_ID : SELLER_ID,
        actorRole: buyerReceives ? "buyer" : "approved_seller", markMessagesRead: false });
      expect(room.messages.map(item => item.message)).toEqual([first, replacement]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves the order of historical corrections written with an identical timestamp", async () => {
    const trade = snapshot().purchaseRequests[0]!;
    trade.paymentMethod = "Face-to-Face";
    const original = "BEP20: 0x1234567890abcdef1234567890abcdef12345678";
    const correction = "BEP20: 0xaaaa567890abcdef1234567890abcdef12345678";
    for (const message of [original, correction]) {
      await postTradeRoomMessage({ purchaseRequestId: trade.id, actorUserId: BUYER_ID, message });
    }
    const saved = snapshot().purchaseRequests[0]!.messages!;
    saved[1].createdAt = saved[0].createdAt;
    invalidateAlphaExchangeStoreCache();
    for (const markMessagesRead of [false, true]) {
      const room = await getTradeRoomData({ purchaseRequestId: trade.id, actorUserId: SELLER_ID, actorRole: "approved_seller", markMessagesRead });
      expect(room.messages.map(item => item.message)).toEqual([original, correction]);
    }
  });

  it.each(["Bank Transfer", "Cardless ATM Withdrawal"])("rejects direct API location sharing on %s", async paymentMethod => {
    snapshot().purchaseRequests[0]!.paymentMethod = paymentMethod;
    for (const actorUserId of [BUYER_ID, SELLER_ID, "owner-1"]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, message: "", location: meetingPoint })).rejects.toThrow();
    }
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(0);
  });
  it.each(["pending", "completed", "review_open", "locked", "cancelled", "declined"] as const)("rejects new locations in %s trades", async status => {
    Object.assign(snapshot().purchaseRequests[0]!, { paymentMethod: "Face-to-Face", status });
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "", location: meetingPoint })).rejects.toThrow();
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(0);
  });
  it.each([OUTSIDER_ID, ADMIN_ID, "owner-1"])("does not permit non-participant %s to send a location", async actorUserId => {
    snapshot().purchaseRequests[0]!.paymentMethod = "Face-to-Face";
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, message: "", location: meetingPoint })).rejects.toThrow();
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(0);
  });
  it("keeps locations idempotent, checks changed coordinates, and allows safe replay after completion", async () => {
    snapshot().purchaseRequests[0]!.paymentMethod = "Face-to-Face";
    const input = { purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "", location: meetingPoint, clientMessageId: "11111111111111111111111111111111" };
    expect((await postTradeRoomMessage(input)).created).toBe(true);
    expect((await postTradeRoomMessage(input)).created).toBe(false);
    await expect(postTradeRoomMessage({ ...input, location: { ...meetingPoint, latitude: 33 } })).rejects.toThrow();
    Object.assign(snapshot().purchaseRequests[0]!, { status: "review_open", completedAt: new Date().toISOString() });
    invalidateAlphaExchangeStoreCache();
    expect((await postTradeRoomMessage(input)).created).toBe(false);
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(1);
    expect(snapshot().notifications).toHaveLength(1);
  });
  it("does not turn the location attachment into a phone/link bypass", async () => {
    snapshot().purchaseRequests[0]!.paymentMethod = "Face-to-Face";
    for (const input of [
      { message: "0501234567", location: meetingPoint },
      { message: "https://wa.me/972501234567", location: meetingPoint },
      { message: "", location: { ...meetingPoint, label: "0501234567" } },
      { message: "", location: { ...meetingPoint, url: "https://wa.me/1234567" } },
      { message: "", location: { ...meetingPoint, latitude: "0501234567" } },
      { message: "", location: null },
    ]) await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, ...input })).rejects.toThrow();
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(0);
  });
  it("limits each participant to five location sends per minute without blocking ordinary chat", async () => {
    snapshot().purchaseRequests[0]!.paymentMethod = "Face-to-Face";
    for (let i = 0; i < 5; i++) await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "", location: meetingPoint });
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "", location: meetingPoint })).rejects.toThrow("Please wait a minute");
    expect((await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "Meet by the main entrance." })).created).toBe(true);
    expect((await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: SELLER_ID, message: "", location: meetingPoint })).created).toBe(true);
  });

  it("locks both participants out of unaccepted offers, including direct API text, wallet and attachment writes", async () => {
    snapshot().purchaseRequests[0]!.status = "pending";
    for (const actorUserId of [BUYER_ID, SELLER_ID]) {
      for (const input of [{ message: "hello" }, { message: "TRC20" }, { message: "", imageUrl: "data:image/png;base64," + TINY_PNG_BASE64 }]) {
        await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, ...input })).rejects.toMatchObject({ code: "trade-chat-pending" });
      }
    }
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it.each([BUYER_ID, SELLER_ID])("lets %s share a wallet or network after acceptance without making contact details or ATM codes shareable", async actorUserId => {
    const address = "0x1234567890abcdef1234567890abcdef12345678";
    const saved = snapshot().purchaseRequests[0]!;
    Object.assign(saved, { paymentMethod: "Cardless ATM Withdrawal", network: "BEP20" });
    for (const message of ["BEP20", address, "BEP20: " + address]) {
      expect((await postTradeRoomMessage({ purchaseRequestId: saved.id, actorUserId, message })).created).toBe(true);
    }
    const other = actorUserId === BUYER_ID ? SELLER_ID : BUYER_ID;
    const room = await getTradeRoomData({ purchaseRequestId: saved.id, actorUserId: other, actorRole: other === BUYER_ID ? "buyer" : "approved_seller", markMessagesRead: false });
    expect(room.messages.map(m => m.message)).toEqual(expect.arrayContaining(["BEP20", address, "BEP20: " + address]));
    for (const message of ["BEP20: 050-123-4567", "BEP20: " + address + " code 123456", "code 123456", "https://wa.me/972501234567"]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: saved.id, actorUserId, message })).rejects.toThrow();
    }
    await expect(postTradeRoomMessage({ purchaseRequestId: saved.id, actorUserId: OUTSIDER_ID, message: address })).rejects.toThrow();
    expect(snapshot().purchaseRequests[0]!.messages).toHaveLength(3);
  });

  it("lets the canonical owner address both participants without changing trade terms or status", async () => {
    const before = { ...snapshot().purchaseRequests[0] };
    const input = { purchaseRequestId: "trade-1", actorUserId: "owner-1", message: "Please confirm the next step here.", clientMessageId: "abcdefabcdefabcdefabcdefabcdefab" };
    const result = await postTradeRoomMessage(input);
    expect(result.message.senderRole).toBe("owner");
    expect(result.message.senderUserId).toBe("owner-1");
    expect(result.notificationRecipientUserIds).toEqual([BUYER_ID, SELLER_ID]);
    expect(snapshot().notifications.map(n => n.userId).sort()).toEqual([BUYER_ID, SELLER_ID].sort());
    const after = snapshot().purchaseRequests[0];
    expect(after.status).toBe(before.status);
    expect(after.usdtAmount).toBe(before.usdtAmount);

    const replay = await postTradeRoomMessage(input);
    expect(replay.created).toBe(false);
    expect(replay.notificationRecipientUserIds).toEqual([]);
    expect(snapshot().notifications).toHaveLength(2);
  });

  it("persists a Buyer message with one generic, recipient-only Seller notification", async () => {
    const posted = await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      message: "Private payment details should never be copied to a bell notification.",
    });

    const saved = snapshot();
    expect(saved.purchaseRequests[0]?.messages).toHaveLength(1);
    expect(posted.notificationRecipientUserId).toBe(SELLER_ID);
    expect(posted.notificationRecipientUserIds).toEqual([SELLER_ID]);
    expect(saved.notifications).toHaveLength(1);
    expect(saved.notifications[0]).toMatchObject({
      userId: SELLER_ID,
      title: "New Trade Room message",
      message: "You have a new message in your active Alpha Exchange trade.",
      titleEn: "New Trade Room message 💬",
      titleAr: "رسالة جديدة في غرفة الصفقة 💬",
      messageEn: "There’s a message for you in the Trade Room. Open the chat to read it.",
      messageAr: "وصلتك رسالة في غرفة الصفقة. افتح المحادثة لقراءتها.",
      reason: "trade_room_message",
      actionHref: "/trade-room/trade-1#chat",
    });
    expect(saved.notifications[0]?.message).not.toContain("Private payment details");
    expect(saved.notifications.some((entry) => entry.userId === BUYER_ID)).toBe(false);
    expect(mocks.publishRealtimeEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "trade.message_created" }));
    expect(mocks.publishRealtimeEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "notification.created" }));
  });

  it("preserves verified Owner contact details on both participant reads without putting them in alerts", async () => {
    const message = "Call 050-123-4567, email support@example.test, WhatsApp https://wa.me/972501234567 or https://example.test/help.";
    await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message });
    for (const [actorUserId, actorRole] of [[BUYER_ID, "buyer"], [SELLER_ID, "approved_seller"]] as const) {
      const room = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId, actorRole, markMessagesRead: false });
      expect(room.messages[0]?.message).toBe(message);
      expect(room.request.messages?.[0]?.message).toBe(message);
    }
    expect(snapshot().notifications).toHaveLength(2);
    expect(JSON.stringify(snapshot().notifications)).not.toContain("050-123-4567");
    expect(JSON.stringify(snapshot().notifications)).not.toContain("wa.me");
  });

  it("keeps participant message bounds while allowing a bounded long Owner message", async () => {
    for (const actorUserId of [BUYER_ID, SELLER_ID]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, message: "a".repeat(1201) })).rejects.toThrow("Message is too long.");
    }
    const message = "a".repeat(OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH);
    expect((await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message })).message.message).toBe(message);
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message: message + "a" })).rejects.toThrow("Message is too long.");
  });

  it("does not grant the Owner exemption to an admin participant or disabled Owner", async () => {
    const saved = snapshot();
    saved.users.find(user => user.id === BUYER_ID)!.role = "admin";
    saved.users.find(user => user.id === "owner-1")!.disabled = true;
    invalidateAlphaExchangeStoreCache();
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "Call 050-123-4567" })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message: "Call 050-123-4567" })).rejects.toThrow("not allowed");
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
  });

  it("rechecks Owner authority when it is revoked before the canonical message commit", async () => {
    snapshot().users.find(user => user.id === BUYER_ID)!.roles = ["buyer", "owner"];
    invalidateAlphaExchangeStoreCache();
    const repository = await getAlphaExchangeRepository();
    const save = repository.saveSnapshot.bind(repository);
    const intercepted = vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (db, options) => {
      const actor = snapshot().users.find(user => user.id === BUYER_ID)!;
      actor.role = "buyer";
      actor.roles = ["buyer"];
      (snapshot() as AlphaExchangeDb & { __runtimeVersion: number }).__runtimeVersion += 1;
      return save(db, options);
    });
    try {
      await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "Call 050-123-4567" })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
      expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
      expect(snapshot().notifications).toHaveLength(0);
      expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
    } finally { intercepted.mockRestore(); }
  });

  it("lets an Owner who is also a buyer send ordinary contact messages without sharing ATM credentials", async () => {
    const saved = snapshot();
    saved.users.find(user => user.id === BUYER_ID)!.roles = ["buyer", "owner"];
    saved.purchaseRequests[0]!.paymentMethod = "Cardless ATM Withdrawal";
    invalidateAlphaExchangeStoreCache();
    const message = "WhatsApp https://wa.me/972501234567 or call 050-123-4567";
    const posted = await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message });
    expect(posted.message.senderRole).toBe("owner");
    expect(posted.notificationRecipientUserIds).toEqual([SELLER_ID]);
    expect(snapshot().purchaseRequests[0]?.status).toBe("accepted");
    for (const actorUserId of [BUYER_ID, "owner-1"]) {
      for (const unsafe of ["Code 123-456", "Code ١٢٣٤٥٦", message + " code 12 34 56"]) {
        await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, message: unsafe })).rejects.toMatchObject({ code: "cardless-code-chat-blocked" });
      }
    }
    const room = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId: SELLER_ID, actorRole: "approved_seller", markMessagesRead: false });
    expect(room.messages[0]?.message).toBe(message);
  });

  it.each([
    "Withdrawal code: 0501234567",
    "Withdrawal code: +0501234567",
    "Withdrawal code: + (050)1234567",
    "The code is: 050-123-4567",
    "Withdrawal code: (050)1234567",
    "0501234567 is the withdrawal code",
    "رمز السحب: 0501234567",
    "رمز السحب: +٠٥٠١٢٣٤٥٦٧",
    "كود السحب هو ٠٥٠١٢٣٤٥٦٧",
    "رمز السحب: https://wa.me/0501234567",
  ])("blocks an Owner's explicit ATM credential even when it resembles contact information: %s", async (message) => {
    snapshot().purchaseRequests[0]!.paymentMethod = "Cardless ATM Withdrawal";
    snapshot().users.find(user => user.id === BUYER_ID)!.roles = ["buyer", "owner"];
    invalidateAlphaExchangeStoreCache();
    for (const actorUserId of ["owner-1", BUYER_ID]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, message }))
        .rejects.toMatchObject({ code: "cardless-code-chat-blocked" });
    }
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it.each(["legacy", "details"])("blocks an Owner's known protected ATM code in contact text (%s payload)", async (format) => {
    const request = snapshot().purchaseRequests[0]!;
    request.paymentMethod = "Cardless ATM Withdrawal";
    request.status = "payment_sent";
    const messageId = "protected-code";
    const payload = format === "legacy" ? "0501234567" : JSON.stringify({
      withdrawalCode: "0501234567", verificationKind: "id_number", verificationValue: "123456789",
    });
    request.messages = [{ id: messageId, purchaseRequestId: request.id, kind: "user", senderUserId: BUYER_ID,
      senderRole: "buyer", credentialKind: "cardless_code", confidential: true,
      message: encryptCardlessCredential(payload, request.id, messageId), createdAt: request.createdAt, readByUserIds: [BUYER_ID] }];
    invalidateAlphaExchangeStoreCache();
    for (const message of ["Call 0501234567", "WhatsApp https://wa.me/0501234567", "Call 050-123-4567", "Call (050)1234567", "Call 0501234567 1"]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: request.id, actorUserId: "owner-1", message }))
        .rejects.toMatchObject({ code: "cardless-code-chat-blocked" });
    }
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("keeps ordinary Owner phone, email and link sharing available in ATM trades", async () => {
    snapshot().purchaseRequests[0]!.paymentMethod = "Cardless ATM Withdrawal";
    invalidateAlphaExchangeStoreCache();
    const message = "Use the protected withdrawal code action. Call +0501234567, email support@example.test, or WhatsApp https://wa.me/972501234567. Help: https://example.test/help";
    const posted = await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message });
    expect(posted.message.message).toBe(message);
    for (const actorUserId of [BUYER_ID, SELLER_ID]) {
      await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId, message }))
        .rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    }
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
    expect(snapshot().purchaseRequests[0]?.status).toBe("accepted");
  });

  it("keeps closed-trade and attachment validation in force for the Owner", async () => {
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message: "Contact", imageUrl: "https://wa.me/972501234567" })).rejects.toThrow("attachments must be");
    snapshot().purchaseRequests[0]!.closedAt = new Date().toISOString();
    invalidateAlphaExchangeStoreCache();
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: "owner-1", message: "Call 050-123-4567" })).rejects.toMatchObject({ code: "trade-chat-closed" });
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
  });

  it("does not unredact contact details in a forged legacy Owner message", async () => {
    snapshot().purchaseRequests[0]!.messages = [{ id: "forged", purchaseRequestId: "trade-1", kind: "user", senderUserId: BUYER_ID, senderRole: "owner", message: "Call 050-123-4567", createdAt: new Date().toISOString(), readByUserIds: [] }];
    invalidateAlphaExchangeStoreCache();
    const room = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId: SELLER_ID, actorRole: "approved_seller", markMessagesRead: false });
    expect(JSON.stringify(room)).not.toContain("050-123-4567");
  });

  it("delivers the reverse Seller-to-Buyer alert even when in-app preferences are disabled", async () => {
    const posted = await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: SELLER_ID,
      message: "I have reviewed the update.",
    });

    expect(posted.notificationRecipientUserId).toBe(BUYER_ID);
    expect(posted.notificationRecipientUserIds).toEqual([BUYER_ID]);
    expect(snapshot().notifications).toEqual([
      expect.objectContaining({ userId: BUYER_ID, reason: "trade_room_message" }),
    ]);
    expect(snapshot().notifications.some((entry) => entry.userId === SELLER_ID)).toBe(false);
  });

  it("does not treat chat as the required lifecycle action or clear the hourly reminder clock", async () => {
    const request = snapshot().purchaseRequests[0]!;
    request.inactivityWarningSentAt = "2026-09-10T10:00:00.000Z";
    request.actionReminderState = {
      stage: "accepted",
      actionStartedAt: "2026-09-10T09:00:00.000Z",
      buyer: {
        userId: BUYER_ID,
        lastSentAt: "2026-09-10T10:00:00.000Z",
        reminderCount: 1,
      },
    };

    await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      message: "I am still reviewing the payment step.",
    });

    expect(snapshot().purchaseRequests[0]?.inactivityWarningSentAt).toBe("2026-09-10T10:00:00.000Z");
    expect(snapshot().purchaseRequests[0]?.actionReminderState).toMatchObject({
      stage: "accepted",
      buyer: { reminderCount: 1 },
    });
  });

  it("durably marks counterparty messages Seen and publishes the receipt to the sender", async () => {
    const posted = await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      clientMessageId: "c6902851-51ae-4cbf-9ebf-08d5109a5244",
      message: "Please confirm you can see this message.",
    });
    mocks.publishRealtimeEvent.mockClear();

    const sellerRoom = await getTradeRoomData({
      purchaseRequestId: "trade-1",
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      markMessagesRead: true,
      strongConsistency: true,
    });
    invalidateAlphaExchangeStoreCache();
    const buyerRoom = await getTradeRoomData({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      markMessagesRead: false,
      strongConsistency: true,
    });

    expect(sellerRoom.messages[0]).toMatchObject({
      id: posted.message.id,
      deliveredAt: expect.any(String),
      seenAt: expect.any(String),
    });
    expect(sellerRoom.messages[0]?.readByUserIds).toEqual(expect.arrayContaining([BUYER_ID, SELLER_ID]));
    expect(buyerRoom.messages[0]?.readByUserIds).toEqual(expect.arrayContaining([BUYER_ID, SELLER_ID]));
    expect(mocks.publishRealtimeEvent).toHaveBeenCalledWith({
      type: "trade.message_updated",
      payload: { requestId: "trade-1", messageIds: [posted.message.id] },
    });
  });

  it("does not let an admin monitoring the room impersonate a counterparty Seen receipt", async () => {
    await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      clientMessageId: "5e77010a-cb86-441e-8f42-372bc31ab459",
      message: "Waiting for the seller.",
    });
    mocks.publishRealtimeEvent.mockClear();

    const adminRoom = await getTradeRoomData({
      purchaseRequestId: "trade-1",
      actorUserId: ADMIN_ID,
      actorRole: "admin",
      markMessagesRead: true,
      strongConsistency: true,
    });

    expect(adminRoom.messages[0]?.readByUserIds).toEqual([BUYER_ID]);
    expect(adminRoom.messages[0]?.seenAt).toBeUndefined();
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("marks only displayed message IDs, preserving unread messages and ordinary room reads", async () => {
    const first = await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "First message" });
    const second = await postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "Newer message" });
    const before = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId: SELLER_ID, actorRole: "approved_seller", markMessagesRead: false });
    expect(before.messages.every(message => !message.seenAt)).toBe(true);
    const room = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId: SELLER_ID, actorRole: "approved_seller", markMessagesRead: true, readMessageIds: [first.message.id, "message-in-another-trade"], strongConsistency: true });
    expect(room.messages.find(message => message.id === first.message.id)?.readByUserIds).toContain(SELLER_ID);
    expect(room.messages.find(message => message.id === second.message.id)?.readByUserIds).not.toContain(SELLER_ID);
    expect(snapshot().purchaseRequests[0].messages).toHaveLength(2);
  });

  it("provides canonical public chat IDs even for sellers trading as buyers", async () => {
    const buyer = snapshot().users.find(user => user.id === BUYER_ID)!;
    buyer.fullName = "Private Buyer Name"; buyer.sellerStatus = "approved_seller";
    const seller = snapshot().users.find(user => user.id === SELLER_ID)!;
    seller.fullName = "Private Seller Name";
    const room = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId: SELLER_ID, actorRole: "approved_seller", markMessagesRead: false });
    expect(room.counterpart.buyerPublicId).toBe(publicAccountId(buyer));
    expect(room.counterpart.sellerPublicId).toBe(publicAccountId(seller));
    expect(JSON.stringify(room.counterpart)).not.toContain("Private");
    expect(JSON.stringify(room.counterpart)).not.toContain("972500000000");
  });

  it("persists one exact message and notification when an uncertain request is retried", async () => {
    const input = {
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      clientMessageId: "3f96c1ce-50a1-4ec8-83ac-4f4138f5d963",
      message: "Please confirm the bank reference inside this room.",
    };

    const first = await postTradeRoomMessage(input);
    const replay = await postTradeRoomMessage(input);

    expect(first.created).toBe(true);
    expect(replay.created).toBe(false);
    expect(replay.message.id).toBe(first.message.id);
    expect(first.message.clientMessageId).toBe(input.clientMessageId);
    expect(replay.message.clientMessageId).toBe(input.clientMessageId);
    const roomBeforeAcknowledgement = await getTradeRoomData({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, actorRole: "buyer" });
    expect(roomBeforeAcknowledgement.messages[0]?.clientMessageId).toBe(input.clientMessageId);
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
    expect(snapshot().notifications).toHaveLength(1);
    expect(mocks.publishRealtimeEvent.mock.calls.map(([event]) => event.type)).toEqual([
      "trade.message_created",
      "notification.created",
    ]);
  });

  it("keeps simultaneous Buyer and Seller messages without losing either write", async () => {
    const [buyerMessage, sellerMessage] = await Promise.all([
      postTradeRoomMessage({
        purchaseRequestId: "trade-1",
        actorUserId: BUYER_ID,
        clientMessageId: "6d096980-8b69-4f5e-9ce0-acb0cc7f7c40",
        message: "Buyer concurrent message",
      }),
      postTradeRoomMessage({
        purchaseRequestId: "trade-1",
        actorUserId: SELLER_ID,
        clientMessageId: "3e7447c4-d75f-4255-9d35-686764154c2f",
        message: "Seller concurrent message",
      }),
    ]);

    expect(buyerMessage.created).toBe(true);
    expect(sellerMessage.created).toBe(true);
    expect(snapshot().purchaseRequests[0]?.messages?.map((entry) => entry.message).sort()).toEqual([
      "Buyer concurrent message",
      "Seller concurrent message",
    ]);
    expect(snapshot().notifications).toHaveLength(2);
    expect(new Set(snapshot().notifications.map((entry) => entry.userId))).toEqual(new Set([BUYER_ID, SELLER_ID]));
  });

  it("keeps chat alerts coalesced while preserving reads on retries and reopening only for a new message", async () => {
    const first = await postTradeRoomMessage({
      purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "First message", clientMessageId: "9b4b62e9-a8b8-4f3b-9989-111111111111",
    });
    const saved = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const notice = saved.notifications.find(item => item.userId === SELLER_ID)!;
    const acknowledged = await markNotificationReadState({ userId: SELLER_ID, notificationId: notice.id, isRead: true }) as AlphaExchangeDb["notifications"][number];
    await postTradeRoomMessage({
      purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "First message", clientMessageId: "9b4b62e9-a8b8-4f3b-9989-111111111111",
    });
    expect((globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb).notifications.find(item => item.id === notice.id)!.isRead).toBe(true);
    await postTradeRoomMessage({
      purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "Second message", clientMessageId: "9b4b62e9-a8b8-4f3b-9989-222222222222",
    });
    const current = (globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb).notifications.filter(item => item.userId === SELLER_ID);
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({ id: notice.id, isRead: false, state: "unread" });
    expect(Date.parse(current[0].updatedAt!)).toBeGreaterThan(Date.parse(acknowledged.updatedAt!));
    expect(first).toBeTruthy();
  });

  it.each(["read", "archived"] as const)("marks only the manual unread revision after %s and clears it on a new chat", async previous => {
    const first = { purchaseRequestId: "trade-1", actorUserId: BUYER_ID, message: "First message", clientMessageId: "9b4b62e9-a8b8-4f3b-9989-111111111111" };
    await postTradeRoomMessage(first);
    const target = { userId: SELLER_ID, notificationId: snapshot().notifications[0].id };
    await updateNotificationState({ ...target, state: previous });
    if (previous === "read") await markNotificationReadState({ ...target, isRead: false });
    else await updateNotificationState({ ...target, state: "unread" });
    const restored = snapshot().notifications[0];
    expect(restored).toMatchObject({ state: "unread", isRead: false, manualUnreadAt: restored.updatedAt });
    expect(sanitizeNotificationForClient(restored)).not.toHaveProperty("manualUnreadAt");
    expect((await postTradeRoomMessage(first)).created).toBe(false);
    expect(snapshot().notifications[0].manualUnreadAt).toBe(restored.updatedAt);
    await postTradeRoomMessage({ ...first, message: "Next message", clientMessageId: "9b4b62e9-a8b8-4f3b-9989-222222222222" });
    const latest = snapshot().notifications[0];
    expect(latest.id).toBe(target.notificationId);
    expect(latest.eventKey).not.toBe(restored.eventKey);
    expect(latest.manualUnreadAt).toBeUndefined();
    expect(Date.parse(latest.updatedAt!)).toBeGreaterThan(Date.parse(restored.updatedAt!));
  });

  it("retains 100 alternating Buyer/Seller messages with unique exact-once deliveries", async () => {
    for (let index = 0; index < 100; index += 1) {
      await postTradeRoomMessage({
        purchaseRequestId: "trade-1",
        actorUserId: index % 2 === 0 ? BUYER_ID : SELLER_ID,
        clientMessageId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        message: `Durability message ${index + 1}`,
      });
    }

    const saved = snapshot();
    const messages = saved.purchaseRequests[0]?.messages ?? [];
    expect(messages).toHaveLength(100);
    expect(new Set(messages.map((entry) => entry.id)).size).toBe(100);
    expect(new Set(messages.map((entry) => entry.message)).size).toBe(100);
    // Rapid chat alerts intentionally coalesce into one current notification
    // per recipient, while every durable message and realtime update remains.
    expect(saved.notifications).toHaveLength(2);
    expect(new Set(saved.notifications.map((entry) => entry.userId))).toEqual(new Set([BUYER_ID, SELLER_ID]));
    expect(mocks.publishRealtimeEvent.mock.calls
      .map(([event]) => event.type)
      .filter((type) => type === "notification.created" || type === "notification.updated")).toHaveLength(100);
  });

  it("keeps 100 completed trades accessible to both the Buyer and Seller", async () => {
    const completedTrades = Array.from({ length: 100 }, (_, index) => ({
      ...trade(`completed-${index + 1}`, "completed"),
      completedAt: new Date(Date.now() - index * 1_000).toISOString(),
    }));
    globalThis.__alphaExchangeMemorySnapshot = seedDb(completedTrades) as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();

    const [buyerHistory, sellerHistory] = await Promise.all([
      getMyPurchaseRequests(BUYER_ID, "buyer"),
      getMyPurchaseRequests(SELLER_ID, "approved_seller"),
    ]);

    expect(buyerHistory).toHaveLength(100);
    expect(sellerHistory).toHaveLength(100);
    expect(new Set(buyerHistory.map((entry) => entry.id)).size).toBe(100);
    expect(new Set(sellerHistory.map((entry) => entry.id)).size).toBe(100);
  });

  it("rejects an outsider and a nonparticipant admin from posting Trade Room messages", async () => {
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: OUTSIDER_ID, message: "spoof" }))
      .rejects.toThrow("not allowed");
    await expect(postTradeRoomMessage({ purchaseRequestId: "trade-1", actorUserId: ADMIN_ID, message: "spoof" }))
      .rejects.toThrow("not allowed");
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
  });

  it("rejects direct contact sharing in Trade Room chat before it persists or notifies a counterparty", async () => {
    const blockedMessages = [
      "Call me on 050-123-4567",
      "Email buyer@example.test",
      "WhatsApp https://wa.me/972501234567",
      "Telegram: @buyer_private",
    ];

    for (const message of blockedMessages) {
      await expect(postTradeRoomMessage({
        purchaseRequestId: "trade-1",
        actorUserId: BUYER_ID,
        message,
      })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    }

    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("keeps normal payment references, wallets, and transaction hashes usable in Trade Room chat", async () => {
    const posted = await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      message: "Sent 250 USDT to 0x52908400098527886E0F7030069857D2E4169EE7; tx 5d41402abc4b2a76b9719d911017c592.",
    });

    expect(posted.message.message).toContain("250 USDT");
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
  });

  it("blocks obfuscated Cardless ATM codes from ordinary chat for both participants", async () => {
    const saved = snapshot();
    saved.purchaseRequests[0]!.paymentMethod = "Cardless ATM";
    saved.purchaseRequests[0]!.status = "payment_sent";
    globalThis.__alphaExchangeMemorySnapshot = saved as never;
    invalidateAlphaExchangeStoreCache();

    for (const message of [
      "12 34 56",
      "123-456",
      "١٢٣٤٥٦",
      "۱۲۳۴۵۶",
      "１２３４５６",
      "12\u200B34\u206056",
    ]) {
      await expect(postTradeRoomMessage({
        purchaseRequestId: "trade-1",
        actorUserId: BUYER_ID,
        message,
      })).rejects.toMatchObject({ code: "cardless-code-chat-blocked" });
    }

    await expect(postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: SELLER_ID,
      message: "Code received: 987-654",
    })).rejects.toMatchObject({ code: "cardless-code-chat-blocked" });

    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
  });

  it("blocks chat photos for both participants in every cash-trade method", async () => {
    for (const paymentMethod of ["Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"]) {
      const saved = snapshot();
      saved.purchaseRequests[0]!.paymentMethod = paymentMethod;
      saved.purchaseRequests[0]!.status = "payment_sent";
      globalThis.__alphaExchangeMemorySnapshot = saved as never;
      invalidateAlphaExchangeStoreCache();

      for (const actorUserId of [BUYER_ID, SELLER_ID]) {
        await expect(postTradeRoomMessage({
          purchaseRequestId: "trade-1",
          actorUserId,
          message: "Photo",
          imageUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
          imageMimeType: "image/png",
        })).rejects.toMatchObject({ code: "cash-trade-chat-image-blocked" });
      }
    }

    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
  });

  it("replaces user-supplied Trade Room attachment names and refuses external contact URLs", async () => {
    const posted = await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      message: "Payment receipt attached.",
      imageUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
      imageName: "seller-050-123-4567.png",
      imageMimeType: "image/png",
    });

    expect(posted.message.imageName).toMatch(/^trade-room-attachment-[a-f0-9]{8}\.png$/);
    expect(posted.message.imageName).not.toContain("050-123-4567");

    const room = await getTradeRoomData({
      purchaseRequestId: "trade-1",
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      markMessagesRead: false,
    });
    expect(room.messages[0]).toMatchObject({ imageName: "trade-room-attachment.png", imageMimeType: "image/png" });
    expect(room.messages[0]?.imageName).not.toContain("050-123-4567");

    await expect(postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      message: "See attachment",
      imageUrl: "https://wa.me/972501234567",
      imageMimeType: "image/png",
    })).rejects.toThrow(DIRECT_CONTACT_CONTENT_ERROR);
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
  });

  it("accepts an image-only Trade Room message exactly as the composer allows", async () => {
    const posted = await postTradeRoomMessage({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      clientMessageId: "9815ff47-e44e-4fc5-81d1-e33f04a32fab",
      message: "",
      imageUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
      imageName: "receipt.png",
      imageMimeType: "image/png",
    });

    expect(posted.message).toMatchObject({
      message: "",
      imageMimeType: "image/png",
    });
    expect(posted.message.imageName).toMatch(/^trade-room-attachment-[a-f0-9]{8}\.png$/);
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
    expect(snapshot().notifications).toHaveLength(1);
  });

  it("redacts legacy counterparty chat text and suppresses unsafe legacy attachment metadata", async () => {
    const saved = snapshot();
    saved.purchaseRequests[0]!.messages = [{
      id: "legacy-contact-message",
      purchaseRequestId: "trade-1",
      kind: "user",
      senderUserId: BUYER_ID,
      senderRole: "buyer",
      message: "Email buyer@example.test or Telegram: @buyer_private",
      createdAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      readByUserIds: [BUYER_ID],
      imageUrl: "https://wa.me/972501234567",
      imageName: "buyer-050-123-4567.png",
      imageMimeType: "image/png",
    }];
    invalidateAlphaExchangeStoreCache();

    const room = await getTradeRoomData({
      purchaseRequestId: "trade-1",
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      markMessagesRead: false,
    });
    const serialized = JSON.stringify(room);

    expect(serialized).not.toContain("buyer@example.test");
    expect(serialized).not.toContain("@buyer_private");
    expect(serialized).not.toContain("wa.me");
    expect(serialized).not.toContain("050-123-4567");
    expect(room.messages[0]).toMatchObject({ imageUrl: undefined, imageName: undefined, imageMimeType: undefined });
  });

  it("sends a Buyer Poke to the Seller with durable state, a generic alert, and exact cooldown data", async () => {
    const poked = await postTradeRoomPoke({
      purchaseRequestId: "trade-1",
      actorUserId: BUYER_ID,
      requestHeaders: new Headers(),
    });

    const saved = snapshot();
    expect(mocks.checkSharedRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      key: "exchange:trade-room-poke",
      identifier: `trade-1:${BUYER_ID}:${SELLER_ID}`,
      maxRequests: 1,
      windowMs: 300_000,
    }));
    expect(poked.poke).toMatchObject({ available: true, canPoke: false, counterpartRole: "seller" });
    expect(poked.poke.cooldownRemainingSeconds).toBeGreaterThanOrEqual(299);
    expect(saved.purchaseRequests[0]?.pokeState?.buyerToSellerAt).toBeTruthy();
    expect(saved.purchaseRequests[0]?.messages).toHaveLength(1);
    expect(saved.purchaseRequests[0]?.messages?.[0]).toMatchObject({ kind: "system", senderUserId: BUYER_ID });
    expect(saved.notifications).toHaveLength(1);
    expect(saved.notifications[0]).toMatchObject({
      userId: SELLER_ID,
      title: "Trade Room reminder",
      message: "Your Buyer is waiting for you in an active trade.",
      reason: "trade_room_poke",
      actionHref: "/trade-room/trade-1#chat",
    });
    expect(mocks.publishRealtimeEvent.mock.calls.map(([event]) => event.type)).toEqual([
      "trade.message_created",
      "notification.created",
    ]);
  });

  it("sends the reverse Seller Poke to the Buyer and keeps directions independent", async () => {
    const poked = await postTradeRoomPoke({
      purchaseRequestId: "trade-1",
      actorUserId: SELLER_ID,
      requestHeaders: new Headers(),
    });

    expect(poked.notificationRecipientUserId).toBe(BUYER_ID);
    expect(snapshot().purchaseRequests[0]?.pokeState?.sellerToBuyerAt).toBeTruthy();
    expect(snapshot().notifications[0]).toMatchObject({
      userId: BUYER_ID,
      message: "Your Seller is waiting for you in an active trade.",
    });
  });

  it("scopes Poke cooldowns independently by trade and sender-to-recipient direction", async () => {
    globalThis.__alphaExchangeMemorySnapshot = seedDb([trade("trade-a"), trade("trade-b")]) as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();

    await postTradeRoomPoke({ purchaseRequestId: "trade-a", actorUserId: BUYER_ID, requestHeaders: new Headers() });
    await postTradeRoomPoke({ purchaseRequestId: "trade-a", actorUserId: SELLER_ID, requestHeaders: new Headers() });
    await postTradeRoomPoke({ purchaseRequestId: "trade-b", actorUserId: BUYER_ID, requestHeaders: new Headers() });
    await expect(postTradeRoomPoke({ purchaseRequestId: "trade-a", actorUserId: BUYER_ID, requestHeaders: new Headers() }))
      .rejects.toMatchObject({ code: "POKE_COOLDOWN_ACTIVE", status: 429 });

    const saved = snapshot();
    const tradeA = saved.purchaseRequests.find((request) => request.id === "trade-a");
    const tradeB = saved.purchaseRequests.find((request) => request.id === "trade-b");
    expect(tradeA?.pokeState).toMatchObject({ buyerToSellerAt: expect.any(String), sellerToBuyerAt: expect.any(String) });
    expect(tradeB?.pokeState).toMatchObject({ buyerToSellerAt: expect.any(String) });
    expect(tradeA?.messages).toHaveLength(2);
    expect(tradeB?.messages).toHaveLength(1);
    expect(saved.notifications).toHaveLength(3);
    const cooldownKeys = mocks.checkSharedRateLimit.mock.calls
      .map(([input]) => input as { key?: string; identifier?: string })
      .filter((input) => input.key === "exchange:trade-room-poke")
      .map((input) => input.identifier);
    expect(cooldownKeys).toEqual([
      `trade-a:${BUYER_ID}:${SELLER_ID}`,
      `trade-a:${SELLER_ID}:${BUYER_ID}`,
      `trade-b:${BUYER_ID}:${SELLER_ID}`,
    ]);
  });

  it("rejects Pokes from an outsider and a nonparticipant admin before any delivery is created", async () => {
    for (const actorUserId of [OUTSIDER_ID, ADMIN_ID]) {
      await expect(postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId, requestHeaders: new Headers() }))
        .rejects.toMatchObject({ code: "TRADE_PARTICIPANT_REQUIRED", status: 403 });
    }
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.checkSharedRateLimit).not.toHaveBeenCalled();
  });

  it("denies Pokes for every terminal or explicitly closed canonical trade state", async () => {
    const now = new Date().toISOString();
    const terminalRequests: PurchaseRequest[] = [
      "completed",
      "locked",
      "review_open",
      "declined",
      "cancelled",
    ].map((status) => trade(`terminal-${status}`, status as PurchaseRequestStatus));
    terminalRequests.push(
      { ...trade("timed-out", "accepted"), timedOutAt: now },
      { ...trade("manually-closed", "accepted"), closedAt: now },
    );

    for (const request of terminalRequests) {
      globalThis.__alphaExchangeMemorySnapshot = seedDb([request]) as never;
      globalThis.__alphaExchangeRepositoryPromise = undefined as never;
      invalidateAlphaExchangeStoreCache();
      await expect(postTradeRoomPoke({ purchaseRequestId: request.id, actorUserId: BUYER_ID, requestHeaders: new Headers() }))
        .rejects.toMatchObject({ code: "TRADE_NOT_ACTIVE", status: 409 });
      expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
      expect(snapshot().notifications).toHaveLength(0);
    }
  });

  it("fails closed without persistence when the shared Poke cooldown claim is unavailable", async () => {
    mocks.checkSharedRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 1,
      reason: "limiter_unavailable",
    });

    await expect(postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, requestHeaders: new Headers() }))
      .rejects.toMatchObject({ code: "POKE_COOLDOWN_UNAVAILABLE", status: 503 });
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });

  it("rejects a second Poke through the persisted five-minute state before it can produce another delivery", async () => {
    await postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, requestHeaders: new Headers() });
    // A fresh canonical read (the equivalent of a reconnect or another server
    // instance) must still see the durable directional cooldown.
    invalidateAlphaExchangeStoreCache();
    await expect(postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, requestHeaders: new Headers() }))
      .rejects.toMatchObject({ code: "POKE_COOLDOWN_ACTIVE", status: 429 });
    expect(snapshot().notifications).toHaveLength(1);
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(1);
  });

  it("allows only one concurrent Poke claim and leaves terminal trades untouched", async () => {
    let claimed = false;
    mocks.checkSharedRateLimit.mockImplementation(async () => {
      if (claimed) return { allowed: false, retryAfterSeconds: 300, reason: "limit_reached" };
      claimed = true;
      return { allowed: true, retryAfterSeconds: 0, reason: null };
    });
    const [first, second] = await Promise.allSettled([
      postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, requestHeaders: new Headers() }),
      postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, requestHeaders: new Headers() }),
    ]);
    expect([first, second].filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(snapshot().notifications).toHaveLength(1);

    globalThis.__alphaExchangeMemorySnapshot = seedDb([trade("terminal", "completed")]) as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
    await expect(postTradeRoomPoke({ purchaseRequestId: "terminal", actorUserId: BUYER_ID, requestHeaders: new Headers() }))
      .rejects.toMatchObject({ code: "TRADE_NOT_ACTIVE", status: 409 });
    expect(snapshot().purchaseRequests[0]?.messages).toHaveLength(0);
  });

  it("revalidates the canonical trade under the persistence lock when a terminal update races a Poke", async () => {
    mocks.checkSharedRateLimit.mockImplementationOnce(async () => {
      const latest = snapshot() as AlphaExchangeDb & { __runtimeVersion: number };
      const now = new Date().toISOString();
      latest.purchaseRequests[0] = {
        ...latest.purchaseRequests[0]!,
        status: "completed",
        completedAt: now,
        updatedAt: now,
      };
      latest.__runtimeVersion = 1;
      return { allowed: true, retryAfterSeconds: 0, reason: null };
    });

    await expect(postTradeRoomPoke({ purchaseRequestId: "trade-1", actorUserId: BUYER_ID, requestHeaders: new Headers() }))
      .rejects.toMatchObject({ code: "TRADE_NOT_ACTIVE", status: 409 });

    expect(snapshot().purchaseRequests[0]).toMatchObject({ status: "completed", messages: [] });
    expect(snapshot().notifications).toHaveLength(0);
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });
});
