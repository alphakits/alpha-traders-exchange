import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser } from "@/types/alpha-exchange";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";
import { isRequestableMarketplaceListing } from "@/lib/requestable-listing";
import { subscribeRealtimeEvents, type RealtimeEvent } from "@/lib/realtime";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
const fxReference = vi.hoisted(() => ({ rate: vi.fn() }));
vi.mock("@/lib/market-service", () => ({
  DEFAULT_USD_ILS_RATE: 3.05,
  getUsdtIlsReferenceRate: fxReference.rate,
}));

import {
  adminOverrideMarketplaceListing,
  createMarketplaceListing,
  getMarketplaceListings,
  deleteMarketplaceListingForSeller,
  getSellerListingWorkspaceSummary,
  invalidateAlphaExchangeStoreCache,
  renewMarketplaceListing,
  reviewMarketplaceListingByOwner,
  updateMarketplaceListingForSeller,
} from "@/lib/alpha-exchange-store";

const SELLER_ID = "seller-1";
const OWNER_ID = "owner-1";
const OTHER_ID = "other-seller";
const ADMIN_ID = "admin-1";

function user(id: string, role: "owner" | "admin" | "approved_seller"): AlphaExchangeUser {
  const now = new Date().toISOString();
  return {
    id, fullName: id, email: `${id}@example.test`, passwordHash: "fixture-hash",
    whatsappNumber: "+972500000000", role, roles: role === "owner" ? ["owner", "admin"] : [role],
    sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    sellerApprovalVerification: role === "approved_seller" ? createTestSellerApprovalVerification(now, OWNER_ID) : undefined,
    availabilityStatus: "available", onlineStatus: "online", createdAt: now, updatedAt: now,
    preferredNetworks: [], preferredPaymentMethods: [], profilePhotoUrl: "", languages: ["English"],
    bio: "", country: "Israel", city: "", coverBannerUrl: "", isFeaturedSeller: false,
    isProfileHidden: false, notificationPreferences: { inApp: true, email: false, sms: false },
    emailVerified: true, emailVerifiedAt: now, verifiedPhone: "+972500000000", phoneVerifiedAt: now,
    lifetimeCompletedVolumeUsdt: 0, sellerPrestigeRank: "bronze", sellerPromotionHistory: [], sellerAchievements: [],
  } as AlphaExchangeUser;
}

function snapshot(): AlphaExchangeDb {
  return globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
}

function identity(listingId: string, actorUserId = SELLER_ID) {
  return { listingId, sellerId: SELLER_ID, actorUserId };
}

function approvedListing(overrides: Partial<Parameters<typeof createMarketplaceListing>[0]> = {}) {
  return createMarketplaceListing({
    sellerId: SELLER_ID, sellerDisplayName: "Fixture seller", actorUserId: SELLER_ID,
    availableAmount: "1000", price: "3.30", currency: "ILS", network: "TRC20",
    paymentMethods: ["Face-to-Face (Meet in Person)"], minimumTrade: "200", maximumTrade: "1000",
    responseTime: "5 min", acceptedCommissionPolicy: true, ...overrides,
  });
}

type Action = "edit" | "pause" | "resume" | "renew" | "close";
function act(action: Action, listingId: string, actorUserId = SELLER_ID) {
  const input = identity(listingId, actorUserId);
  if (action === "renew") return renewMarketplaceListing(input);
  if (action === "close") return deleteMarketplaceListingForSeller(input);
  if (action === "edit") return updateMarketplaceListingForSeller({ ...input, sellerDescription: "Updated fixture terms" });
  return updateMarketplaceListingForSeller({ ...input, status: action === "pause" ? "paused" : "active" });
}

