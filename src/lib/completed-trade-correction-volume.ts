import { summarizeBuyerPurchases } from "@/lib/buyer-purchase-progress";
import { getBuyerPrestigeProgress } from "@/lib/buyer-rank";
import { evaluateSellerAchievements } from "@/lib/seller-achievements";
import { getSellerPrestigeProgress, getSellerPublicVolumeLabel, resolveSellerPrestigeRank, sellerPrestigeRankWeight } from "@/lib/seller-prestige";
import { calculateSellerTrustSnapshot } from "@/lib/trust-engine";
import type { AlphaExchangeDb, AlphaExchangeUser, OwnerOfflineTradeRecognition, PurchaseRequest, SellerLevel } from "@/types/alpha-exchange";

const rounded = (n: number) => Number(n.toFixed(6));
export function correctionParticipantVolumes(db: AlphaExchangeDb, seller: AlphaExchangeUser, request: PurchaseRequest,
  offline: OwnerOfflineTradeRecognition[], at: string) {
  const trustRecord = db.trustSnapshots.find(entry => entry.sellerId === seller.id);
  const computed = calculateSellerTrustSnapshot({ now: Date.parse(at), seller,
    requests: db.purchaseRequests.filter(row => row.sellerId === seller.id),
    listings: db.marketplaceListings.filter(row => row.sellerId === seller.id),
    commissions: db.commissionRecords.filter(row => row.sellerId === seller.id),
    enforcementRecords: db.marketplaceEnforcementRecords, offlineTradeRecognitions: offline,
    marketplacePosition: trustRecord?.snapshot.marketplacePosition });
  const volume = Math.max(rounded(computed.totalUsdtVolume), seller.lifetimeCompletedVolumeUsdt ?? 0);
  const rank = seller.sellerRankOverride?.rank ?? seller.sellerPrestigeRank ?? resolveSellerPrestigeRank(volume);
  const buyerVolume = summarizeBuyerPurchases(db.purchaseRequests, request.buyerId, db.sellerReviews, offline).lifetimeCompletedVolumeUsdt;
  return { computed, trustRecord, volume, rank, buyerVolume, buyerRank: getBuyerPrestigeProgress(buyerVolume).rank };
}

