import { recordUserPresence, endPresenceSession } from "@/lib/user-presence-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

import {
  getMarketplacePulse,
  getAccountProfileData,
  getPublicUserProfileById,
  getVisibleUserPresence,
  invalidateAlphaExchangeStoreCache,
} from "@/lib/alpha-exchange-store";

const iso = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString();

function sellerVerification() {
  return {
    method: "manual_authorized_reviewer_v1",
    identityDocumentReviewed: true,
    liveIdentityVideoReviewed: true,
    contactOwnershipConfirmed: true,
    marketplaceRulesAccepted: true,
    verifiedAt: iso(-60 * 60 * 1000),
    verifiedByUserId: "marketplace-pulse-test-reviewer",
  } as const;
}

function user(id: string, overrides: Record<string, unknown>) {
  const now = new Date().toISOString();
  return {
    id,
    fullName: id,
    email: `${id}@example.test`,
    passwordHash: "hash",
    whatsappNumber: "+972500000000",
    role: "buyer",
    roles: ["buyer"],
    sellerStatus: "buyer",
    availabilityStatus: "available",
    onlineStatus: "offline",
    preferredNetworks: [],
    preferredPaymentMethods: [],
    profilePhotoUrl: "",
    languages: ["English"],
    bio: "",
    createdAt: now,
    updatedAt: now,
    emailVerified: true,
    ...overrides,
  };
}

