import type { CompletedTradeCorrectionInput } from "@/lib/completed-trade-correction";
import { buildTradeReceipt } from "@/lib/trade-receipt";
import type { AlphaExchangeDb, AlphaExchangeUser, CommissionRecord, MarketplaceListing, PurchaseRequest } from "@/types/alpha-exchange";

export const created = "2026-10-10T00:00:00.000Z";
export const completed = "2026-12-01T10:00:00.000Z";
export const now = "2026-12-02T10:00:00.000Z";
export const input: CompletedTradeCorrectionInput = { actorUserId: "owner", operationId: "fixture-operation-01",
  requestId: "trade-one", reason: "Owner confirmed the actual delivered quantity.", usdtAmount: "5390" };
export function seed() {
  const account = (id: string, role: AlphaExchangeUser["role"]) => ({ id, role, roles: [role], sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    fullName: id, email: id + "@example.test", createdAt: created, profilePhotoUrl: "", whatsappNumber: "", bio: "" }) as AlphaExchangeUser;
  const seller = account("seller", "approved_seller");
  Object.assign(seller, { sellerPrestigeRank: "gold", lifetimeCompletedVolumeUsdt: 52881.34828,
    sellerPromotionHistory: [{ id: "gold", rank: "gold", source: "automatic", promotedAt: completed, previousRank: "silver", lifetimeCompletedVolumeUsdt: 52881.34828 },
      { id: "silver", rank: "silver", source: "automatic", promotedAt: created, lifetimeCompletedVolumeUsdt: 20000 }] });
  const request: PurchaseRequest = { id: "trade-one", tradeId: "execution-one", buyerId: "buyer", buyerName: "Buyer", sellerId: "seller", listingId: "listing-one",
    displayNumber: 337, status: "review_open", network: "BEP20", currency: "ILS", pricePerUsdt: "3.49", paymentMethod: "Face-to-Face (Meet in Person)",
    commissionCalculationVersion: "usdt_6dp_v2", feePolicyVersion: "buyer_seller_1pct_v1", usdtAmount: "10000", fiatAmount: "35249.00", timeline: [],
    completedAt: completed, updatedAt: completed, createdAt: created, sellerBuyerReview: { reviewerUserId: "seller", rating: 5, comment: "kept", createdAt: completed } };
  const commission: CommissionRecord = { id: "fee", source: "trade", displayNumber: 14, sellerId: "seller", buyerId: "buyer", purchaseRequestId: request.id,
    tradeId: request.tradeId, listingId: request.listingId, commissionAmount: 200, buyerFeeCollectedAmount: 100, sellerFeeAmount: 100, rate: 0.01,
    grossAmount: 35249, grossCurrency: "ILS", paymentStatus: "pending", paymentExpectedAmount: 200.000005, paymentExpectedAmountMode: "unique_v1",
    createdAt: created, updatedAt: completed };
  request.completionReceipt = buildTradeReceipt(request, commission, "completion");
  const listing: MarketplaceListing = { id: request.listingId, displayNumber: 210, sellerId: "seller", originalAmount: "25000", availableAmount: "15000",
    maximumTrade: "15000", minimumTrade: "50", price: "3.49", currency: "ILS", status: "active", network: "BEP20", paymentMethod: request.paymentMethod,
    paymentMethods: [request.paymentMethod], approvalStatus: "approved", photos: [], responseTime: "", sellerDescription: "", sellerDisplayName: "", createdAt: created, updatedAt: completed };
  return { users: [account("owner","owner"), seller, account("buyer","buyer"), account("admin","admin")],
    marketplaceListings: [listing], purchaseRequests: [request], commissionRecords: [commission], sellerReviews: [], sellerApplications: [], auditLogs: [], notifications: [],
    authSessions: [], passwordResetTokens: [], activityLog: [], disputes: [], sellerReports: [], trustSnapshots: [], trustScoreHistory: [], tradeEvidenceFiles: [],
    privateBetaInvites: [], privateBetaInviteUses: [], betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [] } as AlphaExchangeDb;
}