beforeEach(() => {
  fxReference.rate.mockReset().mockResolvedValue(4);
  globalThis.__alphaExchangeMemorySnapshot = {
    users: [user(OWNER_ID, "owner"), user(ADMIN_ID, "admin"), user(SELLER_ID, "approved_seller"), user(OTHER_ID, "approved_seller")],
    sellerApplications: [], marketplaceListings: [], purchaseRequests: [], commissionRecords: [], auditLogs: [],
    authSessions: [], passwordResetTokens: [], notifications: [], activityLog: [], disputes: [], sellerReports: [],
    trustSnapshots: [], trustScoreHistory: [], tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [],
    betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [], sellerReviews: [], __runtimeVersion: 0,
  } as never;
  globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});

describe("seller listing action boundaries", () => {
  it.each([
    { role: "buyer", roles: ["buyer"], sellerStatus: "buyer", sellerApprovalVerification: undefined },
    { disabled: true },
    { sellerStatus: "suspended" },
    { isProfileHidden: true },
    { availabilityStatus: "vacation" },
  ] as const)("rejects an ineligible publisher before a listing or broadcast is written: %j", async restriction => {
    Object.assign(snapshot().users.find(item => item.id === SELLER_ID)!, restriction);
    await expect(approvedListing()).rejects.toThrow();
    expect(snapshot().marketplaceListings).toEqual([]);
    expect(snapshot().notifications.filter(item => item.relatedListingId)).toEqual([]);
  });

  it("keeps a repeated owner approval from claiming credit or notifying buyers again", async () => {
    const listing = await approvedListing();
    const before = structuredClone(snapshot());
    const reviewed = await reviewMarketplaceListingByOwner({ listingId: listing.id, ownerUserId: OWNER_ID, decision: "approve" });
    expect(reviewed.ownerReviewedAt).toBeUndefined();
    expect(reviewed.ownerReviewedBy).toBeUndefined();
    expect(snapshot().notifications).toEqual(before.notifications);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);
  });

  it("rejects a listing below 200 USDT without publishing or consuming the operation ID", async () => {
    const clientOperationId = crypto.randomUUID();
    const before = structuredClone(snapshot());
    await expect(approvedListing({
      clientOperationId, availableAmount: "199.999999", minimumTrade: "199.999999", maximumTrade: "199.999999",
    })).rejects.toThrow(/at least 200 USDT/i);
    await expect(approvedListing({ clientOperationId, minimumTrade: "100" })).rejects.toThrow(/at least 200 USDT/i);
    expect(snapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(snapshot().notifications).toEqual(before.notifications);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);

    const exact = { clientOperationId, availableAmount: "200", minimumTrade: "200", maximumTrade: "200" };
    const published = await approvedListing(exact);
    expect(published).toMatchObject({ availableAmount: "200", minimumTrade: "200", maximumTrade: "200" });
    await expect(approvedListing(exact)).resolves.toMatchObject({ id: published.id });
    expect(snapshot().marketplaceListings).toHaveLength(1);
  });

  it("only lets the authenticated seller publish their own listing", async () => {
    await expect(approvedListing({ actorUserId: OTHER_ID })).rejects.toThrow();
    expect(snapshot().marketplaceListings).toEqual([]);
  });

  it("returns the same publication for matching retries and rejects changes under its operation ID", async () => {
    const operation = { clientOperationId: crypto.randomUUID() };
    const published = await approvedListing(operation);
    // Fill the last slot. A retry of the original request still deserves its original success.
    await approvedListing();
    const before = structuredClone(snapshot());
    fxReference.rate.mockRejectedValue(new Error("Quote temporarily unavailable"));
    await expect(approvedListing(operation)).resolves.toMatchObject({ id: published.id });
    await expect(approvedListing({ ...operation, availableAmount: "1100" })).rejects.toThrow(/different listing details/i);
    expect(snapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(snapshot().notifications).toEqual(before.notifications);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);
    fxReference.rate.mockResolvedValue(4);
    const other = await approvedListing({ ...operation, sellerId: OTHER_ID, actorUserId: OTHER_ID });
    expect(other.id).not.toBe(published.id);
  });

  it.each(["resume", "renew"] as const)("does not bypass the open listing limit through %s", async action => {
    const paused = await approvedListing();
    await act("pause", paused.id);
    await approvedListing();
    await approvedListing();
    const before = structuredClone(snapshot());
    await expect(act(action, paused.id)).rejects.toThrow(/2 open listings/);
    expect(snapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);
    expect(await getSellerListingWorkspaceSummary(SELLER_ID)).toMatchObject({ openListingCount: 2 });
  });

  it("still renews an already-counted active listing at the open listing limit", async () => {
    const active = await approvedListing();
    await approvedListing();
    await expect(act("renew", active.id)).resolves.toMatchObject({ status: "active" });
    expect(await getSellerListingWorkspaceSummary(SELLER_ID)).toMatchObject({ openListingCount: 2 });
  });

  it("lets only one concurrent resume claim the final open-listing slot", async () => {
    const first = await approvedListing();
    await act("pause", first.id);
    const second = await approvedListing();
    await act("pause", second.id);
    await approvedListing();
    const outcomes = await Promise.allSettled([act("resume", first.id), act("resume", second.id)]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(outcome => outcome.status === "rejected")).toHaveLength(1);
    expect(await getSellerListingWorkspaceSummary(SELLER_ID)).toMatchObject({ openListingCount: 2 });
  });

  it("rechecks seller authority when a concurrent account restriction forces a rebase", async () => {
    const listing = await approvedListing();
    const before = structuredClone(snapshot());
    fxReference.rate.mockImplementationOnce(async () => {
      const canonical = snapshot() as AlphaExchangeDb & { __runtimeVersion: number };
      canonical.users.find(item => item.id === SELLER_ID)!.disabled = true;
      canonical.__runtimeVersion += 1;
      return 4;
    });
    await expect(updateMarketplaceListingForSeller({ ...identity(listing.id), price: "3.31" }))
      .rejects.toThrow(/restricted/);
    expect(snapshot().users.find(item => item.id === SELLER_ID)?.disabled).toBe(true);
    expect(snapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);
  });

  it.each(["expired", "paused", "active"] as const)("requires renewal when a %s offer has passed its expiry", async status => {
    const listing = await approvedListing();
    const past = new Date(Date.now() - 60_000).toISOString();
    Object.assign(snapshot().marketplaceListings.find(item => item.id === listing.id)!, {
      status, expiresAt: past, expiredAt: past, expirationEmailPendingAt: past, expirationEmailSentAt: past,
    });
    invalidateAlphaExchangeStoreCache();
    await expect(act("resume", listing.id)).rejects.toThrow(/renew.*expired|expired.*renew/i);
    // Reads may perform the existing expiration transition, but must never
    // replace the expired terms with a newly advertised offer during rejection.
    const rejectedListing = snapshot().marketplaceListings.find(item => item.id === listing.id)!;
    expect([status, "expired"]).toContain(rejectedListing.status);
    expect(rejectedListing).toMatchObject({ expiresAt: past, availableAmount: "1000", price: "3.30" });
    expect(isRequestableMarketplaceListing(rejectedListing)).toBe(false);
    expect((await getMarketplaceListings("active")).some(item => item.id === listing.id)).toBe(false);

    const renewed = await renewMarketplaceListing(identity(listing.id));
    expect(renewed).toMatchObject({ status: "active", expiredAt: undefined, expirationEmailPendingAt: undefined, expirationEmailSentAt: undefined });
    expect(Date.parse(renewed.expiresAt!)).toBeGreaterThan(Date.now());
    const publicListing = (await getMarketplaceListings("active")).find(item => item.id === listing.id);
    expect(publicListing).toBeDefined();
    expect(isRequestableMarketplaceListing(publicListing!)).toBe(true);
  });

  it("restores a paused offer when a listing slot remains available", async () => {
    const listing = await approvedListing();
    await act("pause", listing.id);
    expect((await getMarketplaceListings("active")).some(item => item.id === listing.id)).toBe(false);
    await expect(act("resume", listing.id)).resolves.toMatchObject({ status: "active" });
    const publicListing = (await getMarketplaceListings("active")).find(item => item.id === listing.id);
    expect(publicListing).toBeDefined();
    expect(isRequestableMarketplaceListing(publicListing!)).toBe(true);
    expect(await getSellerListingWorkspaceSummary(SELLER_ID)).toMatchObject({ openListingCount: 1 });
  });

  it.each([OWNER_ID, ADMIN_ID])("preserves the canonical %s renewal exception at the seller listing limit", async actorUserId => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    try {
      const paused = await approvedListing();
      await act("pause", paused.id);
      await approvedListing();
      await approvedListing();
      await expect(renewMarketplaceListing({ listingId: paused.id, actorUserId }))
        .resolves.toMatchObject({ status: "active" });
      expect(await getSellerListingWorkspaceSummary(SELLER_ID)).toMatchObject({ openListingCount: 3 });
      await act("pause", paused.id);
      await expect(adminOverrideMarketplaceListing({ listingId: paused.id, adminUserId: actorUserId, action: "renew" }))
        .resolves.toMatchObject({ status: "active" });
      expect(await getSellerListingWorkspaceSummary(SELLER_ID)).toMatchObject({ openListingCount: 3 });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["edit", "pause", "resume", "renew", "close"] as const)("rechecks disabled seller authority before %s", async action => {
    const listing = await approvedListing();
    if (action === "resume") await act("pause", listing.id);
    snapshot().users.find(item => item.id === SELLER_ID)!.disabled = true;
    invalidateAlphaExchangeStoreCache();
    const before = structuredClone(snapshot());
    await expect(act(action, listing.id)).rejects.toThrow(/restricted/);
    expect(snapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);
  });

  it.each(["edit", "pause", "resume", "renew", "close"] as const)("rejects another seller impersonating the listing owner for %s", async action => {
    const listing = await approvedListing();
    if (action === "resume") await act("pause", listing.id);
    const before = structuredClone(snapshot());
    await expect(act(action, listing.id, OTHER_ID)).rejects.toThrow(/own listings|Admin access/);
    expect(snapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(snapshot().auditLogs).toEqual(before.auditLogs);
  });

  it("requires current seller approval before editing an existing listing", async () => {
    const listing = await approvedListing();
    Object.assign(snapshot().users.find(item => item.id === SELLER_ID)!, {
      role: "buyer", roles: ["buyer"], sellerStatus: "buyer", sellerApprovalVerification: undefined,
    });
    invalidateAlphaExchangeStoreCache();
    await expect(act("edit", listing.id)).rejects.toThrow(/seller approval|Approved seller/i);
  });

  it.each(["create", "quantity", "pause", "resume", "renew", "close"] as const)("confirms committed %s despite a failing realtime subscriber", async action => {
    const listing = await approvedListing();
    if (action === "resume") await act("pause", listing.id);
    const delivered: RealtimeEvent[] = [];
    const stopBroken = subscribeRealtimeEvents(event => {
      if (event.type.startsWith("listing.")) throw new Error("Fixture realtime delivery failed");
    });
    const stopHealthy = subscribeRealtimeEvents(event => { if (event.type.startsWith("listing.")) delivered.push(event); });
    let failure: unknown;
    try {
      try {
        if (action === "create") {
          await createMarketplaceListing({
            sellerId: SELLER_ID, sellerDisplayName: "Fixture seller", actorUserId: SELLER_ID,
            availableAmount: "900", price: "3.30", currency: "ILS", network: "TRC20",
            paymentMethods: ["Face-to-Face (Meet in Person)"], minimumTrade: "200", maximumTrade: "900",
            responseTime: "5 min", acceptedCommissionPolicy: true,
          });
        } else if (action === "quantity") {
          await updateMarketplaceListingForSeller({ ...identity(listing.id), availableAmount: "900" });
        } else await act(action, listing.id);
      } catch (error) { failure = error; }
      const saved = snapshot().marketplaceListings.find(item => item.id === listing.id)!;
      if (action === "create") expect(snapshot().marketplaceListings).toHaveLength(2);
      else if (action === "quantity") expect(saved.availableAmount).toBe("900");
      else if (action === "renew") expect(saved.lastRenewedAt).toBeTruthy();
      else expect(saved.status).toBe(action === "close" ? "closed" : action === "pause" ? "paused" : "active");
      expect(failure).toBeUndefined();
      if (action === "create") {
        const newListing = snapshot().marketplaceListings.find(item => item.id !== listing.id)!;
        expect(delivered.map(event => event.type)).toEqual(["listing.created", "listing.status_changed"]);
        expect(delivered[0].recipientUserId).toBe(SELLER_ID);
        expect(delivered[1].recipientUserId).toBeUndefined();
        expect(delivered[1].payload).toEqual({ listingId: newListing.id, status: "active" });
      } else {
        expect(delivered).toHaveLength(1);
      }
    } finally {
      stopBroken();
      stopHealthy();
    }
  });

  it("confirms a created listing when deferred trust publication fails", async () => {
    const healthy: RealtimeEvent[] = [];
    const stopBroken = subscribeRealtimeEvents(event => {
      if (event.type === "reputation.updated") throw new Error("Fixture trust stream failed");
    });
    const stopHealthy = subscribeRealtimeEvents(event => healthy.push(event));
    let failure: unknown;
    try {
      try {
        await createMarketplaceListing({
          sellerId: SELLER_ID, sellerDisplayName: "Fixture seller", actorUserId: SELLER_ID,
          availableAmount: "900", price: "3.30", currency: "ILS", network: "TRC20",
          paymentMethods: ["Face-to-Face (Meet in Person)"], minimumTrade: "200", maximumTrade: "900",
          responseTime: "5 min", acceptedCommissionPolicy: true,
        });
      } catch (error) { failure = error; }
      expect(snapshot().marketplaceListings).toHaveLength(1);
      expect(failure).toBeUndefined();
      expect(healthy.some(event => event.type === "reputation.updated")).toBe(true);
      expect(healthy.some(event => event.type === "listing.created")).toBe(true);
    } finally { stopBroken(); stopHealthy(); }
  });

  it("preserves the canonical owner's ability to close another seller's unlocked listing", async () => {
    const listing = await approvedListing();
    await expect(act("close", listing.id, OWNER_ID)).resolves.toBeUndefined();
    expect(snapshot().marketplaceListings.find(item => item.id === listing.id)?.status).toBe("closed");
  });
});

function commitOnAnotherInstance(change: (db: AlphaExchangeDb) => void) {
  const canonical = snapshot() as AlphaExchangeDb & { __runtimeVersion: number };
  change(canonical);
  canonical.__runtimeVersion += 1;
}
describe("listing cached retry peer review", () => {
  it("does not report a cached pause as saved when another instance resumed it", async () => {
    const listing = await approvedListing();
    await act("pause", listing.id);
    commitOnAnotherInstance(db => {
      const current = db.marketplaceListings.find(row => row.id === listing.id)!;
      current.status = "active"; current.updatedAt = new Date(Date.now() + 1000).toISOString();
    });
    await expect(act("pause", listing.id)).resolves.toMatchObject({ status: "paused" });
    expect(snapshot().marketplaceListings.find(row => row.id === listing.id)?.status).toBe("paused");
  });
  it("rechecks disabled seller authority before returning an identical cached pause", async () => {
    const listing = await approvedListing();
    await act("pause", listing.id);
    commitOnAnotherInstance(db => { db.users.find(row => row.id === SELLER_ID)!.disabled = true; });
    await expect(act("pause", listing.id)).rejects.toThrow(/restricted/);
  });
  it("does not report a cached close as saved when another instance reopened it", async () => {
    const listing = await approvedListing();
    await act("close", listing.id);
    commitOnAnotherInstance(db => {
      const current = db.marketplaceListings.find(row => row.id === listing.id)!;
      current.status = "active"; current.closedAt = undefined; current.updatedAt = new Date(Date.now() + 1000).toISOString();
    });
    await act("close", listing.id);
    expect(snapshot().marketplaceListings.find(row => row.id === listing.id)?.status).toBe("closed");
  });
});
