// Synthetic quote for lifecycle tests; feed failures and price boundaries have separate coverage.
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.05, getUsdtIlsReferenceRate: async () => 4 }));

import { publicAccountId } from "@/lib/public-account-identity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { AlphaExchangeDb, UserRole } from "@/types/alpha-exchange";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";

const identityFixture = vi.hoisted(() => ({
  ownerEmail: `owner-${globalThis.crypto.randomUUID()}@example.test`,
}));

vi.mock("@/lib/alpha-exchange-identity", () => ({
  ALPHA_EXCHANGE_OWNER_EMAIL: identityFixture.ownerEmail,
  isAlphaExchangeOwnerEmail: (email: string) => email.trim().toLowerCase() === identityFixture.ownerEmail,
}));

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

const { sendMarketplaceEmailMock } = vi.hoisted(() => ({
  sendMarketplaceEmailMock: vi.fn(async () => ({ ok: true as const })),
}));

vi.mock("@/lib/marketplace-email-delivery", async () => {
  const actual = await vi.importActual<typeof import("@/lib/marketplace-email-delivery")>("@/lib/marketplace-email-delivery");
  return {
    ...actual,
    sendMarketplaceEmail: sendMarketplaceEmailMock,
  };
});

import {
  approveSellerApplicationByAdmin,
  createMarketplaceListing,
  createPurchaseRequest,
  createSellerApplication,
  deleteMarketplaceListingForSeller,
  findUserById,
  getNotificationsForUser,
  getMarketplaceListings,
  getPendingMarketplaceListingsForOwner,
  invalidateAlphaExchangeStoreCache,
  markAllNotificationsRead,
  reviewMarketplaceListingByOwner,
  updateMarketplaceListingForSeller,
  updatePurchaseRequestStatus,
  updateMarketplacePriceAlert,
} from "@/lib/alpha-exchange-store";
import { adminMarketplaceListingsDestination, listingDestination, sellerApplicationReviewDestination, sellerListingWorkspaceDestination } from "@/lib/action-destinations";
import { toMobileNotification } from "@/lib/mobile-notifications";
import { prepareListingPublicationEmails } from "@/lib/marketplace-email-events";
import { COMPLETE_SELLER_APPROVAL_CHECKLIST } from "@/lib/seller-approval-verification";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { subscribeRealtimeEvents, type RealtimeEvent } from "@/lib/realtime";

const OWNER_ID = "owner-1";
const LISTING_CREATOR_ID = "seller-creator";
const BUYER_ID = "buyer-eligible";
const DUAL_ROLE_BUYER_ID = "seller-buyer-eligible";
const GUEST_ID = "guest-excluded";
const SUSPENDED_BUYER_ID = "buyer-suspended-excluded";
const DISABLED_BUYER_ID = "buyer-disabled-excluded";
const OWNER_EMAIL = identityFixture.ownerEmail;
const emailFor = (label: string) => `${label}-${randomUUID()}@example.test`;
const SELLER_EMAIL = emailFor("seller");
const BUYER_EMAIL = emailFor("buyer");
const DUAL_ROLE_BUYER_EMAIL = emailFor("dual-role-buyer");
const GUEST_EMAIL = emailFor("guest");
const SUSPENDED_BUYER_EMAIL = emailFor("suspended-buyer");
const DISABLED_BUYER_EMAIL = emailFor("disabled-buyer");
const TEST_PHONE = `+97250${String(randomInt(1_000_000, 10_000_000))}`;
const BASE58_CHARACTERS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58Encode(input: Uint8Array) {
  let value = BigInt(`0x${Buffer.from(input).toString("hex")}`);
  let encoded = "";
  while (value > BigInt(0)) {
    encoded = BASE58_CHARACTERS[Number(value % BigInt(58))] + encoded;
    value /= BigInt(58);
  }
  return encoded;
}

function createTronWalletFixture() {
  const payload = Buffer.concat([Buffer.from([0x41]), randomBytes(20)]);
  const firstHash = createHash("sha256").update(payload).digest();
  const checksum = createHash("sha256").update(firstHash).digest().subarray(0, 4);
  return base58Encode(Buffer.concat([payload, checksum]));
}

