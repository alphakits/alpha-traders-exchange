// Synthetic quote for lifecycle tests; feed failures and price boundaries have separate coverage.
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.05, getUsdtIlsReferenceRate: async () => 4 }));

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

import {
  createMarketplaceListing,
  downloadMarketplaceComplianceEvidenceById,
  submitMarketplaceEnforcementPaymentBySeller,
  updateOwnerMarketplaceComplianceRecoveryWallet,
  getSellerMarketplaceEnforcementStatus,
  invalidateAlphaExchangeStoreCache,
  issueMarketplaceEnforcementFeeByAdmin,
  markMarketplaceEnforcementFeePaidByAdmin,
  renewMarketplaceListing,
  reviewMarketplaceListingByOwner,
  revokeSellerMarketplacePrivilegesByAdmin,
  updateMarketplaceListingForSeller,
} from "@/lib/alpha-exchange-store";

const OWNER_ID = "owner-1";
const ADMIN_ID = "admin-1";
const SELLER_ID = "seller-1";
const TEST_EVIDENCE_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9pW9mWQAAAAASUVORK5CYII=";

function createUser(id: string, role: "owner" | "admin" | "approved_seller") {
  const now = new Date().toISOString();
  return {
    id,
    fullName: id,
    email: `${id}@example.com`,
    passwordHash: "hash",
    whatsappNumber: "+972500000000",
    role,
    roles: role === "owner" ? ["owner", "admin"] : [role],
    sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    availabilityStatus: "available",
    onlineStatus: "online",
    createdAt: now,
    updatedAt: now,
    preferredNetworks: [],
    preferredPaymentMethods: [],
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
    verifiedPhone: "+972500000000",
    phoneVerifiedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerPromotionHistory: [],
    sellerAchievements: [],
    sellerBankAccounts: role === "approved_seller" ? [{
      id: `bank-${id}-leumi`,
      sellerId: id,
      accountHolderName: id,
      bankName: "Bank Leumi",
      branchNumber: "123",
      accountNumber: "1234567890",
      accountLast4: "7890",
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    }] : undefined,
    ownerSettings: role === "owner"
      ? {
          marketplaceComplianceRecoveryWallet: {
            network: "TRC20",
            walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
            defaultPaymentRail: "manual_wallet_transfer",
            updatedAt: now,
            updatedByUserId: id,
          },
        }
      : undefined,
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      createUser(OWNER_ID, "owner"),
      createUser(ADMIN_ID, "admin"),
      createUser(SELLER_ID, "approved_seller"),
    ] as AlphaExchangeDb["users"],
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

function seedHistoricalCase(feeAmount: number) {
  const db = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
  const now = new Date().toISOString();
  const address = "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";
  const record = { id: "historical-case", sellerId: SELLER_ID, violationNumber: 1, status: "active" as const,
    feeAmount, feeCurrency: "USDT" as const, recoveryWalletAddress: address, recoveryWalletNetwork: "TRC20" as const,
    recoveryPaymentQrPayload: address, recoveryPaymentStatus: "pending_payment" as const, reason: "Historical fee",
    issuedByUserId: ADMIN_ID, issuedAt: now, createdAt: now, updatedAt: now };
  db.marketplaceEnforcementRecords = [record];
  const evidence = {id:"historical-evidence",fileName:"trade-record.png",mimeType:"image/png",sizeBytes:68,
    url:"/api/alpha-exchange/admin/sellers/seller-1/compliance-evidence/historical-evidence", uploadedAt:now, uploadedByUserId:ADMIN_ID};
  db.marketplaceEnforcementAuditLog = [{id:"historical-audit", sellerId:SELLER_ID, enforcementRecordId:record.id, action:"fee_issued",
    actorUserId:ADMIN_ID, createdAt:now, evidenceReferences:[evidence], metadata:{recoveryWalletAddress:address}}];
  globalThis.__alphaExchangeMemoryEvidenceContent = new Map([["db://alpha-exchange-evidence/compliance/seller-1/historical-evidence.png",Buffer.from(TEST_EVIDENCE_DATA_URL.split(",")[1],"base64")]]);
  invalidateAlphaExchangeStoreCache();
  return record;
}

async function createApprovedListing() {
  const listing = await createMarketplaceListing({
    sellerId: SELLER_ID,
    sellerDisplayName: "Seller One",
    availableAmount: "500",
    price: "3.55",
    currency: "ILS",
    network: "TRC20",
    paymentMethods: ["Bank Transfer"],
    bankName: "Bank Leumi",
    minimumTrade: "50",
    maximumTrade: "500",
    responseTime: "5 min",
    acceptedCommissionPolicy: true,
    actorUserId: SELLER_ID,
  });
  await reviewMarketplaceListingByOwner({
    listingId: listing.id,
    ownerUserId: OWNER_ID,
    decision: "approve",
  });
  return listing;
}

describe("marketplace enforcement workflow", () => {
  beforeEach(() => {
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
  });

  it("refuses a new recovery charge before recording evidence or a fee", async () => {
    await expect(issueMarketplaceEnforcementFeeByAdmin({sellerId: SELLER_ID, actorUserId: ADMIN_ID, feeAmount:6.25,
      reason:"Reviewed case", adminNotes:"Reviewed records", evidenceFiles:[{fileName:"test.png",mimeType:"image/png",fileData:TEST_EVIDENCE_DATA_URL}]
    })).rejects.toThrow(/collection is paused/i);
    await expect(updateOwnerMarketplaceComplianceRecoveryWallet({actorUserId:OWNER_ID,network:"TRC20",walletAddress:"TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE"})).rejects.toThrow(/collection is paused/i);
    await expect(getSellerMarketplaceEnforcementStatus(SELLER_ID)).resolves.toMatchObject({restricted:false,totalCases:0});
  });

  it("keeps historical evidence and suppresses its old receiving instructions", async () => {
    const original = seedHistoricalCase(6.25);
    const result = await getSellerMarketplaceEnforcementStatus(SELLER_ID);
    expect(result.activeRecord?.id).toBe(original.id);
    expect(JSON.stringify(result)).not.toContain(original.recoveryWalletAddress);
    const evidenceId = result.recentAuditEntries[0]?.evidenceReferences?.[0]?.id;
    const downloaded = await downloadMarketplaceComplianceEvidenceById({
      sellerId: SELLER_ID,
      evidenceId: evidenceId!,
      actorUserId: ADMIN_ID,
      actorRole: "admin",
    });
    expect(downloaded.buffer).toEqual(Buffer.from(TEST_EVIDENCE_DATA_URL.split(",")[1], "base64"));
    expect(downloaded.evidence.fileName).toBe("trade-record.png");
  });

  it("blocks seller listing edits and renew while enforcement restriction is active", async () => {
    const listing = await createApprovedListing();

    seedHistoricalCase(125);

    await expect(updateMarketplaceListingForSeller({
      listingId: listing.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      price: "3.57",
      changeReason: "Price update",
      changeExplanation: "Market moved",
    })).rejects.toThrow(/temporarily restricted/i);

    await expect(renewMarketplaceListing({
      listingId: listing.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
    })).rejects.toThrow(/temporarily restricted/i);
  });

  it("restores seller permissions only after the owner reviews an existing receipt", async () => {
    const listing = await createApprovedListing();

    seedHistoricalCase(80);

    await expect(submitMarketplaceEnforcementPaymentBySeller({sellerId:SELLER_ID,caseId:"superseded",previousTransferReference:"receipt-1"})).rejects.toThrow(/current recovery case/i);
    await expect(submitMarketplaceEnforcementPaymentBySeller({sellerId:SELLER_ID,caseId:"historical-case"})).rejects.toThrow(/existing transfer/i);
    await expect(markMarketplaceEnforcementFeePaidByAdmin({sellerId:SELLER_ID,actorUserId:OWNER_ID})).rejects.toThrow(/receipt/i);
    await submitMarketplaceEnforcementPaymentBySeller({sellerId:SELLER_ID,caseId:"historical-case",previousTransferReference:"receipt-1"});
    await expect(markMarketplaceEnforcementFeePaidByAdmin({sellerId:SELLER_ID,actorUserId:ADMIN_ID})).rejects.toThrow(/Owner access/i);
    await markMarketplaceEnforcementFeePaidByAdmin({sellerId:SELLER_ID,actorUserId:OWNER_ID,reason:"Original receipt verified"});
    const saved = (globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb).marketplaceEnforcementRecords?.[0];
    expect(saved?.recoveryPaymentSubmissionNote).toBe("receipt-1");
    expect(saved?.recoveryWalletAddress).toBe("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");

    const enforcement = await getSellerMarketplaceEnforcementStatus(SELLER_ID);
    expect(enforcement.restricted).toBe(false);
    expect(enforcement.activeRecord).toBeUndefined();

    await expect(updateMarketplaceListingForSeller({
      listingId: listing.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      price: "3.58",
      changeReason: "Price update",
      changeExplanation: "Market moved",
    })).resolves.toMatchObject({ id: listing.id, price: "3.58" });
  });

  it("permanently revokes seller privileges and closes open listings", async () => {
    const listing = await createApprovedListing();

    seedHistoricalCase(90);

    await revokeSellerMarketplacePrivilegesByAdmin({
      sellerId: SELLER_ID,
      actorUserId: ADMIN_ID,
      reason: "Second confirmed violation",
    });

    const db = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
    const seller = db.users.find((user) => user.id === SELLER_ID);
    const revokedListing = db.marketplaceListings.find((item) => item.id === listing.id);

    expect(seller?.sellerStatus).toBe("buyer");
    expect(seller?.roles).toContain("buyer");
    expect(revokedListing?.status).toBe("closed");

    const audit = db.auditLogs.find((entry) => entry.action === "marketplace_enforcement_seller_revoked" && entry.targetUserId === SELLER_ID);
    expect(audit).toBeDefined();
  });
});
