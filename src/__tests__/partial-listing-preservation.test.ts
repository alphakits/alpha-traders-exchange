// Synthetic quote for lifecycle tests; feed failures and price boundaries have separate coverage.
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.05, getUsdtIlsReferenceRate: async () => 4 }));

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser, SellerStatus, UserRole } from "@/types/alpha-exchange";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

import {
  closePurchaseRequestManually,
  createMarketplaceListing,
  createPurchaseRequest,
  downloadTradeEvidenceContent,
  getAccountProfileData,
  getCommissionRecordsForAdmin,
  getNotificationsForUser,
  getFirstActiveTradeForUser,
  getMarketplaceListings,
  getMyMarketplaceListings,
  getMyPurchaseRequests,
  invalidateAlphaExchangeStoreCache,
  renewMarketplaceListing,
  submitBuyerTradeReview,
  TradeBlockedError,
  updateCommissionPaymentStatus,
  updateMarketplaceListingForSeller,
  updatePurchaseRequestStatus,
  uploadTradeEvidence,
} from "@/lib/alpha-exchange-store";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=";

const SELLER_ID = "seller-1";
const SELLER_TWO_ID = "seller-2";
const BUYER_ONE_ID = "buyer-1";
const BUYER_TWO_ID = "buyer-2";
const BUYER_THREE_ID = "buyer-3";
const OWNER_ID = "owner-1";

function createUser(id: string, email: string, role: "owner" | "buyer" | "approved_seller"): AlphaExchangeUser {
  const now = new Date().toISOString();
  const roles: UserRole[] = role === "owner" ? ["owner", "admin"] : [role];
  const sellerStatus: SellerStatus = role === "approved_seller" ? "approved_seller" : "buyer";
  const sellerSequence = Number(id.match(/\d+$/)?.[0] ?? "1");
  const hapoalimAccountNumber = String(1_000_000_000 + sellerSequence);
  const leumiAccountNumber = String(2_000_000_000 + sellerSequence);
  return {
    id,
    fullName: id,
    email,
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
    languages: ["English"],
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
    verifiedPhone: "+972500000000",
    phoneVerifiedAt: now,
    onboardingSelection: role === "buyer" ? "buyer" : undefined,
    onboardingCompletedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerRankOverride: undefined,
    sellerPromotionHistory: [],
    sellerAchievements: [],
    sellerBankAccounts: role === "approved_seller" ? [
      {
        id: `seller-bank-${id}-hapoalim`,
        sellerId: id,
        accountHolderName: `Seller ${sellerSequence}`,
        bankName: "Bank Hapoalim",
        branchNumber: "123",
        accountNumber: hapoalimAccountNumber,
        accountLast4: hapoalimAccountNumber.slice(-4),
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `seller-bank-${id}-leumi`,
        sellerId: id,
        accountHolderName: `Seller ${sellerSequence}`,
        bankName: "Bank Leumi",
        branchNumber: "456",
        accountNumber: leumiAccountNumber,
        accountLast4: leumiAccountNumber.slice(-4),
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      },
    ] : undefined,
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      createUser(OWNER_ID, "owner@example.test", "owner"),
      createUser(SELLER_ID, "seller@example.com", "approved_seller"),
      createUser(BUYER_ONE_ID, "buyer-one@example.com", "buyer"),
      createUser(BUYER_TWO_ID, "buyer-two@example.com", "buyer"),
      createUser(BUYER_THREE_ID, "buyer-three@example.com", "buyer"),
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
    __runtimeVersion: 0,
  };
}

async function completeTrade(input: {
  listingId: string;
  buyerId: string;
  buyerName: string;
  amount: string;
  runDeferredTrustWrite?: boolean;
}) {
  const request = await createPurchaseRequest({
    buyerId: input.buyerId,
    listingId: input.listingId,
    usdtAmount: input.amount,
    buyerName: input.buyerName,
    buyerWhatsapp: "+972500000001",
    buyerNotes: `Buying ${input.amount} USDT`,
    buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
    bankName: "Bank Hapoalim",
    actorUserId: input.buyerId,
  });

  await updatePurchaseRequestStatus({
    requestId: request.request.id,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "accepted",
  });

  await uploadTradeEvidence({
    purchaseRequestId: request.request.id,
    actorUserId: input.buyerId,
    actorRole: "buyer",
    side: "buyer",
    fileName: "buyer-proof.png",
    mimeType: "image/png",
    sizeBytes: 68,
    contentBase64: PNG_BASE64,
  });

  await updatePurchaseRequestStatus({
    requestId: request.request.id,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "funds_received",
  });

  await updatePurchaseRequestStatus({
    requestId: request.request.id,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "usdt_release_pending",
  });

  const sellerEvidence = await uploadTradeEvidence({
    purchaseRequestId: request.request.id,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    side: "seller",
    fileName: "seller-proof.png",
    mimeType: "image/png",
    sizeBytes: 68,
    contentBase64: PNG_BASE64,
  });
  expect(sellerEvidence.request.status).toBe("usdt_sent");

  const completion = await updatePurchaseRequestStatus({
    requestId: request.request.id,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "completed",
    completionMode: "seller",
  });
  if (input.runDeferredTrustWrite && completion.deferredTrustWrite) {
    await completion.deferredTrustWrite();
  }

  return request.request.id;
}

async function markCommissionPaid(purchaseRequestId: string) {
  const commissions = await getCommissionRecordsForAdmin();
  const commission = commissions.find((record) => record.purchaseRequestId === purchaseRequestId);
  expect(commission).toBeDefined();
  await updateCommissionPaymentStatus({
    commissionId: commission!.id,
    actorUserId: OWNER_ID,
    paymentStatus: "paid",
    reason: "Settled during partial listing lifecycle regression test.",
  });
}

async function advanceTradeToUsdtSent(input: { requestId: string; buyerId: string }) {
  await updatePurchaseRequestStatus({
    requestId: input.requestId,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "accepted",
  });
  await uploadTradeEvidence({
    purchaseRequestId: input.requestId,
    actorUserId: input.buyerId,
    actorRole: "buyer",
    side: "buyer",
    fileName: "buyer-proof.png",
    mimeType: "image/png",
    sizeBytes: 68,
    contentBase64: PNG_BASE64,
  });
  await updatePurchaseRequestStatus({
    requestId: input.requestId,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "funds_received",
  });
  await updatePurchaseRequestStatus({
    requestId: input.requestId,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    nextStatus: "usdt_release_pending",
  });
  const sellerEvidence = await uploadTradeEvidence({
    purchaseRequestId: input.requestId,
    actorUserId: SELLER_ID,
    actorRole: "approved_seller",
    side: "seller",
    fileName: "seller-proof.png",
    mimeType: "image/png",
    sizeBytes: 68,
    contentBase64: PNG_BASE64,
  });
  expect(sellerEvidence.request.status).toBe("usdt_sent");
}