const WALLET_REFERENCE = createTronWalletFixture();

function createUser(input: {
  id: string;
  email: string;
  role: UserRole;
  roles?: UserRole[];
  sellerStatus?: "buyer" | "pending_seller_approval" | "approved_seller" | "rejected" | "suspended";
  preferredLocale?: "ar" | "en";
  disabled?: boolean;
}) {
  const now = new Date().toISOString();
  const roles = input.roles ?? [input.role];
  const sellerStatus = input.sellerStatus ?? (roles.includes("approved_seller") ? "approved_seller" : "buyer");
  return {
    id: input.id,
    fullName: input.id,
    whatsappNumber: TEST_PHONE,
    email: input.email,
    role: input.role,
    roles,
    sellerStatus,
    sellerApprovalVerification: sellerStatus === "approved_seller"
      ? createTestSellerApprovalVerification(now, OWNER_ID)
      : undefined,
    availabilityStatus: "available",
    onlineStatus: "online",
    createdAt: now,
    updatedAt: now,
    preferredNetworks: [],
    preferredPaymentMethods: [],
    profilePhotoUrl: "",
    languages: ["English"],
    preferredLocale: input.preferredLocale ?? "ar",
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
    phoneVerifiedAt: now,
    onboardingSelection: roles.includes("buyer") ? "buyer" : undefined,
    onboardingCompletedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerRankOverride: undefined,
    sellerPromotionHistory: [],
    sellerAchievements: [],
    sellerBankAccounts: roles.includes("approved_seller") ? [{
      id: `bank-${input.id}-hapoalim`,
      sellerId: input.id,
      accountHolderName: input.id,
      bankName: "Bank Hapoalim",
      branchNumber: "123",
      accountNumber: "1234567890",
      accountLast4: "7890",
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    }] : undefined,
    disabled: input.disabled ?? false,
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      createUser({ id: OWNER_ID, email: OWNER_EMAIL, role: "owner", roles: ["owner", "admin"], preferredLocale: "en" }),
      createUser({ id: LISTING_CREATOR_ID, email: SELLER_EMAIL, role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller", preferredLocale: "en" }),
      createUser({ id: BUYER_ID, email: BUYER_EMAIL, role: "buyer", roles: ["buyer"], sellerStatus: "buyer", preferredLocale: "ar" }),
      createUser({ id: DUAL_ROLE_BUYER_ID, email: DUAL_ROLE_BUYER_EMAIL, role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "approved_seller", preferredLocale: "en" }),
      createUser({ id: GUEST_ID, email: GUEST_EMAIL, role: "guest", roles: ["guest"], sellerStatus: "buyer" }),
      createUser({ id: SUSPENDED_BUYER_ID, email: SUSPENDED_BUYER_EMAIL, role: "buyer", roles: ["buyer"], sellerStatus: "suspended" }),
      createUser({ id: DISABLED_BUYER_ID, email: DISABLED_BUYER_EMAIL, role: "buyer", roles: ["buyer"], sellerStatus: "buyer", disabled: true }),
    ] as unknown as AlphaExchangeDb["users"],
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

describe("marketplace listing publication broadcasts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("requires WhatsApp proof for sellers submitting a new listing", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
    try {
      const input = { sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator", availableAmount: "700", price: "3.20", currency: "ILS", network: "TRC20" as const, paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim", minimumTrade: "200", maximumTrade: "700", responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: LISTING_CREATOR_ID };
      await expect(createMarketplaceListing(input)).rejects.toMatchObject({ code: "WHATSAPP_VERIFICATION_REQUIRED" });
      const seller = globalThis.__alphaExchangeMemorySnapshot!.users.find(user => user.id === LISTING_CREATOR_ID)!;
      const phone = "+972500000001", verifiedAt = new Date().toISOString();
      Object.assign(seller, { verifiedPhone: phone, phoneVerifiedAt: verifiedAt, whatsappPhoneVerification: { phone, verifiedAt } });
      invalidateAlphaExchangeStoreCache();
      await expect(createMarketplaceListing(input)).resolves.toHaveProperty("id");
    } finally { vi.unstubAllEnvs(); }
  });

  it("publishes no listing or trust notification when the listing transaction fails", async () => {
    const events: RealtimeEvent[] = [];
    const unsubscribe = subscribeRealtimeEvents(event => events.push(event));
    vi.spyOn(AlphaExchangeRepository.prototype, "saveListingCreationSnapshotTargeted").mockRejectedValue(new Error("listing transaction rejected"));
    try {
      await expect(createMarketplaceListing({ sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator", availableAmount: "700", price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim", minimumTrade: "200", maximumTrade: "700", responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: LISTING_CREATOR_ID })).rejects.toThrow("listing transaction rejected");
      expect(events.filter(event => ["notification.created", "notification.updated", "listing.created", "reputation.updated"].includes(event.type))).toEqual([]);
      expect(sendMarketplaceEmailMock).not.toHaveBeenCalled();
      const persisted = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
      expect(persisted.marketplaceListings).toHaveLength(0);
      expect(persisted.notifications).toHaveLength(0);
    } finally { unsubscribe(); }
  });

  it("retains distinct seller and buyer publication notices for two listings created within the deduplication window", async () => {
    const input = { sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator", availableAmount: "700", price: "3.20", currency: "ILS", network: "TRC20" as const, paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim", minimumTrade: "200", maximumTrade: "700", responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: LISTING_CREATOR_ID };
    const first = await createMarketplaceListing(input);
    const second = await createMarketplaceListing({ ...input, price: "3.21" });
    const persisted = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    for (const [userId, title] of [[LISTING_CREATOR_ID, "Listing published"], [BUYER_ID, "🟢 New USDT Listing Available"]]) {
      const published = persisted.notifications.filter(notification => notification.userId === userId && notification.title === title);
      expect(published.map(notification => notification.relatedListingId).sort()).toEqual([first.id, second.id].sort());
      expect(new Set(published.map(notification => notification.id)).size).toBe(2);
    }
  });

  it("filters opted-in publication alerts without changing generic alerts or creating purchases", async () => {
    await updateMarketplacePriceAlert(BUYER_ID, { enabled: true, maxPrice: "3.10", minUsdt: "200", paymentMethod: "Bank Transfer" });
    const listing = await createMarketplaceListing({ sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator", availableAmount: "700", price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim", minimumTrade: "200", maximumTrade: "700", responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: LISTING_CREATOR_ID });
    const persisted = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    expect(persisted.notifications.filter(item => item.userId === BUYER_ID && item.relatedListingId === listing.id)).toHaveLength(0);
    expect(persisted.notifications.some(item => item.userId === DUAL_ROLE_BUYER_ID && item.title === "🟢 New USDT Listing Available")).toBe(true);
    expect(persisted.purchaseRequests).toHaveLength(0);
    expect(persisted.commissionRecords).toHaveLength(0);
    const deliver = await prepareListingPublicationEmails(listing);
    await deliver();
    expect(sendMarketplaceEmailMock).not.toHaveBeenCalledWith(expect.objectContaining({ to: BUYER_EMAIL }));
  });

  it.each(["buyer blocks seller", "seller blocks buyer"])("honors %s for immediate and deferred publication notifications", async direction => {
    const db = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const [blocker, blocked] = direction === "buyer blocks seller" ? [BUYER_ID, LISTING_CREATOR_ID] : [LISTING_CREATOR_ID, BUYER_ID];
    db.users.find(user => user.id === blocker)!.blockedUserIds = [blocked];
    const listing = await createMarketplaceListing({
      sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator", availableAmount: "700",
      price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: ["Face-to-Face (Meet in Person)"],
      minimumTrade: "200", maximumTrade: "700", responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: LISTING_CREATOR_ID,
    });
    const read = await getNotificationsForUser({ userId: BUYER_ID });
    expect(read.notifications.some(item => item.relatedListingId === listing.id)).toBe(false);
    const deliver = await prepareListingPublicationEmails(listing);
    await deliver();
    expect(sendMarketplaceEmailMock).not.toHaveBeenCalledWith(expect.objectContaining({ to: BUYER_EMAIL }));
    expect(sendMarketplaceEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: DUAL_ROLE_BUYER_EMAIL, event: "new_listing_published" }));
  });

  it("publishes a matching price alert at creation and keeps the account preference private", async () => {
    await updateMarketplacePriceAlert(BUYER_ID, { enabled: true, maxPrice: "3.50", minUsdt: "200", paymentMethod: "Bank Transfer" });
    const listing = await createMarketplaceListing({ sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator", availableAmount: "700", price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim", minimumTrade: "200", maximumTrade: "700", responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: LISTING_CREATOR_ID });
    const result = await getNotificationsForUser({ userId: BUYER_ID });
    const alert = result.notifications.find(item => item.id.startsWith("price-alert-"));
    expect(alert?.relatedListingId).toBe(listing.id);
    expect(alert?.actionHref).toBe(listingDestination(listing));
    expect(JSON.stringify(alert)).not.toContain(SELLER_EMAIL);
    expect(JSON.stringify(alert)).not.toContain("maxPrice");
    expect((await findUserById(DUAL_ROLE_BUYER_ID))?.marketplacePriceAlert).toBeUndefined();
  });

  it("does not create or send an SMS delivery when Twilio credentials exist but sending is off", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_SEND_ENABLED", "false");
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACconfigured");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "configured-token");
    vi.stubEnv("TWILIO_PHONE_NUMBER", "+15551234567");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const owner = snapshot.users.find((user) => user.id === OWNER_ID);
    expect(owner).toBeDefined();
    owner!.notificationPreferences = { inApp: true, email: false, sms: true };
    owner!.verifiedPhone = TEST_PHONE;
    owner!.phoneVerifiedAt = new Date().toISOString();

    await createSellerApplication({
      userId: BUYER_ID,
      fullName: "Eligible Buyer",
      email: BUYER_EMAIL,
      whatsappNumber: TEST_PHONE,
      preferredNetworks: ["USDT (TRC20 / Tron)"],
      expectedMonthlyTradingVolume: "2500",
      additionalNotes: "Ready to sell",
    });

    const saved = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    expect(saved.smsDeliveries ?? []).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("repairs blank notification content while preserving the unread count", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    snapshot.notifications.push({
      id: "notification-blank-content",
      userId: BUYER_ID,
      category: "trade",
      title: "",
      message: "",
      isRead: false,
      state: "unread",
      createdAt: new Date().toISOString(),
    });

    const result = await getNotificationsForUser({ userId: BUYER_ID });
    const notification = result.notifications.find((item) => item.id === "notification-blank-content");
    expect(result.unreadCount).toBe(1);
    expect(notification).toMatchObject({ title: "Trade update", message: "Open notifications for the latest account update." });
  });

  it("delivers seller-application approval alerts even when owner optional notifications are disabled", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const owner = snapshot.users.find((user) => user.id === OWNER_ID);
    expect(owner).toBeDefined();
    owner!.notificationPreferences = { inApp: false, email: false, sms: false };

    const application = await createSellerApplication({
      userId: BUYER_ID,
      fullName: "Eligible Buyer",
      email: BUYER_EMAIL,
      whatsappNumber: TEST_PHONE,
      preferredNetworks: ["USDT (TRC20 / Tron)", "Cardless Withdrawal"],
      expectedMonthlyTradingVolume: "2500",
      additionalNotes: "Ready to sell",
    });

    const ownerNotifications = await getNotificationsForUser({ userId: OWNER_ID });
    expect(ownerNotifications.notifications).toContainEqual(expect.objectContaining({
      category: "application",
      title: "New Approved Seller Application",
      priority: "critical",
      state: "unread",
      actionHref: sellerApplicationReviewDestination(application.id),
      relatedHref: sellerApplicationReviewDestination(application.id),
      actionLabel: "Review Application",
    }));
    expect(sendMarketplaceEmailMock).toHaveBeenCalledWith(expect.objectContaining({
      event: "owner_seller_application_review_required",
      to: OWNER_EMAIL,
      title: { ar: "طلب بائع يحتاج إلى المراجعة", en: "Seller Application Needs Review" },
      actionPath: sellerApplicationReviewDestination(application.id),
    }));

    await approveSellerApplicationByAdmin(
      application.id,
      OWNER_ID,
      "Verified from owner notification",
      COMPLETE_SELLER_APPROVAL_CHECKLIST,
    );
    expect((await findUserById(BUYER_ID))?.preferredPaymentMethods).toContain("Cardless ATM Withdrawal");

    const activeNotifications = await getNotificationsForUser({ userId: OWNER_ID });
    expect(activeNotifications.notifications.some((notification) => notification.actionHref === sellerApplicationReviewDestination(application.id))).toBe(false);
    const archivedNotifications = await getNotificationsForUser({ userId: OWNER_ID, state: "archived" });
    expect(archivedNotifications.notifications).toContainEqual(expect.objectContaining({
      category: "application",
      state: "archived",
      isRead: true,
      actionHref: sellerApplicationReviewDestination(application.id),
    }));
  });

  it("keeps legacy owner review actionable for a previously submitted draft", async () => {
    const db = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const now = new Date().toISOString();
    const listing = {
      id: "legacy-pending", sellerId: LISTING_CREATOR_ID, sellerDisplayName: "Listing Creator",
      photos: [], originalAmount: "700", availableAmount: "700", price: "3.20", currency: "ILS", network: "TRC20",
      paymentMethods: ["Face-to-Face (Meet in Person)"], paymentMethod: "Face-to-Face (Meet in Person)",
      minimumTrade: "200", maximumTrade: "700", notes: "", sellerDescription: "", responseTime: "5 min",
      status: "draft", approvalStatus: "pending", createdAt: now, updatedAt: now,
    } satisfies AlphaExchangeDb["marketplaceListings"][number];
    db.marketplaceListings.push(listing);
    db.notifications.push({
      id: "legacy-review-notice", userId: OWNER_ID, category: "listing", title: "New Listing Pending Review",
      message: "Review this listing.", relatedListingId: listing.id, actionLabel: "Review Listing",
      actionHref: adminMarketplaceListingsDestination(listing.id), isRead: false, state: "unread", createdAt: now,
    });
    invalidateAlphaExchangeStoreCache();
    expect((await getMarketplaceListings("active")).map(item => item.id)).not.toContain(listing.id);
    expect((await getPendingMarketplaceListingsForOwner()).map(item => item.id)).toContain(listing.id);

    const approved = await reviewMarketplaceListingByOwner({ listingId: listing.id, ownerUserId: OWNER_ID, decision: "approve" });
    expect(approved).toMatchObject({ status: "active", approvalStatus: "approved", ownerReviewedBy: OWNER_ID });
    expect((await getMarketplaceListings("active")).map(item => item.id)).toContain(listing.id);
    expect((await getPendingMarketplaceListingsForOwner()).map(item => item.id)).not.toContain(listing.id);
    const archived = await getNotificationsForUser({ userId: OWNER_ID, state: "archived" });
    expect(archived.notifications).toContainEqual(expect.objectContaining({ id: "legacy-review-notice", isRead: true }));
    const notifications = await getNotificationsForUser({ userId: BUYER_ID });
    expect(notifications.notifications.filter(item => item.reason === "new_listing_published" && item.relatedListingId === listing.id)).toHaveLength(1);
  });

  it("does not resurrect acknowledged trust alerts when a later listing is published", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-09-10T20:59:00.000Z"));
      await createMarketplaceListing({
        sellerId: LISTING_CREATOR_ID,
        sellerDisplayName: "Listing Creator",
        availableAmount: "700",
        price: "3.20",
        currency: "ILS",
        network: "TRC20",
        paymentMethods: ["Bank Transfer"],
        bankName: "Bank Hapoalim",
        minimumTrade: "200",
        maximumTrade: "700",
        responseTime: "5 min",
        acceptedCommissionPolicy: true,
        actorUserId: LISTING_CREATOR_ID,
      });

      await markAllNotificationsRead(OWNER_ID);
      expect((await getNotificationsForUser({ userId: OWNER_ID, includeActivity: false })).unreadCount).toBe(0);

      vi.setSystemTime(new Date("2026-09-10T21:01:00.000Z"));
      await createMarketplaceListing({
        sellerId: LISTING_CREATOR_ID,
        sellerDisplayName: "Listing Creator",
        availableAmount: "500",
        price: "3.21",
        currency: "ILS",
        network: "TRC20",
        paymentMethods: ["Bank Transfer"],
        bankName: "Bank Hapoalim",
        minimumTrade: "200",
        maximumTrade: "500",
        responseTime: "5 min",
        acceptedCommissionPolicy: true,
        actorUserId: LISTING_CREATOR_ID,
      });

      const ownerNotifications = await getNotificationsForUser({
        userId: OWNER_ID,
        includeActivity: false,
      });
      const unreadNotifications = ownerNotifications.notifications.filter((notification) => notification.state === "unread");
      expect(unreadNotifications.map((notification) => notification.title)).toEqual([]);
      expect(ownerNotifications.unreadCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still alerts the owner when a seller genuinely enters the flagged state", async () => {
    await createMarketplaceListing({
      sellerId: LISTING_CREATOR_ID,
      sellerDisplayName: "Listing Creator",
      availableAmount: "700",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "700",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: LISTING_CREATOR_ID,
    });
    await markAllNotificationsRead(OWNER_ID);

    const persisted = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const previousTrust = persisted.trustSnapshots.find((entry) => entry.sellerId === LISTING_CREATOR_ID);
    expect(previousTrust).toBeDefined();
    previousTrust!.snapshot = {
      ...previousTrust!.snapshot,
      trustScore: 90,
      marketplaceViolations: 0,
      disputesLost: 0,
      cancellationRate: 0,
    };
    invalidateAlphaExchangeStoreCache();

    await createMarketplaceListing({
      sellerId: LISTING_CREATOR_ID,
      sellerDisplayName: "Listing Creator",
      availableAmount: "500",
      price: "3.21",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: LISTING_CREATOR_ID,
    });


    const ownerNotifications = await getNotificationsForUser({
      userId: OWNER_ID,
      includeActivity: false,
      unreadOnly: true,
    });
    const transitionAlerts = ownerNotifications.notifications.filter(
      (notification) => notification.reason === "seller_entered_flagged_state",
    );
    expect(transitionAlerts).toEqual([
      expect.objectContaining({
        category: "trust",
        title: `Flagged seller: ${publicAccountId({ id: LISTING_CREATOR_ID })} (${LISTING_CREATOR_ID})`,
        state: "unread",
      }),
    ]);
  });

  it("shows owner mobile notifications when a trade request is submitted and accepted", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const owner = snapshot.users.find((user) => user.id === OWNER_ID);
    expect(owner).toBeDefined();
    owner!.notificationPreferences = { inApp: false, email: false, sms: false };

    const listing = await createMarketplaceListing({
      sellerId: LISTING_CREATOR_ID,
      sellerDisplayName: "Listing Creator",
      availableAmount: "500",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Face-to-Face (Meet in Person)"],
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: LISTING_CREATOR_ID,
    });

    const created = await createPurchaseRequest({
      buyerId: BUYER_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Eligible Buyer",
      buyerReceivingWalletAddress: WALLET_REFERENCE,
      paymentMethod: "Face-to-Face (Meet in Person)",
      safetyAcknowledged: true,
      actorUserId: BUYER_ID,
    });

    let ownerNotifications = await getNotificationsForUser({ userId: OWNER_ID });
    expect(ownerNotifications.notifications).toContainEqual(expect.objectContaining({
      category: "trade",
      title: "New Trade Request Submitted",
      relatedRequestId: created.request.id,
      actionHref: expect.stringContaining(`requestId=${created.request.id}`),
      actionLabel: "Monitor Request",
    }));

    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: LISTING_CREATOR_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
      safetyAcknowledged: true,
    });

    ownerNotifications = await getNotificationsForUser({ userId: OWNER_ID });
    expect(ownerNotifications.notifications).toContainEqual(expect.objectContaining({
      category: "trade",
      title: "Trade Request Accepted",
      relatedRequestId: created.request.id,
      relatedTradeId: created.request.tradeId,
      actionHref: expect.stringContaining(`requestId=${created.request.id}`),
      actionLabel: "Monitor Trade",
    }));
  });

  it("sends exactly one in-app new-listing notification to each eligible buyer", async () => {
    const listing = await createMarketplaceListing({
      sellerId: LISTING_CREATOR_ID,
      sellerDisplayName: "Listing Creator",
      availableAmount: "700",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "700",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: LISTING_CREATOR_ID,
    });

    const ownerNotifications = await getNotificationsForUser({ userId: OWNER_ID });
    expect(ownerNotifications.notifications.some(item => item.relatedListingId === listing.id && item.actionLabel === "Review Listing")).toBe(false);
    expect(sendMarketplaceEmailMock).not.toHaveBeenCalledWith(expect.objectContaining({ event: "owner_listing_review_required" }));
    expect((await getPendingMarketplaceListingsForOwner()).map(item => item.id)).not.toContain(listing.id);
    expect((await getMarketplaceListings("active", undefined, BUYER_ID)).map(item => item.id)).toContain(listing.id);

    const buyerNotifications = await getNotificationsForUser({ userId: BUYER_ID });
    const dualRoleNotifications = await getNotificationsForUser({ userId: DUAL_ROLE_BUYER_ID });
    const guestNotifications = await getNotificationsForUser({ userId: GUEST_ID });
    const suspendedNotifications = await getNotificationsForUser({ userId: SUSPENDED_BUYER_ID });
    const disabledNotifications = await getNotificationsForUser({ userId: DISABLED_BUYER_ID });
    const creatorNotifications = await getNotificationsForUser({ userId: LISTING_CREATOR_ID });

    const buyerHits = buyerNotifications.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id);
    const dualRoleHits = dualRoleNotifications.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id);
    const guestHits = guestNotifications.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id);
    const suspendedHits = suspendedNotifications.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id);
    const disabledHits = disabledNotifications.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id);
    const creatorHits = creatorNotifications.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id);

    expect(buyerHits).toHaveLength(1);
    expect(dualRoleHits).toHaveLength(1);
    expect(guestHits).toHaveLength(0);
    expect(suspendedHits).toHaveLength(0);
    expect(disabledHits).toHaveLength(0);
    expect(creatorHits).toHaveLength(0);
    for (const notice of [buyerHits[0], dualRoleHits[0]]) {
      expect(notice).toMatchObject({
        relatedHref: listingDestination(listing),
        actionHref: listingDestination(listing),
        actionLabel: "View listing",
        reason: "new_listing_published",
      });
      expect(toMobileNotification(notice, "en").destination).toEqual({ screen: "marketplace" });
    }
    expect(creatorNotifications.notifications).toContainEqual(expect.objectContaining({
      title: "Listing published",
      relatedListingId: listing.id,
      actionLabel: "Manage Listing",
      actionHref: sellerListingWorkspaceDestination(listing),
    }));

    // Old records must be repaired when read, without a database migration.
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    for (const notice of snapshot.notifications.filter((item) => item.title === "🟢 New USDT Listing Available")) {
      notice.reason = undefined;
      notice.actionLabel = "Manage Listing";
      notice.actionHref = "/dashboard/seller#my-listings";
      notice.relatedHref = sellerListingWorkspaceDestination(listing);
      notice.relatedRequestId = "old-trade-context";
    }
    invalidateAlphaExchangeStoreCache();
    for (const userId of [BUYER_ID, DUAL_ROLE_BUYER_ID]) {
      const legacy = (await getNotificationsForUser({ userId })).notifications.find((item) => item.title === "🟢 New USDT Listing Available");
      expect(legacy).toMatchObject({ actionLabel: "View listing", actionHref: listingDestination(listing), relatedHref: listingDestination(listing) });
      expect(legacy?.relatedRequestId).toBeUndefined();
      expect(legacy?.tradeSnapshot).toBeUndefined();
      await expect(updateMarketplaceListingForSeller({
        listingId: listing.id, sellerId: userId, actorUserId: userId, status: "paused",
      })).rejects.toThrow("You can edit only your own listings.");
      await expect(deleteMarketplaceListingForSeller({
        listingId: listing.id, sellerId: userId, actorUserId: userId,
      })).rejects.toThrow("You can remove only your own listings.");
    }
  });

  it("uses the same eligible buyers for email fan-out and does not depend on generic email opt-in", async () => {
    const listing = await createMarketplaceListing({
      sellerId: LISTING_CREATOR_ID,
      sellerDisplayName: "Listing Creator",
      availableAmount: "450",
      price: "3.10",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "450",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: LISTING_CREATOR_ID,
    });

    const deliver = await prepareListingPublicationEmails(listing);
    await deliver();

    const rawCalls = sendMarketplaceEmailMock.mock.calls as unknown[][];
    const calls: Array<{ event: string; to: string; recipientLocale?: unknown }> = [];
    for (const call of rawCalls) {
      const maybeCall = call[0] as Record<string, unknown> | undefined;
      if (!maybeCall) continue;
      if (typeof maybeCall.event !== "string" || typeof maybeCall.to !== "string") continue;
      calls.push({ event: maybeCall.event, to: maybeCall.to, recipientLocale: maybeCall.recipientLocale });
    }
    const listingBroadcastCalls = calls.filter((call) => call.event === "new_listing_published");

    expect(calls.some((call) => call.event === "listing_published" && call.to === SELLER_EMAIL)).toBe(true);
    expect(calls.find((call) => call.event === "listing_published" && call.to === SELLER_EMAIL)?.recipientLocale).toBe("en");
    expect(listingBroadcastCalls.find((call) => call.to === BUYER_EMAIL)?.recipientLocale).toBe("ar");
    expect(listingBroadcastCalls.find((call) => call.to === DUAL_ROLE_BUYER_EMAIL)?.recipientLocale).toBe("en");

    const listingRecipientEmails = listingBroadcastCalls.map((call) => call.to).sort();
    expect(listingRecipientEmails).toEqual([
      BUYER_EMAIL,
      DUAL_ROLE_BUYER_EMAIL,
    ]);
    expect(new Set(listingRecipientEmails).size).toBe(listingRecipientEmails.length);

    expect(listingBroadcastCalls.every((call) => call.to !== GUEST_EMAIL)).toBe(true);
    expect(listingBroadcastCalls.every((call) => call.to !== SUSPENDED_BUYER_EMAIL)).toBe(true);
    expect(listingBroadcastCalls.every((call) => call.to !== DISABLED_BUYER_EMAIL)).toBe(true);
    expect(listingBroadcastCalls.every((call) => call.to !== SELLER_EMAIL)).toBe(true);

    const candidateUserIds = [
      BUYER_ID,
      DUAL_ROLE_BUYER_ID,
      GUEST_ID,
      SUSPENDED_BUYER_ID,
      DISABLED_BUYER_ID,
      LISTING_CREATOR_ID,
    ] as const;
    const inAppRecipientIds = new Set<string>();
    for (const userId of candidateUserIds) {
      const notifications = await getNotificationsForUser({ userId });
      const hasListingBroadcast = notifications.notifications.some(
        (n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id,
      );
      if (hasListingBroadcast) inAppRecipientIds.add(userId);
    }

    const emailToUserId = new Map<string, string>([
      [BUYER_EMAIL, BUYER_ID],
      [DUAL_ROLE_BUYER_EMAIL, DUAL_ROLE_BUYER_ID],
      [GUEST_EMAIL, GUEST_ID],
      [SUSPENDED_BUYER_EMAIL, SUSPENDED_BUYER_ID],
      [DISABLED_BUYER_EMAIL, DISABLED_BUYER_ID],
      [SELLER_EMAIL, LISTING_CREATOR_ID],
    ] as const);
    const emailRecipientIds = new Set(
      listingBroadcastCalls
        .map((call) => emailToUserId.get(call.to))
        .filter((value): value is string => typeof value === "string"),
    );

    expect([...inAppRecipientIds].sort()).toEqual([...emailRecipientIds].sort());
  });
});
