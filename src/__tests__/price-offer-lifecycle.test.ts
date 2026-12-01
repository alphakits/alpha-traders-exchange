// Synthetic quote for lifecycle tests; feed failures and price boundaries have separate coverage.
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.05, getUsdtIlsReferenceRate: async () => 4 }));

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser, SellerStatus, UserRole } from "@/types/alpha-exchange";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import * as tradeRealtime from "@/lib/realtime";

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

import {
  createMarketplaceListing,
  createPurchaseRequest,
  getNotificationsForUser,
  invalidateAlphaExchangeStoreCache,
  reviewMarketplaceListingByOwner,
  updateMarketplaceListingForSeller,
  updatePurchaseRequestStatus,
  updateTradeTerms,
} from "@/lib/alpha-exchange-store";
import { isNotificationActionRequired } from "@/lib/notification-action-required";
import { toMobileNotification } from "@/lib/mobile-notifications";

const SELLER_ID = "offer-seller";
const BUYER_ONE_ID = "offer-buyer-1";
const BUYER_TWO_ID = "offer-buyer-2";
const OWNER_ID = "offer-owner";
const WALLET = "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";

function createUser(id: string, role: "owner" | "buyer" | "approved_seller"): AlphaExchangeUser {
  const now = new Date().toISOString();
  const roles: UserRole[] = role === "owner" ? ["owner", "admin"] : [role];
  const sellerStatus: SellerStatus = role === "approved_seller" ? "approved_seller" : "buyer";
  const accountNumber = "1000000001";
  return {
    id,
    fullName: id,
    email: `${id}@example.test`,
    passwordHash: "hash",
    whatsappNumber: "+972500000000",
    role,
    roles,
    sellerStatus,
    sellerApprovalVerification: role === "approved_seller"
      ? createTestSellerApprovalVerification(now, OWNER_ID)
      : undefined,
    availabilityStatus: "available",
    onlineStatus: "online",
    createdAt: now,
    updatedAt: now,
    preferredNetworks: [],
    preferredPaymentMethods: [],
    profilePhotoUrl: "",
    languages: ["Arabic", "English"],
    bio: "",
    tradingExperience: "",
    workingHours: "",
    country: "Israel",
    city: "",
    coverBannerUrl: "",
    isFeaturedSeller: false,
    isProfileHidden: false,
    notificationPreferences: { inApp: true, email: false, sms: false },
    isFoundingMember: false,
    isFoundingSeller: false,
    emailVerified: true,
    emailVerifiedAt: now,
    onboardingSelection: role === "buyer" ? "buyer" : undefined,
    onboardingCompletedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerRankOverride: undefined,
    sellerPromotionHistory: [],
    sellerAchievements: [],
    sellerBankAccounts: role === "approved_seller" ? [{
      id: `seller-bank-${id}-hapoalim`,
      sellerId: id,
      accountHolderName: "Offer Seller",
      bankName: "Bank Hapoalim",
      branchNumber: "123",
      accountNumber,
      accountLast4: accountNumber.slice(-4),
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    }] : undefined,
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      createUser(OWNER_ID, "owner"),
      createUser(SELLER_ID, "approved_seller"),
      createUser(BUYER_ONE_ID, "buyer"),
      createUser(BUYER_TWO_ID, "buyer"),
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
  };
}

async function createLiveListing() {
  const listing = await createMarketplaceListing({
    sellerId: SELLER_ID,
    sellerDisplayName: "Offer Seller",
    availableAmount: "15000",
    price: "3.30",
    currency: "ILS",
    network: "TRC20",
    paymentMethods: ["Bank Transfer"],
    bankName: "Bank Hapoalim",
    minimumTrade: "100",
    maximumTrade: "15000",
    responseTime: "5 min",
    acceptedCommissionPolicy: true,
    actorUserId: SELLER_ID,
  });
  await reviewMarketplaceListingByOwner({ listingId: listing.id, ownerUserId: OWNER_ID, decision: "approve" });
  return listing;
}

async function submitOffer(listingId: string, buyerId: string, offeredPrice: string) {
  return createPurchaseRequest({
    buyerId,
    listingId,
    usdtAmount: "1000",
    buyerName: buyerId,
    buyerReceivingWalletAddress: WALLET,
    priceMode: "buyer_offer",
    offeredPrice,
    actorUserId: buyerId,
  });
}

