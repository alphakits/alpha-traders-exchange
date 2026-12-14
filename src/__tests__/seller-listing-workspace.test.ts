import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";
import { demandTestListing, demandTestUser } from "@/test-utils/usdt-demand-fixtures";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

const mockLoadSnapshot = vi.fn();
const mockSaveSnapshot = vi.fn();

vi.mock("@/lib/alpha-exchange-repository", () => ({
  getAlphaExchangeRepository: vi.fn(async () => ({
    loadSnapshot: mockLoadSnapshot,
    saveSnapshot: mockSaveSnapshot,
  })),
}));

import { getSellerListingWorkspaceSummary } from "@/lib/alpha-exchange-store";

function buildDb(overrides: Partial<AlphaExchangeDb> = {}): AlphaExchangeDb {
  const { adminAnnouncementRuns, sellerReviews, ...restOverrides } = overrides;
  return {
    users: [],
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
    adminAnnouncementRuns: adminAnnouncementRuns ?? [],
    sellerReviews: sellerReviews ?? [],
    ...restOverrides,
  };
}

beforeEach(() => {
  mockLoadSnapshot.mockReset();
  mockSaveSnapshot.mockReset();
  mockLoadSnapshot.mockResolvedValue(buildDb());
});

describe("seller listing workspace summary", () => {
  it("allows a seller to create another listing when existing listings are paused", async () => {
    const seller = demandTestUser("seller-1", true);
    seller.sellerApprovalVerification = createTestSellerApprovalVerification();
    seller.whatsappPhoneVerification = { phone: seller.whatsappNumber, verifiedAt: seller.createdAt };
    const db = buildDb({
      users: [seller],
      marketplaceListings: [
        {
          id: "listing-1",
          sellerId: "seller-1",
          sellerName: "Seller One",
          title: "Listing 1",
          price: "100",
          currency: "USD",
          availableAmount: "100",
          minimumTrade: "10",
          maximumTrade: "100",
          network: "TRC20",
          status: "paused",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        } as never,
        {
          id: "listing-2",
          sellerId: "seller-1",
          sellerName: "Seller One",
          title: "Listing 2",
          price: "100",
          currency: "USD",
          availableAmount: "100",
          minimumTrade: "10",
          maximumTrade: "100",
          network: "TRC20",
          status: "paused",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        } as never,
      ],
    });
    mockLoadSnapshot.mockResolvedValue(db);

    const summary = await getSellerListingWorkspaceSummary("seller-1");
    expect(summary.openListingCount).toBe(0);
    expect(summary.canCreateListing).toBe(true);
    expect(summary.blockedReason).toBeNull();
  });

  it.each([
    { account: "missing", users: [], blockedReason: "This account is restricted." },
    { account: "buyer", users: [demandTestUser("seller-1")], blockedReason: "Approved seller access is required." },
  ])("keeps a $account account ineligible even with no occupied listing slots", async ({ users, blockedReason }) => {
    const db = buildDb({
      users,
      marketplaceListings: [{ ...demandTestListing("seller-1"), status: "paused" }],
    });
    const summary = await getSellerListingWorkspaceSummary("seller-1", db);
    expect(summary).toMatchObject({ openListingCount: 0, canCreateListing: false, blockedReason });
  });
});