export function correctParticipantVolumes(db: AlphaExchangeDb, seller: AlphaExchangeUser, request: PurchaseRequest,
  offline: OwnerOfflineTradeRecognition[], before: ReturnType<typeof correctionParticipantVolumes>, at: string, operationId: string) {
  const after = correctionParticipantVolumes(db, seller, request, offline, at);
  const previous = before.computed;
  const delta = rounded(after.computed.totalUsdtVolume - previous.totalUsdtVolume);
  if (!delta) return after;
  // Retain genuine historical volume that predates the available request ledger.
  const volume = rounded(before.volume + delta);
  const completion = Date.parse(request.completedAt ?? request.completionReceipt?.completedAt ?? "");
  const oldHistory = seller.sellerPromotionHistory ?? [];
  // Each later correction must start from the previously reconciled volume at promotion time.
  // The financial audit preserves the prior evidence, even when the earned rank does not yet change.
  const history = oldHistory.flatMap(p => {
    if (p.source !== "automatic" || Date.parse(p.promotedAt) < completion) return [p];
    const adjusted = rounded(p.lifetimeCompletedVolumeUsdt + delta);
    if (sellerPrestigeRankWeight(p.rank) > sellerPrestigeRankWeight(resolveSellerPrestigeRank(adjusted))) return [];
    return [{ ...p, lifetimeCompletedVolumeUsdt: adjusted }];
  });
  const wasAboveEarned = sellerPrestigeRankWeight(before.rank) > sellerPrestigeRankWeight(resolveSellerPrestigeRank(before.volume));
  let rank: SellerLevel = resolveSellerPrestigeRank(volume);
  if (wasAboveEarned && sellerPrestigeRankWeight(before.rank) > sellerPrestigeRankWeight(rank)) rank = before.rank;
  for (const p of history) {
    if (p.source === "automatic" && sellerPrestigeRankWeight(p.rank) <= sellerPrestigeRankWeight(before.rank)
      && sellerPrestigeRankWeight(p.rank) > sellerPrestigeRankWeight(rank)) rank = p.rank;
  }
  rank = seller.sellerRankOverride?.rank ?? rank;
  if (!seller.sellerRankOverride && sellerPrestigeRankWeight(rank) > sellerPrestigeRankWeight(before.rank)) {
    history.unshift({ id: `promotion-trade-correction-${operationId}`, rank, previousRank: before.rank, source: "automatic",
      promotedAt: at, lifetimeCompletedVolumeUsdt: volume, triggerTradeId: request.id });
  }
  seller.sellerPromotionHistory = history;
  seller.sellerPrestigeRank = rank;
  seller.lifetimeCompletedVolumeUsdt = volume;
  seller.updatedAt = at;
  const old = before.trustRecord?.snapshot;
  const computed = after.computed;
  const progress = getSellerPrestigeProgress(volume, rank);
  // A financial correction does not change ratings, response samples or past completions.
  const snapshot = { ...(old ?? computed), level: rank, totalUsdtVolume: volume, lifetimeCompletedVolumeUsdt: volume,
    revenueGenerated: computed.revenueGenerated, averageTradeSize: computed.averageTradeSize, completedTrades: computed.completedTrades,
    estimatedCommissionPaid: computed.estimatedCommissionPaid, nextRank: progress.nextRank, remainingVolumeToNextRank: progress.remainingUsdt,
    prestigeProgressPercent: progress.progressPercent, publicVolumeRange: getSellerPublicVolumeLabel(rank), isRankOverridden: Boolean(seller.sellerRankOverride) };
  snapshot.badges = snapshot.badges.filter(b => b !== "elite_seller" && b !== "platinum_seller");
  if (rank === "elite") snapshot.badges.push("elite_seller");
  if (rank === "diamond" || rank === "elite") snapshot.badges.push("platinum_seller");
  if (snapshot.prestigeVolumeUsdt !== undefined) snapshot.prestigeVolumeUsdt = volume;
  if (after.trustRecord) Object.assign(after.trustRecord, { snapshot, updatedAt: at });
  else db.trustSnapshots.push({ sellerId: seller.id, snapshot, updatedAt: at });
  const approvedAt = db.auditLogs.filter(a => a.action === "seller_approved" && a.targetUserId === seller.id)
    .map(a => a.createdAt).sort()[0] ?? seller.createdAt;
  // Only rank-based awards can change here. Other lifetime achievements retain their original evidence.
  const relevant = evaluateSellerAchievements({ evaluatedAt: at, sellerId: seller.id, sellerName: "", rank, lifetimeVolumeUsdt: volume,
    completedTrades: snapshot.completedTrades, reviewCount: snapshot.totalReviews ?? 0, averageRating: snapshot.rating,
    responseTimeMinutes: snapshot.responseTimeMinutes, completionRate: snapshot.completionRate, approvedAt, createdAt: seller.createdAt,
    tradeRequests: snapshot.tradeRequests, completedTradeMonths: [], hasCommissionRecords: true, hasDispute: false, sellerStatus: seller.sellerStatus })
    .filter(a => a.key === "volume_500k" || a.key === "rising_star");
  const achievements = (seller.sellerAchievements ?? []).filter(a => {
    if (Date.parse(a.earnedAt) < completion || seller.sellerRankOverride) return true;
    if (a.key === "volume_500k") return rank === "elite" || volume >= 500_000;
    if (a.key === "rising_star") return sellerPrestigeRankWeight(rank) >= sellerPrestigeRankWeight("gold");
    return true;
  });
  for (const a of relevant) if (!achievements.some(existing => existing.key === a.key)) achievements.push(a);
  seller.sellerAchievements = achievements;
  return { ...after, volume, rank };
}