describe("partial listing preservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
  });

  it("defers listing expiry until its final active trade is cancelled", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID, sellerDisplayName: "Seller One", availableAmount: "1000", price: "3.20",
      currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim",
      minimumTrade: "200", maximumTrade: "1000", responseTime: "5 min",
      acceptedCommissionPolicy: true, actorUserId: SELLER_ID,
    });
    for (const buyerId of [BUYER_ONE_ID, BUYER_TWO_ID]) {
      const created = await createPurchaseRequest({
        buyerId, listingId: listing.id, usdtAmount: "200", buyerName: buyerId,
        buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        bankName: "Bank Hapoalim", actorUserId: buyerId,
      });
      await updatePurchaseRequestStatus({ requestId: created.request.id, actorUserId: SELLER_ID,
        actorRole: "approved_seller", nextStatus: "accepted" });
    }
    const initial = globalThis.__alphaExchangeMemorySnapshot!;
    const liveListing = initial.marketplaceListings.find((entry) => entry.id === listing.id)!;
    liveListing.expiresAt = new Date(Date.now() - 60_000).toISOString();
    const representativeId = liveListing.activeTradeRequestId!;
    const remainingId = initial.purchaseRequests.find((entry) => entry.id !== representativeId)!.id;
    invalidateAlphaExchangeStoreCache();

    await updatePurchaseRequestStatus({ requestId: representativeId, actorUserId: SELLER_ID,
      actorRole: "approved_seller", nextStatus: "cancelled" });
    const afterFirstCancellation = globalThis.__alphaExchangeMemorySnapshot!;
    expect(afterFirstCancellation.marketplaceListings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "matched", activeTradeRequestId: remainingId, availableAmount: "1000",
    });
    expect(afterFirstCancellation.marketplaceListings.find((entry) => entry.id === listing.id)?.expiredAt).toBeUndefined();
    expect(afterFirstCancellation.marketplaceListings.find((entry) => entry.id === listing.id)?.expirationEmailPendingAt).toBeUndefined();
    expect(afterFirstCancellation.notifications.filter((entry) => entry.title === "Listing expired")).toHaveLength(0);
    expect(afterFirstCancellation.auditLogs.filter((entry) => entry.action === "listing_expired")).toHaveLength(0);

    await updatePurchaseRequestStatus({ requestId: remainingId, actorUserId: SELLER_ID,
      actorRole: "approved_seller", nextStatus: "cancelled" });
    const afterFinalCancellation = globalThis.__alphaExchangeMemorySnapshot!;
    expect(afterFinalCancellation.marketplaceListings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "expired", availableAmount: "1000",
    });
    expect(afterFinalCancellation.marketplaceListings.find((entry) => entry.id === listing.id)?.activeTradeRequestId).toBeUndefined();
    expect(afterFinalCancellation.notifications.filter((entry) => entry.title === "Listing expired")).toHaveLength(2);
    expect(afterFinalCancellation.auditLogs.filter((entry) => entry.action === "listing_expired")).toHaveLength(1);
  });

  it("keeps an overdue listing reserved when one of multiple active trades completes", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID, sellerDisplayName: "Seller One", availableAmount: "1000", price: "3.20",
      currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim",
      minimumTrade: "200", maximumTrade: "1000", responseTime: "5 min",
      acceptedCommissionPolicy: true, actorUserId: SELLER_ID,
    });
    const createRequest = (buyerId: string) => createPurchaseRequest({
      buyerId, listingId: listing.id, usdtAmount: "200", buyerName: buyerId,
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      bankName: "Bank Hapoalim", actorUserId: buyerId,
    });
    const completing = await createRequest(BUYER_ONE_ID);
    await advanceTradeToUsdtSent({ requestId: completing.request.id, buyerId: BUYER_ONE_ID });
    const remaining = await createRequest(BUYER_TWO_ID);
    await updatePurchaseRequestStatus({ requestId: remaining.request.id, actorUserId: SELLER_ID,
      actorRole: "approved_seller", nextStatus: "accepted" });
    const liveListing = globalThis.__alphaExchangeMemorySnapshot!.marketplaceListings.find((entry) => entry.id === listing.id)!;
    liveListing.expiresAt = new Date(Date.now() - 60_000).toISOString();
    invalidateAlphaExchangeStoreCache();

    await updatePurchaseRequestStatus({ requestId: completing.request.id, actorUserId: SELLER_ID,
      actorRole: "approved_seller", nextStatus: "completed", completionMode: "seller" });
    const snapshot = globalThis.__alphaExchangeMemorySnapshot!;
    expect(snapshot.marketplaceListings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "matched", activeTradeRequestId: remaining.request.id, availableAmount: "800", maximumTrade: "800",
    });
    expect(snapshot.marketplaceListings.find((entry) => entry.id === listing.id)?.expiredAt).toBeUndefined();
    expect(snapshot.auditLogs.filter((entry) => entry.action === "listing_expired")).toHaveLength(0);
    expect(snapshot.commissionRecords.filter((entry) => entry.purchaseRequestId === completing.request.id)).toHaveLength(1);
  });

  it.each([
    { previousMaximum: "500", explicitMaximum: undefined, expectedMaximum: "2000", purchaseAllowed: true },
    { previousMaximum: "400", explicitMaximum: undefined, expectedMaximum: "400", purchaseAllowed: false },
    { previousMaximum: "500", explicitMaximum: "500", expectedMaximum: "500", purchaseAllowed: false },
  ])("keeps buyer limits consistent after replenishing 500 to 2000: %j", async ({ previousMaximum, explicitMaximum, expectedMaximum, purchaseAllowed }) => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID, sellerDisplayName: "Seller One", availableAmount: "500", price: "3.20",
      currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim",
      minimumTrade: "200", maximumTrade: previousMaximum, responseTime: "5 min",
      acceptedCommissionPolicy: true, actorUserId: SELLER_ID,
    });
    const edited = await updateMarketplaceListingForSeller({
      listingId: listing.id, sellerId: SELLER_ID, actorUserId: SELLER_ID,
      availableAmount: "2000", maximumTrade: explicitMaximum,
    });
    expect(edited).toMatchObject({ availableAmount: "2000", maximumTrade: expectedMaximum, minimumTrade: "200" });
    invalidateAlphaExchangeStoreCache();
    const saved = (globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).marketplaceListings.find(item => item.id === listing.id);
    expect(saved?.maximumTrade).toBe(expectedMaximum);
    const purchase = createPurchaseRequest({
      buyerId: BUYER_ONE_ID, listingId: listing.id, usdtAmount: "700", buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001", buyerNotes: "Replenished inventory", bankName: "Bank Hapoalim",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", actorUserId: BUYER_ONE_ID,
    });
    if (purchaseAllowed) await expect(purchase).resolves.toMatchObject({ request: { usdtAmount: "700" } });
    else await expect(purchase).rejects.toThrow(`Maximum trade for this listing is ${expectedMaximum} USDT.`);
  });

  it("assigns one canonical trade ID at request creation and keeps linked records aligned", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "250",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Buying 250 USDT",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      bankName: "Bank Hapoalim",
      actorUserId: BUYER_ONE_ID,
    });

    const tradeId = created.request.tradeId;
    expect(tradeId).toMatch(/^trade-/);

    let snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    expect(snapshot.notifications.find((entry) => entry.relatedRequestId === created.request.id)?.relatedTradeId).toBe(tradeId);
    expect(snapshot.auditLogs.find((entry) => entry.purchaseRequestId === created.request.id && entry.action === "purchase_request_submitted")).toBeDefined();

    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });

    await uploadTradeEvidence({
      purchaseRequestId: created.request.id,
      actorUserId: BUYER_ONE_ID,
      actorRole: "buyer",
      side: "buyer",
      fileName: "buyer-proof.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: PNG_BASE64,
    });

    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "funds_received",
    });

    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "usdt_release_pending",
    });

    const sellerEvidence = await uploadTradeEvidence({
      purchaseRequestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      side: "seller",
      fileName: "seller-proof.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: PNG_BASE64,
    });
    expect(sellerEvidence.request.status).toBe("usdt_sent");

    const completion = await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "completed",
      completionMode: "seller",
    });
    await completion.deferredTrustWrite?.();

    snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    const request = snapshot.purchaseRequests.find((entry) => entry.id === created.request.id);
    expect(request?.tradeId).toBe(tradeId);
    expect(snapshot.notifications.filter((entry) => entry.relatedRequestId === created.request.id).every((entry) => entry.relatedTradeId === tradeId)).toBe(true);
    expect(snapshot.commissionRecords.find((entry) => entry.purchaseRequestId === created.request.id)).toMatchObject({
      tradeId,
      listingId: listing.id,
      sellerId: SELLER_ID,
      buyerId: BUYER_ONE_ID,
    });
  });

  it("persists all three seller payment methods and three supported banks on a listing", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"],
      bankName: "Bank Hapoalim, Bank Leumi, Discount",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    expect(listing.paymentMethods).toEqual(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"]);
    expect(listing.bankName).toBe("Bank Hapoalim, Bank Leumi, Discount");
  });

  it("persists a full seller edit for buyers while adding Cardless ATM without a payout account", async () => {
    const original = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Face-to-Face (Meet in Person)"],
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const updated = await updateMarketplaceListingForSeller({
      listingId: original.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      availableAmount: "750",
      price: "3.24",
      currency: "ILS",
      network: "BEP20",
      paymentMethods: ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
      bankName: "Bank Hapoalim",
      minimumTrade: "250",
      maximumTrade: "700",
      sellerDescription: "Fast local settlement.",
      responseTime: "10 min",
      changeReason: "Price updated",
      changeExplanation: "Updated every editable listing field.",
    });

    const publicListing = (await getMarketplaceListings("active")).find((listing) => listing.id === original.id);
    expect(updated).toMatchObject({
      availableAmount: "750",
      price: "3.24",
      currency: "ILS",
      network: "BEP20",
      paymentMethod: "Face-to-Face (Meet in Person)",
      paymentMethods: ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
      bankName: "Bank Hapoalim",
      minimumTrade: "250",
      maximumTrade: "700",
      sellerDescription: "Fast local settlement.",
      responseTime: "10 min",
      status: "active",
      approvalStatus: "approved",
    });
    expect(updated.bankAccountId).toBeUndefined();
    expect(publicListing).toMatchObject({
      id: original.id,
      availableAmount: "750",
      price: "3.24",
      currency: "ILS",
      network: "BEP20",
      paymentMethods: ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
      bankName: "Bank Hapoalim",
      minimumTrade: "250",
      maximumTrade: "700",
      sellerDescription: "Fast local settlement.",
      responseTime: "10 min",
      status: "active",
      approvalStatus: "approved",
    });
  });

  it("uses the buyer-selected payment method throughout the trade request", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer", "Face-to-Face (Meet in Person)"],
      bankName: "Bank Hapoalim, Bank Leumi",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "250",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Meet in person",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Face-to-Face (Meet in Person)",
      safetyAcknowledged: true,
      actorUserId: BUYER_ONE_ID,
    });

    expect(created.request.paymentMethod).toBe("Face-to-Face (Meet in Person)");
    expect(created.request.bankName).toBeUndefined();
    expect(created.request.buyerSafetyAcknowledged).toBe(true);
  });

  it("returns updated seller and buyer profile stats immediately after trade completion", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const beforeSeller = await getAccountProfileData(SELLER_ID);
    const beforeBuyer = await getAccountProfileData(BUYER_ONE_ID);
    expect(beforeSeller.stats.kind).toBe("seller");
    expect(beforeBuyer.stats.kind).toBe("buyer");

    await completeTrade({
      listingId: listing.id,
      buyerId: BUYER_ONE_ID,
      buyerName: "Buyer One",
      amount: "250",
    });

    const afterSeller = await getAccountProfileData(SELLER_ID);
    const afterBuyer = await getAccountProfileData(BUYER_ONE_ID);

    expect(afterSeller.stats.kind).toBe("seller");
    expect(afterBuyer.stats.kind).toBe("buyer");
    if (afterSeller.stats.kind !== "seller" || afterBuyer.stats.kind !== "buyer") {
      throw new Error("Expected seller and buyer profile stats.");
    }
    expect(afterSeller.stats.completedTrades).toBe(1);
    expect(afterSeller.stats.activeListings).toBe(1);
    expect(afterSeller.stats.lifetimeCompletedVolumeUsdt).toBe(250);
    expect(afterBuyer.stats.activeTrades).toBe(0);
    expect(afterBuyer.stats.completedTrades).toBe(1);
  });

  it("keeps a partially sold listing active with the remaining quantity", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    await completeTrade({
      listingId: listing.id,
      buyerId: BUYER_ONE_ID,
      buyerName: "Buyer One",
      amount: "250",
      runDeferredTrustWrite: true,
    });

    invalidateAlphaExchangeStoreCache();
    const listings = await getMyMarketplaceListings(SELLER_ID);
    expect(listings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: listing.id,
          status: "active",
          availableAmount: "750",
          maximumTrade: "750",
        }),
      ]),
    );
  });

  it("keeps original and available listing amounts aligned after seller quantity edits", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    await updateMarketplaceListingForSeller({
      listingId: listing.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      availableAmount: "825",
      maximumTrade: "825",
    });

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    expect(snapshot.marketplaceListings.find((entry) => entry.id === listing.id)).toMatchObject({
      originalAmount: "825",
      availableAmount: "825",
    });
  });

  it("preserves the same listing across multiple partial sales and completes only at sell-out", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const firstRequestId = await completeTrade({
      listingId: listing.id,
      buyerId: BUYER_ONE_ID,
      buyerName: "Buyer One",
      amount: "250",
    });

    invalidateAlphaExchangeStoreCache();
    let listings = await getMyMarketplaceListings(SELLER_ID);
    expect(listings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "active",
      availableAmount: "750",
    });

    await markCommissionPaid(firstRequestId);

    const secondRequestId = await completeTrade({
      listingId: listing.id,
      buyerId: BUYER_TWO_ID,
      buyerName: "Buyer Two",
      amount: "300",
    });

    invalidateAlphaExchangeStoreCache();
    listings = await getMyMarketplaceListings(SELLER_ID);
    expect(listings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "active",
      availableAmount: "450",
    });

    await markCommissionPaid(secondRequestId);

    await expect(
      createPurchaseRequest({
        buyerId: BUYER_THREE_ID,
        listingId: listing.id,
        usdtAmount: "451",
        buyerName: "Buyer Three",
        buyerWhatsapp: "+972500000003",
        buyerNotes: "Attempting over-purchase",
        buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        bankName: "Bank Hapoalim",
        actorUserId: BUYER_THREE_ID,
      }),
    ).rejects.toMatchObject({ code: "listing-amount-unavailable" });

    await completeTrade({
      listingId: listing.id,
      buyerId: BUYER_THREE_ID,
      buyerName: "Buyer Three",
      amount: "450",
    });

    invalidateAlphaExchangeStoreCache();
    listings = await getMyMarketplaceListings(SELLER_ID);
    expect(listings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "completed",
      availableAmount: "0",
    });
  });

  it("blocks an approved seller acting as buyer from a new purchase or price offer until the last review is submitted", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    snapshot.users.push(createUser(SELLER_TWO_ID, "seller-two@example.com", "approved_seller"));
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const completedRequestId = await completeTrade({
      listingId: listing.id,
      buyerId: SELLER_TWO_ID,
      buyerName: "Seller Two",
      amount: "250",
    });

    await expect(createPurchaseRequest({
      buyerId: SELLER_TWO_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Seller Two",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      priceMode: "buyer_offer",
      offeredPrice: "3.18",
      actorUserId: SELLER_TWO_ID,
    })).rejects.toMatchObject({
      name: "TradeBlockedError",
      code: "PENDING_BUYER_FEEDBACK",
      purchaseRequestId: completedRequestId,
    });

    await submitBuyerTradeReview({
      requestId: completedRequestId,
      buyerUserId: SELLER_TWO_ID,
      rating: 5,
      comment: "Fast and reliable completed trade.",
    });

    const sellerProfile = await getAccountProfileData(SELLER_TWO_ID);
    expect(sellerProfile.stats).toMatchObject({
      kind: "seller",
      buyerActivity: {
        buyerLevel: "bronze",
        lifetimeCompletedVolumeUsdt: 250,
        completedTrades: 1,
        reviewsGiven: 1,
        amountToNextLevelUsdt: 14_750,
      },
    });

    await markCommissionPaid(completedRequestId);

    const nextPurchase = await createPurchaseRequest({
      buyerId: SELLER_TWO_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Seller Two",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      priceMode: "buyer_offer",
      offeredPrice: "3.18",
      actorUserId: SELLER_TWO_ID,
    });
    expect(nextPurchase.request.priceMode).toBe("buyer_offer");
  });

  it("notifies a seller about commission and blocks that seller from buying until the commission is paid", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    snapshot.users.push(createUser(SELLER_TWO_ID, "seller-two@example.com", "approved_seller"));
    const sellerOneListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "600",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "600",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const sellerTwoListing = await createMarketplaceListing({
      sellerId: SELLER_TWO_ID,
      sellerDisplayName: "Seller Two",
      availableAmount: "500",
      price: "3.21",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankAccountId: `seller-bank-${SELLER_TWO_ID}-leumi`,
      bankName: "Bank Leumi",
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_TWO_ID,
    });

    const completedSaleId = await completeTrade({
      listingId: sellerOneListing.id,
      buyerId: BUYER_ONE_ID,
      buyerName: "Buyer One",
      amount: "200",
    });
    const sellerNotifications = await getNotificationsForUser({ userId: SELLER_ID });
    expect(sellerNotifications.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: "Commission payment required",
        relatedRequestId: completedSaleId,
        actionLabel: "Pay Commission",
      }),
    ]));
    const commission = (await getCommissionRecordsForAdmin()).find((record) => record.purchaseRequestId === completedSaleId);
    expect(commission).toBeDefined();
    const ownerNotifications = await getNotificationsForUser({ userId: OWNER_ID, includeActivity: false });
    expect(ownerNotifications.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: "Seller commission created",
        relatedRequestId: completedSaleId,
        actionHref: `/admin/alpha-exchange?section=commissions&commissionId=${commission!.id}`,
        actionLabel: "Review Commission",
      }),
    ]));

    expect((await getMarketplaceListings()).find((listing) => listing.id === sellerOneListing.id)).toMatchObject({ newRequestBlockReason: undefined });
    expect((await getMarketplaceListings("active")).find((listing) => listing.id === sellerOneListing.id)).toMatchObject({ newRequestBlockReason: undefined });
    const pendingPurchase = await createPurchaseRequest({
      buyerId: BUYER_TWO_ID,
      listingId: sellerOneListing.id,
      usdtAmount: "200",
      buyerName: "Buyer Two",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      actorUserId: BUYER_TWO_ID,
    });
    expect(pendingPurchase.request.status).toBe("pending");
    await expect(updatePurchaseRequestStatus({ requestId: pendingPurchase.request.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted" })).rejects.toMatchObject({ code: "commission-due" });

    await expect(createPurchaseRequest({
      buyerId: SELLER_ID,
      listingId: sellerTwoListing.id,
      usdtAmount: "200",
      buyerName: "Seller One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      actorUserId: SELLER_ID,
    })).rejects.toMatchObject({
      name: "TradeBlockedError",
      code: "SELLER_COMMISSION_DUE",
      purchaseRequestId: completedSaleId,
      details: expect.objectContaining({
        guard: "seller-buyer-commission-clear",
      }),
    });

    await markCommissionPaid(completedSaleId);
    await expect(updatePurchaseRequestStatus({ requestId: pendingPurchase.request.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted" })).resolves.toMatchObject({ request: { id: pendingPurchase.request.id, status: "accepted" } });
    expect((await getMarketplaceListings()).find((listing) => listing.id === sellerOneListing.id)).toMatchObject({ minimumTrade: "200", maximumTrade: "200" });
    const purchaseAfterPayment = await createPurchaseRequest({
      buyerId: SELLER_ID,
      listingId: sellerTwoListing.id,
      usdtAmount: "200",
      buyerName: "Seller One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      paymentMethod: "Bank Transfer",
      actorUserId: SELLER_ID,
    });
    expect(purchaseAfterPayment.request.buyerId).toBe(SELLER_ID);
  });

  it("completes 100 repeated Buyer-Seller trades without stale locks, lost history, or inventory drift", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "20000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "20000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const requestIds: string[] = [];
    for (let index = 0; index < 100; index += 1) {
      const requestId = await completeTrade({
        listingId: listing.id,
        buyerId: BUYER_ONE_ID,
        buyerName: "Buyer One",
        amount: "200",
        runDeferredTrustWrite: true,
      });
      requestIds.push(requestId);

      await submitBuyerTradeReview({
        requestId,
        buyerUserId: BUYER_ONE_ID,
        rating: 5,
        comment: `Completed repeated trade ${index + 1}.`,
      });

      if (index < 99) {
        await markCommissionPaid(requestId);
      }
    }

    invalidateAlphaExchangeStoreCache();
    const [buyerHistory, sellerHistory, sellerListings, activeBuyerTrade, activeSellerTrade] = await Promise.all([
      getMyPurchaseRequests(BUYER_ONE_ID, "buyer"),
      getMyPurchaseRequests(SELLER_ID, "approved_seller"),
      getMyMarketplaceListings(SELLER_ID),
      getFirstActiveTradeForUser(BUYER_ONE_ID, "buyer"),
      getFirstActiveTradeForUser(SELLER_ID, "approved_seller"),
    ]);
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    const completedRequests = snapshot.purchaseRequests.filter((request) => request.listingId === listing.id);
    const commissionRecords = snapshot.commissionRecords.filter((record) => record.listingId === listing.id);
    const evidenceRecords = snapshot.tradeEvidenceFiles.filter((record) => requestIds.includes(record.purchaseRequestId));

    expect(requestIds).toHaveLength(100);
    expect(new Set(requestIds).size).toBe(100);
    expect(completedRequests).toHaveLength(100);
    expect(new Set(completedRequests.map((request) => request.tradeId)).size).toBe(100);
    expect(completedRequests.every((request) => request.status === "review_open" && Boolean(request.buyerReview))).toBe(true);
    expect(buyerHistory).toHaveLength(100);
    expect(sellerHistory).toHaveLength(100);
    expect(activeBuyerTrade).toBeNull();
    expect(activeSellerTrade).toBeNull();
    expect(evidenceRecords).toHaveLength(200);
    expect(commissionRecords).toHaveLength(100);
    expect(commissionRecords.filter((record) => record.paymentStatus === "paid")).toHaveLength(99);
    expect(commissionRecords.filter((record) => record.paymentStatus === "pending")).toHaveLength(1);
    expect(sellerListings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "completed",
      availableAmount: "0",
      activeTradeRequestId: undefined,
    });
  // The 100 complete lifecycles take roughly 85 seconds in isolation and can
  // exceed two minutes while the full 240+ file suite shares CI CPU. Keep the
  // scenario intact and allow scheduling headroom instead of reducing coverage.
  }, 180_000);

  it("covers full trade lifecycle transitions, notifications, and commission record creation", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "300",
      buyerName: "Lifecycle Buyer",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Trade lifecycle QA",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    expect(created.request.status).toBe("pending");
    let snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    expect(snapshot.notifications.some((entry) => entry.userId === SELLER_ID && entry.title === "New trade request" && entry.relatedRequestId === created.request.id)).toBe(true);

    await advanceTradeToUsdtSent({ requestId: created.request.id, buyerId: BUYER_ONE_ID });

    const completion = await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "completed",
      completionMode: "seller",
    });
    await completion.deferredTrustWrite?.();
    expect(Boolean(completion.request.completedAt)).toBe(true);
    expect(completion.request.status).toBe("review_open");

    snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    const notificationsForBuyer = snapshot.notifications.filter((entry) => entry.userId === BUYER_ONE_ID).map((entry) => entry.title);
    const notificationsForSeller = snapshot.notifications.filter((entry) => entry.userId === SELLER_ID).map((entry) => entry.title);
    expect(notificationsForBuyer).toEqual(
      expect.arrayContaining([
        "Trade request accepted",
        "Seller confirmed funds received",
        "USDT release pending",
        "Seller marked USDT sent",
        "Trade completed",
      ]),
    );
    expect(notificationsForSeller).toEqual(
      expect.arrayContaining([
        "New trade request",
        "Buyer marked payment sent",
        "Trade completed",
      ]),
    );

    const commission = snapshot.commissionRecords.find((entry) => entry.purchaseRequestId === created.request.id);
    expect(commission).toMatchObject({
      listingId: listing.id,
      sellerId: SELLER_ID,
      buyerId: BUYER_ONE_ID,
      paymentStatus: "pending",
      grossAmount: 960,
      sellerFeeAmount: 3,
      buyerFeeCollectedAmount: 0,
      commissionAmount: 3,
    });
  });

  it("keeps stale bank trades unsettled on read until the seller completes, then requires feedback", async () => {
    const lockedListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "500",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const freshListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "600",
      price: "3.25",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "600",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: lockedListing.id,
      usdtAmount: "220",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Timeout completion test",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    await advanceTradeToUsdtSent({ requestId: created.request.id, buyerId: BUYER_ONE_ID });

    const snapshotBefore = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    const target = snapshotBefore.purchaseRequests.find((entry) => entry.id === created.request.id);
    expect(target?.status).toBe("usdt_sent");
    if (target) {
      const staleSentAt = new Date(Date.now() - 6 * 60 * 1000).toISOString();
      target.usdtSentAt = staleSentAt;
      target.updatedAt = staleSentAt;
      target.buyerConfirmationArchivedAt = undefined;
    }

    invalidateAlphaExchangeStoreCache();
    await getMyPurchaseRequests(BUYER_ONE_ID, "buyer");

    const snapshotAfter = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    const waiting = snapshotAfter.purchaseRequests.find((entry) => entry.id === created.request.id);
    expect(waiting?.status).toBe("usdt_sent");
    expect(waiting?.completedAt).toBeUndefined();
    expect(snapshotAfter.commissionRecords.filter((entry) => entry.purchaseRequestId === created.request.id)).toHaveLength(0);
    const completion = await updatePurchaseRequestStatus({ requestId: created.request.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "completed", completionMode: "seller" });
    expect(completion.request.status).toBe("review_open");
    const settled = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const completed = settled.purchaseRequests.find((entry) => entry.id === created.request.id);
    expect(completed?.status).toBe("review_open");
    expect(Boolean(completed?.completedAt)).toBe(true);
    expect(settled.commissionRecords.filter((entry) => entry.purchaseRequestId === created.request.id)).toHaveLength(1);
    expect(settled.notifications.some((entry) => entry.userId === BUYER_ONE_ID && entry.title === "Trade completed")).toBe(true);
    expect(settled.notifications.some((entry) => entry.userId === BUYER_ONE_ID && entry.title === "Review available")).toBe(true);

    await expect(
      createPurchaseRequest({
        buyerId: BUYER_ONE_ID,
        listingId: freshListing.id,
        usdtAmount: "200",
        buyerName: "Buyer One",
        buyerWhatsapp: "+972500000001",
        buyerNotes: "Should be blocked",
        buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        actorUserId: BUYER_ONE_ID,
      }),
    ).rejects.toMatchObject({
      name: "TradeBlockedError",
      code: "PENDING_BUYER_FEEDBACK",
    });
  });

  it("allows cancellation until payment evidence is submitted", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "900",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "900",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const sellerDeclined = await createPurchaseRequest({
      buyerId: BUYER_TWO_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Buyer Two",
      buyerWhatsapp: "+972500000002",
      buyerNotes: "Seller decline flow",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_TWO_ID,
    });
    const declineResult = await updatePurchaseRequestStatus({
      requestId: sellerDeclined.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "declined",
    });
    expect(declineResult.request.status).toBe("declined");

    const buyerCancelled = await createPurchaseRequest({
      buyerId: BUYER_THREE_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer Three",
      buyerWhatsapp: "+972500000003",
      buyerNotes: "Buyer cancel flow",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_THREE_ID,
    });
    const cancelResult = await updatePurchaseRequestStatus({
      requestId: buyerCancelled.request.id,
      actorUserId: BUYER_THREE_ID,
      actorRole: "buyer",
      nextStatus: "cancelled",
    });
    expect(cancelResult.request.status).toBe("cancelled");

    const acceptedTrade = await createPurchaseRequest({
      buyerId: BUYER_THREE_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer Three",
      buyerWhatsapp: "+972500000003",
      buyerNotes: "Post-acceptance cancellation guard",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_THREE_ID,
    });
    await updatePurchaseRequestStatus({
      requestId: acceptedTrade.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });
    const acceptedCancellation = await updatePurchaseRequestStatus({
      requestId: acceptedTrade.request.id,
      actorUserId: BUYER_THREE_ID,
      actorRole: "buyer",
      nextStatus: "cancelled",
    });
    expect(acceptedCancellation.request.status).toBe("cancelled");

    const listings = await getMyMarketplaceListings(SELLER_ID);
    expect(listings.find((entry) => entry.id === listing.id)).toMatchObject({
      status: "active",
      activeTradeRequestId: undefined,
    });
  });

  it("serializes simultaneous seller acceptance and buyer cancellation to one committed winner", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "900",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "900",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    const results = await Promise.allSettled([
      updatePurchaseRequestStatus({
        requestId: created.request.id,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "accepted",
      }),
      updatePurchaseRequestStatus({
        requestId: created.request.id,
        actorUserId: BUYER_ONE_ID,
        actorRole: "buyer",
        nextStatus: "cancelled",
      }),
    ]);

    const fulfilled = results.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof updatePurchaseRequestStatus>>> => result.status === "fulfilled");
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(fulfilled.length).toBeLessThanOrEqual(2);
    for (const rejection of rejected) {
      expect(rejection.reason).toMatchObject({ code: "invalid-status-transition" });
    }

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const committed = snapshot.purchaseRequests.find((request) => request.id === created.request.id);
    expect(fulfilled.map((result) => result.value.request.status)).toContain(committed?.status);
    expect(["accepted", "cancelled"]).toContain(committed?.status);
    const committedListing = snapshot.marketplaceListings.find((item) => item.id === listing.id);
    if (committed?.status === "accepted") {
      expect(committedListing).toMatchObject({ status: "matched", activeTradeRequestId: created.request.id });
    } else {
      expect(committedListing).toMatchObject({ status: "active", activeTradeRequestId: undefined });
    }
  });

  it("treats simultaneous duplicate acceptance as one transition and one safe replay", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "900",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "900",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_TWO_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer Two",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_TWO_ID,
    });

    const results = await Promise.all([
      updatePurchaseRequestStatus({
        requestId: created.request.id,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "accepted",
      }),
      updatePurchaseRequestStatus({
        requestId: created.request.id,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "accepted",
      }),
    ]);

    expect(results.filter((result) => result.statusChanged)).toHaveLength(1);
    expect(results.filter((result) => !result.statusChanged)).toHaveLength(1);
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const committed = snapshot.purchaseRequests.find((request) => request.id === created.request.id);
    expect(committed?.status).toBe("accepted");
    expect(committed?.timeline.filter((entry) => entry.type === "request_accepted")).toHaveLength(1);
    expect(snapshot.notifications.filter((entry) => entry.relatedRequestId === created.request.id && entry.title === "Trade request accepted")).toHaveLength(1);
  });

  it("deduplicates simultaneous identical buyer evidence uploads and auto-advances once", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "900",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "900",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_THREE_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer Three",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_THREE_ID,
    });
    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });
    const upload = () => uploadTradeEvidence({
      purchaseRequestId: created.request.id,
      actorUserId: BUYER_THREE_ID,
      actorRole: "buyer" as const,
      side: "buyer" as const,
      fileName: "same-proof.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: PNG_BASE64,
    });

    const results = await Promise.all([upload(), upload()]);

    expect(results.filter((result) => result.metrics.autoAdvancedToPaymentSent)).toHaveLength(1);
    expect(results[0].request.buyerEvidence?.id).toBe(results[1].request.buyerEvidence?.id);
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const committed = snapshot.purchaseRequests.find((request) => request.id === created.request.id);
    expect(committed?.status).toBe("payment_sent");
    expect(snapshot.tradeEvidenceFiles.filter((evidence) => evidence.purchaseRequestId === created.request.id && evidence.side === "buyer")).toHaveLength(1);
    expect(committed?.timeline.filter((entry) => entry.type === "buyer_evidence_uploaded")).toHaveLength(1);
    expect(committed?.timeline.filter((entry) => entry.type === "payment_sent")).toHaveLength(1);
    expect(snapshot.notifications.filter((entry) => entry.relatedRequestId === created.request.id && entry.title === "Buyer marked payment sent")).toHaveLength(1);
  });

  it("prevents a manual close from overwriting a simultaneous seller acceptance", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "900",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "900",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    const results = await Promise.allSettled([
      updatePurchaseRequestStatus({
        requestId: created.request.id,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "accepted",
      }),
      closePurchaseRequestManually({
        requestId: created.request.id,
        actorUserId: BUYER_ONE_ID,
        actorRole: "buyer",
        reason: "Buyer cancelled before acceptance",
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const committed = snapshot.purchaseRequests.find((request) => request.id === created.request.id);
    expect(["accepted", "cancelled"]).toContain(committed?.status);
    expect(committed?.timeline.filter((entry) => entry.type === "request_accepted" || entry.type === "trade_closed_manually")).toHaveLength(1);
  });

  it("emits one notification per trade lifecycle event with deep links", async () => {
    const seededDb = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    seededDb.users.push(createUser(SELLER_TWO_ID, "seller-two@example.com", "approved_seller"));
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "600",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "600",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const listingOwnerNotifications = await getNotificationsForUser({ userId: SELLER_ID });
    const unrelatedSellerNotifications = await getNotificationsForUser({ userId: SELLER_TWO_ID });
    expect(listingOwnerNotifications.notifications.some((notification) => notification.title === "Listing published" && notification.relatedListingId === listing.id)).toBe(true);
    expect(unrelatedSellerNotifications.notifications.some((notification) => notification.title === "🟢 New USDT Listing Available" && notification.relatedListingId === listing.id)).toBe(false);

    const request = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "220",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Notification certification",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    const sellerNotificationsAfterRequest = await getNotificationsForUser({ userId: SELLER_ID });
    const buyerNotificationsAfterRequest = await getNotificationsForUser({ userId: BUYER_ONE_ID });
    expect(sellerNotificationsAfterRequest.notifications.filter((n) => n.relatedRequestId === request.request.id && n.title === "New trade request")).toHaveLength(1);
    expect(buyerNotificationsAfterRequest.notifications.filter((n) => n.title === "New trade request")).toHaveLength(0);
    expect(buyerNotificationsAfterRequest.notifications.filter((n) => n.title === "🟢 New USDT Listing Available" && n.relatedListingId === listing.id)).toHaveLength(1);

    await updatePurchaseRequestStatus({
      requestId: request.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });
    await uploadTradeEvidence({
      purchaseRequestId: request.request.id,
      actorUserId: BUYER_ONE_ID,
      actorRole: "buyer",
      side: "buyer",
      fileName: "buyer-proof.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: PNG_BASE64,
    });
    await updatePurchaseRequestStatus({
      requestId: request.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "funds_received",
    });
    await updatePurchaseRequestStatus({
      requestId: request.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "usdt_release_pending",
    });
    const sellerEvidence = await uploadTradeEvidence({
      purchaseRequestId: request.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      side: "seller",
      fileName: "seller-proof.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: PNG_BASE64,
    });
    expect(sellerEvidence.request.status).toBe("usdt_sent");
    await updatePurchaseRequestStatus({
      requestId: request.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "completed",
      completionMode: "seller",
    });

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb & { __runtimeVersion: number };
    const requestNotifications = snapshot.notifications.filter((entry) => entry.relatedRequestId === request.request.id || entry.relatedTradeId === request.request.tradeId);
    const sellerNotifications = requestNotifications.filter((entry) => entry.userId === SELLER_ID).map((entry) => entry.title);
    const buyerNotifications = requestNotifications.filter((entry) => entry.userId === BUYER_ONE_ID).map((entry) => entry.title);

    expect(requestNotifications.filter((entry) => entry.title === "New trade request")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.title === "Trade request accepted")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.title === "Buyer marked payment sent")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.title === "Seller confirmed funds received")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.title === "USDT release pending")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.title === "Seller marked USDT sent")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.userId === BUYER_ONE_ID && entry.title === "Trade completed")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.userId === SELLER_ID && entry.title === "Trade completed")).toHaveLength(1);
    expect(requestNotifications.filter((entry) => entry.userId === BUYER_ONE_ID && entry.title === "Review available")).toHaveLength(1);
    expect(sellerNotifications).toContain("Buyer marked payment sent");
    expect(buyerNotifications).toContain("Trade completed");
    expect(buyerNotifications).toContain("Review available");
    expect(requestNotifications.every((entry, index, arr) => arr.findIndex((item) => item.id === entry.id) === index)).toBe(true);
    expect(requestNotifications.every((entry) => Boolean(entry.relatedHref) || Boolean(entry.actionHref))).toBe(true);
  });

  it("prevents another request to the same seller on a different listing during an active trade", async () => {
    const primaryListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const secondaryListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "800",
      price: "3.25",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "800",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    const first = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: primaryListing.id,
      usdtAmount: "250",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "First trade",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });
    await updatePurchaseRequestStatus({
      requestId: first.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });

    try {
      await createPurchaseRequest({
        buyerId: BUYER_ONE_ID,
        listingId: secondaryListing.id,
        usdtAmount: "200",
        buyerName: "Buyer One",
        buyerWhatsapp: "+972500000001",
        buyerNotes: "Second active trade should fail",
        buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        actorUserId: BUYER_ONE_ID,
      });
      throw new Error("Expected PURCHASE_REQUEST_ALREADY_SUBMITTED error.");
    } catch (error) {
      expect(error).toBeInstanceOf(TradeBlockedError);
      const blocked = error as TradeBlockedError;
      expect(blocked.code).toBe("PURCHASE_REQUEST_ALREADY_SUBMITTED");
      expect(blocked.purchaseRequestId).toBe(first.request.id);
    }
  });

  it("commits exactly one request when the same buyer double-submits a listing concurrently", async () => {
    const firstListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });

    const submit = (listingId: string) => createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId,
      usdtAmount: "200",
      buyerName: "Concurrent Buyer",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    const results = await Promise.allSettled([submit(firstListing.id), submit(firstListing.id)]);
    const fulfilled = results.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof createPurchaseRequest>>> => result.status === "fulfilled");
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(TradeBlockedError);
    expect((rejected[0]?.reason as TradeBlockedError).code).toBe("PURCHASE_REQUEST_ALREADY_SUBMITTED");
    expect((rejected[0]?.reason as TradeBlockedError).purchaseRequestId).toBe(fulfilled[0]?.value.request.id);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const activeBuyerTrades = snapshot.purchaseRequests.filter(
      (candidate) => candidate.buyerId === BUYER_ONE_ID
        && candidate.listingId === firstListing.id
        && ["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"].includes(candidate.status),
    );
    expect(activeBuyerTrades).toHaveLength(1);
  });

  it("allows a new pending request while another acceptance leaves capacity", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const first = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    await Promise.allSettled([
      createPurchaseRequest({
        buyerId: BUYER_TWO_ID,
        listingId: listing.id,
        usdtAmount: "200",
        buyerName: "Buyer Two",
        buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        actorUserId: BUYER_TWO_ID,
      }),
      updatePurchaseRequestStatus({
        requestId: first.request.id,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "accepted",
      }),
    ]);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    expect(snapshot.purchaseRequests.find((request) => request.id === first.request.id)?.status).toBe("accepted");
    expect(snapshot.purchaseRequests.filter((request) => request.listingId === listing.id && request.status === "pending")).toHaveLength(1);
    expect(snapshot.marketplaceListings.find((candidate) => candidate.id === listing.id)).toMatchObject({
      status: "matched",
      activeTradeRequestId: first.request.id,
    });
  });

  it("limits simultaneous buyer submissions to three different sellers, including price offers, and reopens slots", async () => {
    const db = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const sellers = [SELLER_ID, SELLER_TWO_ID, "seller-3", "seller-4"];
    for (const id of sellers.slice(1)) db.users.push(createUser(id, id + "@example.test", "approved_seller"));
    const listings = [];
    for (const sellerId of [...sellers, SELLER_ID]) {
      listings.push(await createMarketplaceListing({
        sellerId, sellerDisplayName: sellerId, availableAmount: "1000", minimumTrade: "200", maximumTrade: "1000",
        price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"], bankName: "Bank Hapoalim",
        responseTime: "5 min", acceptedCommissionPolicy: true, actorUserId: sellerId,
      }));
    }
    const submit = (listingId: string, offer = false) => createPurchaseRequest({
      buyerId: BUYER_ONE_ID, actorUserId: BUYER_ONE_ID, listingId, usdtAmount: "200", buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      ...(offer ? { priceMode: "buyer_offer" as const, offeredPrice: "3.18" } : {}),
    });
    const raced = await Promise.allSettled([submit(listings[0].id, true), submit(listings[4].id, true)]);
    expect(raced.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(raced.find(result => result.status === "rejected")).toMatchObject({
      reason: { code: "PURCHASE_REQUEST_ALREADY_SUBMITTED" },
    });
    const attempts = await Promise.allSettled(listings.slice(1, 4).map(listing => submit(listing.id)));
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(2);
    expect(attempts.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "ACTIVE_TRADE_EXISTS" } });
    const open = (globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb).purchaseRequests;
    expect(open).toHaveLength(3);
    expect(new Set(open.map(request => request.sellerId)).size).toBe(3);
    const first = open.find(request => request.sellerId === SELLER_ID)!;
    const unused = listings.find(listing => !open.some(request => request.sellerId === listing.sellerId))!;
    await expect(submit(first.listingId, true)).rejects.toMatchObject({
      code: "PURCHASE_REQUEST_ALREADY_SUBMITTED", purchaseRequestId: first.id,
    });
    const visible = await getMarketplaceListings("active", undefined, BUYER_ONE_ID);
    expect(visible.filter(item => item.sellerId === SELLER_ID)).toHaveLength(2);
    expect(visible.filter(item => item.sellerId === SELLER_ID).every(item =>
      item.viewerBuyerRequestCount === 3 && item.viewerBuyerRequestId === first.id)).toBe(true);
    expect(JSON.stringify(await getMarketplaceListings())).not.toContain(first.id);
    expect(JSON.stringify(await getMarketplaceListings("active", undefined, BUYER_TWO_ID))).not.toContain(first.id);
    await updatePurchaseRequestStatus({ requestId: first.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted" });
    await expect(submit(unused.id)).rejects.toMatchObject({ code: "ACTIVE_TRADE_EXISTS" });
    const pending = open.find(request => request.id !== first.id)!;
    await updatePurchaseRequestStatus({ requestId: pending.id, actorUserId: BUYER_ONE_ID, actorRole: "buyer", nextStatus: "cancelled" });
    const replacement = await submit(unused.id);
    expect(replacement.request.status).toBe("pending");
    await updatePurchaseRequestStatus({ requestId: replacement.request.id, actorUserId: unused.sellerId, actorRole: "approved_seller", nextStatus: "declined" });
    await expect(submit(unused.id)).resolves.toMatchObject({ request: { status: "pending" } });
  });

  it("allows separate sellers to accept one buyer’s pending requests concurrently", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    snapshot.users.push(createUser(SELLER_TWO_ID, "seller-two@example.com", "approved_seller"));
    const firstListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const secondListing = await createMarketplaceListing({
      sellerId: SELLER_TWO_ID,
      sellerDisplayName: "Seller Two",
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
      actorUserId: SELLER_TWO_ID,
    });
    const first = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: firstListing.id,
      usdtAmount: "200",
      buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });
    const second = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: secondListing.id,
      usdtAmount: "200",
      buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    const results = await Promise.allSettled([
      updatePurchaseRequestStatus({ requestId: first.request.id, actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "accepted" }),
      updatePurchaseRequestStatus({ requestId: second.request.id, actorUserId: SELLER_TWO_ID, actorRole: "approved_seller", nextStatus: "accepted" }),
    ]);

    expect(results.map(result => result.status)).toEqual(["fulfilled", "fulfilled"]);
    const latest = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    expect(latest.purchaseRequests.filter((request) => request.buyerId === BUYER_ONE_ID && request.status === "accepted")).toHaveLength(2);
  });

  it("rejects acceptance when the listing no longer has the requested amount", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "500",
      buyerName: "Buyer One",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });
    await updateMarketplaceListingForSeller({
      listingId: listing.id,
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      availableAmount: "200",
      maximumTrade: "200",
      changeReason: "inventory_change",
      changeExplanation: "Available inventory changed before acceptance.",
    });

    await expect(updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    })).rejects.toMatchObject({ code: "listing-amount-unavailable" });
  });

  it("preserves edits to different listings when sellers save concurrently", async () => {
    const firstListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const secondListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "800",
      price: "3.21",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "800",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    await Promise.all([
      updateMarketplaceListingForSeller({
        listingId: firstListing.id,
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        price: "3.30",
        changeReason: "market_change",
        changeExplanation: "Updated the first listing price.",
      }),
      updateMarketplaceListingForSeller({
        listingId: secondListing.id,
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        price: "3.31",
        changeReason: "market_change",
        changeExplanation: "Updated the second listing price.",
      }),
    ]);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    expect(snapshot.marketplaceListings.find((listing) => listing.id === firstListing.id)?.price).toBe("3.30");
    expect(snapshot.marketplaceListings.find((listing) => listing.id === secondListing.id)?.price).toBe("3.31");
  });

  it("preserves renewals to different listings when sellers renew concurrently", async () => {
    const firstListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const secondListing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "800",
      price: "3.21",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "800",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    await Promise.all([
      renewMarketplaceListing({
        listingId: firstListing.id,
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        expirationHours: 6,
      }),
      renewMarketplaceListing({
        listingId: secondListing.id,
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        expirationHours: 12,
      }),
    ]);

    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    const renewedFirst = snapshot.marketplaceListings.find((listing) => listing.id === firstListing.id);
    const renewedSecond = snapshot.marketplaceListings.find((listing) => listing.id === secondListing.id);
    const firstLifetimeHours = (new Date(renewedFirst?.expiresAt ?? 0).getTime() - new Date(renewedFirst?.lastRenewedAt ?? 0).getTime()) / 3_600_000;
    const secondLifetimeHours = (new Date(renewedSecond?.expiresAt ?? 0).getTime() - new Date(renewedSecond?.lastRenewedAt ?? 0).getTime()) / 3_600_000;
    expect(firstLifetimeHours).toBe(6);
    expect(secondLifetimeHours).toBe(12);
  });

  it("never lets a stale seller edit erase a concurrently accepted trade lock", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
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
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Concurrent Buyer",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    const results = await Promise.allSettled([
      updateMarketplaceListingForSeller({
        listingId: listing.id,
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        price: "3.30",
        changeReason: "market_change",
        changeExplanation: "Concurrent listing edit.",
      }),
      updatePurchaseRequestStatus({
        requestId: created.request.id,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "accepted",
      }),
    ]);

    expect(results[1]?.status).toBe("fulfilled");
    const snapshot = globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb;
    expect(snapshot.purchaseRequests.find((request) => request.id === created.request.id)?.status).toBe("accepted");
    expect(snapshot.marketplaceListings.find((candidate) => candidate.id === listing.id)).toMatchObject({
      status: "matched",
      activeTradeRequestId: created.request.id,
    });
  });

  it("redirects buyer but not seller for a pending (pre-acceptance) trade", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "500",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Pending trade test",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });

    // Buyer should be redirected into trade room (pending = buyer is waiting)
    const buyerTrade = await getFirstActiveTradeForUser(BUYER_ONE_ID, "buyer");
    expect(buyerTrade).not.toBeNull();
    expect(buyerTrade?.status).toBe("pending");

    // Seller should NOT be redirected — pending request is unaccepted, seller can still browse
    const sellerTrade = await getFirstActiveTradeForUser(SELLER_ID, "approved_seller");
    expect(sellerTrade).toBeNull();
  });

  it("redacts a legacy buyer contact name in the seller's active-trade header projection", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "500",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Legacy projection privacy test",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });
    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });
    const stored = (globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb)
      .purchaseRequests.find((item) => item.id === created.request.id);
    if (!stored) throw new Error("trade fixture missing");
    stored.buyerName = "Buyer 050-123-4567";
    invalidateAlphaExchangeStoreCache();

    const sellerTrade = await getFirstActiveTradeForUser(SELLER_ID, "approved_seller");
    expect(JSON.stringify(sellerTrade)).not.toContain("050-123-4567");
  });

  it("stores and projects neutral evidence filenames instead of counterparty-supplied upload names", async () => {
    const listing = await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "500",
      price: "3.20",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "500",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });
    const created = await createPurchaseRequest({
      buyerId: BUYER_ONE_ID,
      listingId: listing.id,
      usdtAmount: "200",
      buyerName: "Buyer One",
      buyerWhatsapp: "+972500000001",
      buyerNotes: "Evidence filename privacy test",
      buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      actorUserId: BUYER_ONE_ID,
    });
    await updatePurchaseRequestStatus({
      requestId: created.request.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
      nextStatus: "accepted",
    });

    const uploaded = await uploadTradeEvidence({
      purchaseRequestId: created.request.id,
      actorUserId: BUYER_ONE_ID,
      actorRole: "buyer",
      side: "buyer",
      fileName: "buyer-050-123-4567@example.test.png",
      mimeType: "image/png",
      sizeBytes: 68,
      contentBase64: PNG_BASE64,
    });
    const evidence = uploaded.request.buyerEvidence;
    expect(evidence?.fileName).toBe("buyer-payment-evidence.png");

    const sellerWorkspace = await getMyPurchaseRequests(SELLER_ID, "approved_seller");
    const workspaceJson = JSON.stringify(sellerWorkspace);
    expect(workspaceJson).not.toContain("050-123-4567");
    expect(workspaceJson).not.toContain("example.test");
    expect(sellerWorkspace[0]?.buyerEvidence?.fileName).toBe("buyer-payment-evidence.png");

    const downloaded = await downloadTradeEvidenceContent({
      evidenceId: evidence!.id,
      actorUserId: SELLER_ID,
      actorRole: "approved_seller",
    });
    expect(downloaded.evidence.fileName).toBe("buyer-payment-evidence.png");
  });
});