describe("negotiated marketplace price offers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
  });

  it("freezes the buyer's valid price and creates the accepted trade at that exact price", async () => {
    const listing = await createLiveListing();
    for (const user of (globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).users) user.notificationPreferences = { inApp: false, browserPush: false, email: false, sms: false };
    invalidateAlphaExchangeStoreCache();
    const created = await submitOffer(listing.id, BUYER_ONE_ID, "2.95");

    expect(created.request).toMatchObject({
      priceMode: "buyer_offer",
      listingPriceAtRequest: "3.30",
      pricePerUsdt: "2.95",
      priceOfferDiscount: "0.35",
      fiatAmount: "2950.00",
      status: "pending",
    });
    expect(created.request.timeline[0]?.type).toBe("price_offer_submitted");

    const accepted = await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });

    expect(accepted.request).toMatchObject({
      status: "accepted",
      pricePerUsdt: "2.95",
      fiatAmount: "2950.00",
    });
    expect(accepted.request.priceOfferAcceptedAt).toBeTruthy();
    expect(accepted.request.timeline.some((event) => event.type === "price_offer_accepted")).toBe(true);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    expect(snapshot.marketplaceListings.find((item) => item.id === listing.id)).toMatchObject({
      status: "matched",
      activeTradeRequestId: created.request.id,
    });
    expect(snapshot.notifications.some((item) => item.userId === BUYER_ONE_ID && item.title === "Price offer accepted" && item.message.includes("₪2.95"))).toBe(true);
    expect(snapshot.notifications.find((item) => item.userId === SELLER_ID && item.title === "New price offer"))
      .toMatchObject({ whatsappEvent: "new_request", state: "unread", isRead: false });
    expect(snapshot.notifications.find((item) => item.userId === BUYER_ONE_ID && item.title === "Price offer accepted"))
      .toMatchObject({ whatsappEvent: "request_accepted", state: "unread", isRead: false });
    expect(snapshot.notifications.filter((item) => item.whatsappEvent).every((item) => (
      Boolean(item.whatsappEventAt) && /^wae-[0-9a-f-]{36}$/i.test(item.whatsappEventKey ?? "")
    ))).toBe(true);

    const acceptedNotification = snapshot.notifications.find(
      (item) => item.userId === BUYER_ONE_ID && item.title === "Price offer accepted",
    );
    expect(acceptedNotification).toBeTruthy();
    snapshot.notifications.push({
      ...acceptedNotification!,
      id: "whatsapp-channel-only-test",
      state: "archived",
      isRead: true,
      whatsappChannelOnly: true,
    });
    const clientFeed = await getNotificationsForUser({
      userId: BUYER_ONE_ID,
      state: "archived",
      includeActivity: false,
    });
    expect(clientFeed.notifications.some((item) => item.id === "whatsapp-channel-only-test")).toBe(false);

    const visibleFeed = await getNotificationsForUser({
      userId: BUYER_ONE_ID,
      includeActivity: false,
    });
    const clientAcceptedNotification = visibleFeed.notifications.find((item) => item.id === acceptedNotification!.id);
    expect(clientAcceptedNotification).toBeTruthy();
    expect(clientAcceptedNotification).not.toHaveProperty("whatsappEvent");
    expect(clientAcceptedNotification).not.toHaveProperty("whatsappEventAt");
    expect(clientAcceptedNotification).not.toHaveProperty("whatsappEventKey");
    expect(clientAcceptedNotification).not.toHaveProperty("whatsappChannelOnly");
  });

  it("refreshes buyer and seller notification actions from the current counteroffer state", async () => {
    const listing = await createLiveListing();
    const created = await submitOffer(listing.id, BUYER_ONE_ID, "2.95");
    const proposed = await updateTradeTerms({
      requestId: created.request.id, actorUserId: SELLER_ID, action: "counter_offer",
      value: "3.10", expectedUpdatedAt: created.request.updatedAt,
    });
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const storedBuyerNotice = snapshot.notifications.find(item => item.userId === BUYER_ONE_ID
      && item.relatedRequestId === created.request.id && item.title === "Trade proposal — your response needed");
    expect(storedBuyerNotice?.tradeSnapshot?.termsProposalPending).toBe(true);
    // Historical rows have no proposal flag. Canonical enrichment must restore
    // it instead of requiring a title-based guess in the action classifier.
    delete storedBuyerNotice!.tradeSnapshot!.termsProposalPending;
    invalidateAlphaExchangeStoreCache();
    const buyerFeed = await getNotificationsForUser({ userId: BUYER_ONE_ID, includeActivity: false });
    const sellerFeed = await getNotificationsForUser({ userId: SELLER_ID, includeActivity: false });
    const buyerNotice = buyerFeed.notifications.find(item => item.id === storedBuyerNotice!.id)!;
    const sellerNotice = sellerFeed.notifications.find(item => item.relatedRequestId === created.request.id
      && item.title === "New price offer")!;
    expect(buyerNotice.tradeSnapshot?.termsProposalPending).toBe(true);
    expect(sellerNotice.tradeSnapshot?.termsProposalPending).toBe(true);
    expect(isNotificationActionRequired(buyerNotice)).toBe(true);
    expect(isNotificationActionRequired(sellerNotice)).toBe(false);
    expect(toMobileNotification(buyerNotice, "en").actionRequired).toBe(true);
    expect(toMobileNotification(sellerNotice, "en").actionRequired).toBe(false);

    await updateTradeTerms({ requestId: created.request.id, actorUserId: SELLER_ID,
      action: "withdraw_terms", proposalId: proposed.termsProposal!.id });
    const refreshedFeed = await getNotificationsForUser({ userId: BUYER_ONE_ID, includeActivity: false });
    const refreshedNotice = refreshedFeed.notifications.find(item => item.id === buyerNotice.id)!;
    expect(refreshedNotice.tradeSnapshot?.termsProposalPending).toBe(false);
    expect(isNotificationActionRequired(refreshedNotice)).toBe(false);
    expect(toMobileNotification(refreshedNotice, "en").actionRequired).toBe(false);
  });

  it("publishes a required new request only after commit and sends none for a failed write", async () => {
    const listing = await createLiveListing();
    for (const user of (globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).users) user.notificationPreferences = { inApp: false, browserPush: false, email: false, sms: false };
    invalidateAlphaExchangeStoreCache();
    const repository = await getAlphaExchangeRepository();
    const persist = repository.saveSnapshot.bind(repository);
    const publish = vi.spyOn(tradeRealtime, "publishRealtimeEvent");
    const sellerNotices = () => publish.mock.calls.filter(([event]) => event.type.startsWith("notification.") && "notification" in event.payload && event.payload.notification?.userId === SELLER_ID && event.payload.notification?.title === "New trade request");
    let fail = true;
    const save = vi.spyOn(repository, "saveSnapshot").mockImplementation(async (db, options) => {
      if (options?.selectedTables?.includes("purchase_requests")) {
        expect(sellerNotices()).toHaveLength(0);
        if (fail) throw new Error("Controlled request write failure");
      }
      return persist(db, options);
    });
    try {
      const command = { buyerId: BUYER_ONE_ID, listingId: listing.id, usdtAmount: "1000", buyerName: BUYER_ONE_ID, buyerReceivingWalletAddress: WALLET, actorUserId: BUYER_ONE_ID };
      await expect(createPurchaseRequest(command)).rejects.toThrow("Controlled request write failure");
      expect(sellerNotices()).toHaveLength(0);
      expect((globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).purchaseRequests).toHaveLength(0);
      fail = false;
      invalidateAlphaExchangeStoreCache();
      const result = await createPurchaseRequest(command);
      expect(sellerNotices()).toHaveLength(1);
      expect((globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).notifications).toContainEqual(expect.objectContaining({ userId: SELLER_ID, title: "New trade request", relatedRequestId: result.request.id, state: "unread", isRead: false }));
    } finally { save.mockRestore(); publish.mockRestore(); }
  });

  it("enforces both sides of the ₪0.35 server limit and cent precision", async () => {
    const listing = await createLiveListing();
    for (const [offeredPrice, code] of [["2.94", "PRICE_OFFER_BELOW_MINIMUM"], ["3.66", "PRICE_OFFER_ABOVE_MAXIMUM"], ["3.001", "PRICE_OFFER_INVALID_FORMAT"]] as const) {
      await expect(submitOffer(listing.id, BUYER_ONE_ID, offeredPrice)).rejects.toMatchObject({ code });
    }
    expect((globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).purchaseRequests).toHaveLength(0);
  });

  it("opens a correctly priced request from the exact legacy production listing value", async () => {
    const listing = await createLiveListing();
    const persistedListing = (globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).marketplaceListings
      .find((item) => item.id === listing.id)!;
    persistedListing.price = "3.263";

    const created = await submitOffer(listing.id, BUYER_ONE_ID, "3.23");

    expect(created.request).toMatchObject({
      status: "pending",
      priceMode: "buyer_offer",
      listingPriceAtRequest: "3.26",
      pricePerUsdt: "3.23",
      priceOfferDiscount: "0.03",
      fiatAmount: "3230.00",
    });
  });

  it("keeps Buy Now behavior unchanged at the listing price", async () => {
    const listing = await createLiveListing();
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "1000",
      buyerName: BUYER_ONE_ID,
      buyerReceivingWalletAddress: WALLET,
      priceMode: "listing_price",
      offeredPrice: "0.01",
      actorUserId: BUYER_ONE_ID,
    });

    expect(created.request).toMatchObject({
      priceMode: "listing_price",
      pricePerUsdt: "3.30",
      listingPriceAtRequest: "3.30",
      fiatAmount: "3300.00",
    });
    expect(created.request.priceOfferDiscount).toBeUndefined();
    expect(created.request.timeline[0]?.type).toBe("request_submitted");
  });

  it("lets the buyer cancel an accepted trade before payment evidence and safely reopens the listing", async () => {
    const listing = await createLiveListing();
    const created = await submitOffer(listing.id, BUYER_ONE_ID, "2.95");

    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });
    const cancelled = await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: BUYER_ONE_ID,
      actorRole: "buyer",
      nextStatus: "cancelled",
    });

    expect(cancelled.request.status).toBe("cancelled");
    expect(cancelled.request.timeline.some((event) => event.type === "request_cancelled")).toBe(true);
    expect((globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).marketplaceListings.find((item) => item.id === listing.id)).toMatchObject({
      status: "active",
      activeTradeRequestId: undefined,
      lockedAt: undefined,
    });
    const cancellationAlerts = (globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).notifications
      .filter((item) => item.relatedRequestId === created.request.id && item.whatsappEvent === "trade_cancelled");
    expect(new Set(cancellationAlerts.map((item) => item.userId))).toEqual(new Set([BUYER_ONE_ID, SELLER_ID]));
  });

  it("keeps the submitted offer snapshot when the seller later edits the public listing price", async () => {
    const listing = await createLiveListing();
    const created = await submitOffer(listing.id, BUYER_ONE_ID, "2.95");

    await updateMarketplaceListingForSeller({
      listingId: listing.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      price: "3.40",
    });
    const accepted = await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });

    expect(accepted.request).toMatchObject({
      listingPriceAtRequest: "3.30",
      pricePerUsdt: "2.95",
      priceOfferDiscount: "0.35",
      fiatAmount: "2950.00",
      status: "accepted",
    });
  });

  it("accepts two concurrent offers when seller capacity and inventory permit", async () => {
    const listing = await createLiveListing();
    const [first, second] = await Promise.all([
      submitOffer(listing.id, BUYER_ONE_ID, "3.05"),
      submitOffer(listing.id, BUYER_TWO_ID, "3.10"),
    ]);

    await Promise.allSettled([
      updatePurchaseRequestStatus({ requestId: first.request.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted" }),
      updatePurchaseRequestStatus({ requestId: second.request.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted" }),
    ]);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const offers = snapshot.purchaseRequests.filter((request) => request.listingId === listing.id);
    expect(offers.filter((request) => request.status === "accepted")).toHaveLength(2);
    expect(offers.filter((request) => request.status === "declined")).toHaveLength(0);
    expect(snapshot.marketplaceListings.find((item) => item.id === listing.id)?.activeTradeRequestId)
      .toBe(offers.find((request) => request.status === "accepted")?.id);
  });

it.each(["2.95", "3.30", "3.65"])("persists an agreed offer at %s without changing its price", async (price) => {
  const listing = await createLiveListing();
  const created = await submitOffer(listing.id, BUYER_ONE_ID, price);
  expect(created.request).toMatchObject({ status: "pending", priceMode: "buyer_offer", pricePerUsdt: price, fiatAmount: (Number(price) * 1000).toFixed(2) });
});

});