function listing(id: string, sellerId: string, overrides: Record<string, unknown>) {
  const now = new Date().toISOString();
  return {
    id,
    sellerId,
    sellerDisplayName: sellerId,
    photos: [],
    originalAmount: "1000",
    availableAmount: "1000",
    price: "3.60",
    currency: "ILS",
    network: "TRC20",
    paymentMethod: "Bank Transfer",
    paymentMethods: ["Bank Transfer"],
    minimumTrade: "100",
    maximumTrade: "1000",
    sellerDescription: "",
    responseTime: "5 min",
    status: "active",
    approvalStatus: "approved",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      user("seller-online", { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller", sellerApprovalVerification: sellerVerification(), onlineStatus: "online", lastActiveAt: iso(-60 * 1000) }),
      user("seller-stale", { role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller", sellerApprovalVerification: sellerVerification(), onlineStatus: "online", lastActiveAt: iso(-30 * 60 * 1000) }),
      user("buyer-online", { lastActiveAt: iso(-2 * 60 * 1000) }),
      user("buyer-offline", { lastActiveAt: iso(-3 * 60 * 60 * 1000) }),
      user("admin-online", { role: "admin", roles: ["admin"], lastActiveAt: iso(-1 * 60 * 1000) }),
    ] as AlphaExchangeDb["users"],
    sellerApplications: [],
    marketplaceListings: [
      listing("listing-1", "seller-online", { network: "TRC20", availableAmount: "1000", createdAt: iso(-30 * 60 * 1000) }),
      listing("listing-2", "seller-online", { network: "TRC20", availableAmount: "500" }),
      listing("listing-3", "seller-stale", { network: "ERC20", availableAmount: "250" }),
    ] as AlphaExchangeDb["marketplaceListings"],
    purchaseRequests: [
      { id: "pr-active", sellerId: "seller-online", buyerId: "buyer-online", listingId: "listing-1", buyerName: "Someone", buyerWhatsapp: "x", buyerNotes: "", usdtAmount: "300", fiatAmount: "1080", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", timeline: [], status: "payment_sent", createdAt: iso(-20 * 60 * 1000), updatedAt: iso(-10 * 60 * 1000) },
      { id: "pr-done", sellerId: "seller-online", buyerId: "buyer-offline", listingId: "listing-2", buyerName: "Buyer Name", buyerWhatsapp: "x", buyerNotes: "", usdtAmount: "500", fiatAmount: "1800", currency: "ILS", network: "ERC20", paymentMethod: "Bank Transfer", timeline: [], status: "completed", completedAt: iso(-15 * 60 * 1000), createdAt: iso(-60 * 60 * 1000), updatedAt: iso(-15 * 60 * 1000) },
    ] as AlphaExchangeDb["purchaseRequests"],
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

describe("getMarketplacePulse", () => {
  beforeEach(async () => {
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
    await endPresenceSession("pulse-test");
    for (const id of ["seller-online", "buyer-online", "admin-online"]) await recordUserPresence(id, "pulse-test", { clientId: crypto.randomUUID(), sequence: 1, active: true, activity: true });
  });

  it("counts only genuinely-online sellers (fresh presence)", async () => {
    const pulse = await getMarketplacePulse();
    // seller-online is fresh; seller-stale (30 min) is not within the 5-min window.
    expect(pulse.sellersOnline).toBe(1);
  });

  it("counts buyers online from real fresh presence, excluding admins", async () => {
    const pulse = await getMarketplacePulse();
    // buyer-online fresh (2 min); buyer-offline stale; admin excluded from buyer count.
    expect(pulse.buyersOnline).toBe(1);
  });

  it("counts active trades and completed trades from real statuses", async () => {
    const pulse = await getMarketplacePulse();
    expect(pulse.activeTrades).toBe(1);
    expect(pulse.completedTrades).toBe(1);
  });

  it("aggregates active listings, USDT available and trending network", async () => {
    const pulse = await getMarketplacePulse();
    expect(pulse.activeListings).toBe(3);
    expect(pulse.totalUsdtAvailable).toBe(1450);
    expect(pulse.trendingNetwork).toBe("TRC20");
    expect(pulse.popularPaymentMethod).toBeTruthy();
  });

  it("excludes balances below the minimum and sellers with three active trades", async () => {
    const db = seedDb();
    db.marketplaceListings[1].availableAmount = "199.999999";
    db.marketplaceListings[0].minimumTrade = "701";
    expect(await getMarketplacePulse(db)).toMatchObject({ activeListings: 1, totalUsdtAvailable: 250 });
    db.marketplaceListings[0].minimumTrade = "200";
    db.purchaseRequests.push(...["second", "third"].map(id => ({ ...db.purchaseRequests[0], id, usdtAmount: "200" })));
    expect(await getMarketplacePulse(db)).toMatchObject({ activeListings: 1, totalUsdtAvailable: 250 });
  });

  it("exposes a privacy-safe last completed trade (network + time only, no amounts/names)", async () => {
    const pulse = await getMarketplacePulse();
    expect(pulse.lastCompletedTrade).not.toBeNull();
    expect(pulse.lastCompletedTrade?.network).toBe("ERC20");
    const serialized = JSON.stringify(pulse);
    expect(serialized).not.toContain("Buyer Name");
    expect(serialized).not.toContain("1800");
  });

  it("builds an anonymized recent activity feed with no buyer identifiers", async () => {
    const pulse = await getMarketplacePulse();
    expect(pulse.recentActivity.length).toBeGreaterThan(0);
    for (const entry of pulse.recentActivity) {
      expect(["new_listing", "listing_renewed", "trade_completed", "seller_online"]).toContain(entry.type);
    }
    const serialized = JSON.stringify(pulse.recentActivity);
    expect(serialized).not.toContain("buyer-online");
    expect(serialized).not.toContain("Buyer Name");
    for (const privateId of ["pr-active", "pr-done", "seller-online", "seller-stale", "listing-1", "listing-2"]) expect(serialized).not.toContain(privateId);
  });

  it("does not publish draft listing activity or a seller's hidden presence", async () => {
    const db = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    db.marketplaceListings.push({ ...db.marketplaceListings[0], id: "private-draft", status: "draft", approvalStatus: "pending", network: "SOL" });
    db.users.find((entry) => entry.id === "seller-online")!.showLastActive = false;
    invalidateAlphaExchangeStoreCache();
    const pulse = await getMarketplacePulse();
    expect(pulse.recentActivity.filter((entry) => entry.type === "new_listing" || entry.type === "listing_renewed").some((entry) => entry.network === "SOL")).toBe(false);
    expect(pulse.recentActivity.filter((entry) => entry.type === "seller_online")).toEqual([]);
    expect(JSON.stringify(pulse)).not.toContain("private-draft");
  });

  it("an observed activity signal refreshes a stale user so they count as online", async () => {
    invalidateAlphaExchangeStoreCache();
    await recordUserPresence("buyer-offline", "pulse-test", { clientId: crypto.randomUUID(), sequence: 1, active: true, activity: true });
    const pulse = await getMarketplacePulse();
    expect(pulse.buyersOnline).toBe(2);
  });

  it.each(["buyer-online", "seller-online"])("keeps %s activity consistent across private and public profiles and polling", async userId => {
    const observed = (await getVisibleUserPresence([userId]))[userId];
    expect(observed.onlineStatus).toBe("online");
    expect(observed.lastActiveAt).toBeTruthy();
    const privateProfile = await getAccountProfileData(userId);
    const publicProfile = await getPublicUserProfileById({ userId });
    for (const profile of [privateProfile.profile, publicProfile?.profile]) {
      expect(profile).toMatchObject({ onlineStatus: "online", lastActiveAt: observed.lastActiveAt, lastSeenAt: observed.lastSeenAt });
    }
    await endPresenceSession("pulse-test");
    const offline = (await getVisibleUserPresence([userId]))[userId];
    expect(offline).toMatchObject({ onlineStatus: "offline", lastActiveAt: observed.lastActiveAt });
    expect((await getAccountProfileData(userId)).profile).toMatchObject({ onlineStatus: "offline", lastActiveAt: observed.lastActiveAt });
    expect((await getPublicUserProfileById({ userId }))?.profile).toMatchObject({ onlineStatus: "offline", lastActiveAt: observed.lastActiveAt });
  });

  it.each(["buyer-online", "seller-online"])("keeps blocked %s presence hidden on the initial profile and subsequent polling", async userId => {
    const db = globalThis.__alphaExchangeMemorySnapshot!;
    const subject = db.users.find(row => row.id === userId)!;
    const viewer = db.users.find(row => row.id === "buyer-offline")!;
    subject.blockedUserIds = [viewer.id];
    invalidateAlphaExchangeStoreCache();
    expect((await getPublicUserProfileById({ userId, viewerUserId: viewer.id }))?.profile).toMatchObject({ presenceHidden: true, lastActiveAt: null, lastSeenAt: null, onlineStatus: "offline" });
    expect((await getVisibleUserPresence([userId], viewer))[userId]).toMatchObject({ presenceHidden: true, lastActiveAt: null, lastSeenAt: null, onlineStatus: "offline" });
    expect((await getAccountProfileData(userId)).profile.onlineStatus).toBe("online");
  });
});
