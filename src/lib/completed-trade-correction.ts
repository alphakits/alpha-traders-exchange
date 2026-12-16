import { COMPLETED_TRADE_CORRECTION_AUDIT_KIND } from "@/lib/completed-trade-correction-audit";
import { CorrectionAccessError, CorrectionConflictError } from "@/lib/completed-trade-correction-errors";
import { preserveSnapshotIdentityDirectory } from "@/lib/alpha-exchange-identity-directory";
import { getBuyerPrestigeProgress } from "@/lib/buyer-rank";
import { applyCompletedTradeFees, planCompletedTradeFees, type CorrectionFeeRule } from "@/lib/completed-trade-correction-fees";
import { correctCompletedInventory } from "@/lib/completed-trade-correction-inventory";
import { correctParticipantVolumes, correctionParticipantVolumes } from "@/lib/completed-trade-correction-volume";
import { historicalReconciliationHash } from "@/lib/historical-trade-reconciliation";
import { validatedOfflineTradeRecognitions } from "@/lib/offline-trade-recognition";
import { rankIdentityLabel } from "@/lib/rank-identity";
import { hasRole } from "@/lib/roles";
import { canonicalizeTradeAmount } from "@/lib/trade-amount";
import { buildTradeReceipt } from "@/lib/trade-receipt";
import type { AlphaExchangeDb, AlphaExchangeNotification, ListingStatus, MarketplaceListing, PurchaseRequest, SellerLevel, TradeChatMessage } from "@/types/alpha-exchange";
import type { TradeFinancialBreakdown } from "@alpha-traders/contracts";

export interface CompletedTradeCorrectionInput {
  operationId: string;
  actorUserId: string;
  requestId: string;
  reason: string;
  usdtAmount?: string;
  buyerFee?: CorrectionFeeRule;
  sellerFee?: CorrectionFeeRule;
}

interface CorrectionValues {
  usdtAmount: string;
  fiatAmount: string;
  buyerFeeUsdt: string;
  sellerFeeUsdt: string;
  commissionUsdt: string;
  listingAvailableUsdt: string | null;
  listingStatus: ListingStatus | null;
  sellerLifetimeVolumeUsdt: string;
  sellerRank: SellerLevel;
  buyerLifetimeVolumeUsdt: string;
  buyerRank: ReturnType<typeof getBuyerPrestigeProgress>["rank"];
}
export interface CompletedTradeCorrectionSummary {
  requestId: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  currency: string;
  pricePerUsdt: string;
  before: CorrectionValues;
  after: CorrectionValues;
  creditUsdt: string;
  outstandingUsdt: string;
}
export function completedTradeCorrectionAuditId(operationId: string) { return `audit-trade-correction-${operationId}`; }

function values(amount: string, financials: TradeFinancialBreakdown, listing: MarketplaceListing | undefined,
  volumes: ReturnType<typeof correctionParticipantVolumes>): CorrectionValues {
  return { usdtAmount: amount, fiatAmount: financials.fiatAmount, buyerFeeUsdt: financials.buyerFeeUsdt, sellerFeeUsdt: financials.sellerFeeUsdt,
    commissionUsdt: financials.totalCommissionUsdt, listingAvailableUsdt: listing?.availableAmount ?? null, listingStatus: listing?.status ?? null,
    sellerLifetimeVolumeUsdt: String(volumes.volume), sellerRank: volumes.rank, buyerLifetimeVolumeUsdt: String(volumes.buyerVolume), buyerRank: volumes.buyerRank };
}

function participantCopy(summary: CompletedTradeCorrectionSummary) {
  const { before, after, currency } = summary;
  return {
    en: `The owner corrected this completed trade. Sold: ${before.usdtAmount} → ${after.usdtAmount} USDT. Trade total: ${before.fiatAmount} → ${after.fiatAmount} ${currency}. Buyer fee: ${before.buyerFeeUsdt} → ${after.buyerFeeUsdt} USDT. Seller fee: ${before.sellerFeeUsdt} → ${after.sellerFeeUsdt} USDT. Total commission: ${after.commissionUsdt} USDT.`,
    ar: `صحّح المالك تفاصيل الصفقة المكتملة. الكمية المباعة: من ${before.usdtAmount} إلى ${after.usdtAmount} USDT. إجمالي الصفقة: من ${before.fiatAmount} إلى ${after.fiatAmount} ${currency}. عمولة المشتري: من ${before.buyerFeeUsdt} إلى ${after.buyerFeeUsdt} USDT. عمولة البائع: من ${before.sellerFeeUsdt} إلى ${after.sellerFeeUsdt} USDT. إجمالي العمولة: ${after.commissionUsdt} USDT.`,
  };
}

function synchronizeNotices(db: AlphaExchangeDb, request: PurchaseRequest, summary: CompletedTradeCorrectionSummary,
  operationId: string, at: string) {
  const copy = participantCopy(summary);
  const relatedHref = `/trade-room/${encodeURIComponent(request.id)}`;
  const completion = Date.parse(request.completedAt ?? request.completionReceipt?.completedAt ?? "");
  for (const n of db.notifications) {
    if (n.relatedRequestId !== request.id && (!request.tradeId || n.relatedTradeId !== request.tradeId)) continue;
    if (Date.parse(n.createdAt) < completion) continue;
    if (n.tradeSnapshot?.requestId === request.id) {
      // Both device queues key deliveries by updatedAt. Refresh the displayed
      // amounts without turning the old receipt into another completion alert.
      n.tradeSnapshot = { ...n.tradeSnapshot, usdtAmount: summary.after.usdtAmount, fiatAmount: summary.after.fiatAmount };
    }
    // A prior generated instruction quoting the old fee must not remain actionable.
    if (!n.archivedAt && (n.reason === "commission_payment_due" || n.title === "Seller commission created"
      || n.title === "Commission payment required" || n.eventKey?.startsWith("trade-correction:"))) {
      n.state = "archived";
      n.isRead = true;
      n.archivedAt = at;
      n.updatedAt = at;
    }
  }
  for (const userId of new Set([request.buyerId, request.sellerId])) {
    const en = userId === request.sellerId ? copy.en + ` Outstanding commission for this trade: ${summary.outstandingUsdt} USDT. Seller credit: ${summary.creditUsdt} USDT. Seller rank: ${rankIdentityLabel(summary.after.sellerRank, "en")}.` : copy.en;
    const ar = userId === request.sellerId ? copy.ar + ` العمولة المستحقة لهذه الصفقة: ${summary.outstandingUsdt} USDT. الرصيد الدائن للبائع: ${summary.creditUsdt} USDT. رتبة البائع: ${rankIdentityLabel(summary.after.sellerRank, "ar")}.` : copy.ar;
    const notice: AlphaExchangeNotification = { id: `notif-trade-correction-${operationId}-${userId}`, userId,
      eventKey: `trade-correction:${operationId}:${userId}`, category: "trade", title: "Completed trade corrected",
      titleEn: "Completed trade corrected", titleAr: "تم تصحيح الصفقة المكتملة", message: en, messageEn: en, messageAr: ar,
      isRead: false, state: "unread", centerCategory: "trades", priority: "high", relatedTradeId: request.tradeId,
      relatedRequestId: request.id, relatedListingId: request.listingId, relatedTradeDisplayNumber: request.displayNumber,
      relatedRequestDisplayNumber: request.displayNumber, actionHref: relatedHref, relatedHref, actionLabel: "View trade", createdAt: at, updatedAt: at };
    db.notifications.unshift(notice);
  }
  return copy.en;
}

type RecordedCorrection = { kind: typeof COMPLETED_TRADE_CORRECTION_AUDIT_KIND; operationId: string; inputFingerprint: string;
  planHash: string; summary: CompletedTradeCorrectionSummary };

/** Pure: both preview and locked apply compute from canonical rows, with all side effects confined to the returned snapshot. */
export function prepareCompletedTradeCorrection(source: AlphaExchangeDb, raw: CompletedTradeCorrectionInput, recordedAt: string,
  expectedPlanHash?: string, durableReservedMicros?: ReadonlySet<number>) {
  const owner = source.users.find(u => u.id === raw.actorUserId);
  if (!owner || owner.disabled || !hasRole(owner, "owner")) throw new CorrectionAccessError();
  const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
  if (!reason || reason.length > 1000) throw new CorrectionConflictError("Enter a reason of 1–1,000 characters.");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,119}$/.test(raw.operationId)) throw new CorrectionConflictError("A valid operation ID is required.");
  if (!Number.isFinite(Date.parse(recordedAt))) throw new CorrectionConflictError("Invalid correction recording time.");
  const inputFingerprint = historicalReconciliationHash({ operationId: raw.operationId, requestId: raw.requestId, actorUserId: owner.id,
    reason, usdtAmount: raw.usdtAmount, buyerFee: raw.buyerFee, sellerFee: raw.sellerFee });
  const auditId = completedTradeCorrectionAuditId(raw.operationId);
  const prior = source.auditLogs.find(a => a.id === auditId);
  if (prior) {
    const record = prior.newValue as RecordedCorrection | undefined;
    if (prior.actorUserId !== owner.id || prior.purchaseRequestId !== raw.requestId || prior.action !== "admin_override"
        || record?.kind !== COMPLETED_TRADE_CORRECTION_AUDIT_KIND || record.operationId !== raw.operationId || record.inputFingerprint !== inputFingerprint
        || !record.summary || (expectedPlanHash !== undefined && expectedPlanHash !== record.planHash)) {
      throw new CorrectionConflictError("This operation ID was already used for a different correction.");
    }
    return { snapshot: source, changed: false, planHash: record.planHash, summary: record.summary };
  }
  const db = structuredClone(source);
  preserveSnapshotIdentityDirectory(source, db);
  const request = db.purchaseRequests.find(r => r.id === raw.requestId);
  if (!request || !["completed", "review_open", "locked"].includes(request.status)) throw new CorrectionConflictError("Select a completed trade.");
  const oldFee = db.commissionRecords.find(c => c.purchaseRequestId === request.id && (!c.source || c.source === "trade"));
  const oldReceipt = request.completionReceipt ?? buildTradeReceipt(request, oldFee);
  const savedPrice = request.pricePerUsdt ?? oldReceipt?.pricePerUsdt;
  if (!oldReceipt || !savedPrice || (!Number.isFinite(Date.parse(oldReceipt.completedAt ?? "")) && !request.historicalCompletion && !request.timeline.some(e => e.type === "trade_completed"))) {
    throw new CorrectionConflictError("The recorded trade must have a completion date and a saved exchange rate.");
  }
  if (oldReceipt.receiptNumber !== `ATR-${request.id}` || canonicalizeTradeAmount(oldReceipt.usdtAmount) !== canonicalizeTradeAmount(request.usdtAmount)
    || (request.completionReceipt && Math.abs(Number(oldReceipt.fiatAmount) - Number(request.fiatAmount)) > 1e-9) || oldReceipt.currency !== request.currency
    || (oldReceipt.pricePerUsdt && Number(oldReceipt.pricePerUsdt) !== Number(savedPrice))) {
    throw new CorrectionConflictError("The receipt and the recorded trade terms disagree. Reconcile the original evidence first.");
  }
  const seller = db.users.find(u => u.id === request.sellerId);
  const listing = db.marketplaceListings.find(l => l.id === request.listingId);
  if (!seller || !db.users.some(u => u.id === request.buyerId) || request.buyerId === request.sellerId
    || (listing && listing.sellerId !== seller.id)) throw new CorrectionConflictError("The recorded trade participants and listing must agree.");
  if (db.disputes.some(d => d.purchaseRequestId === request.id && d.status === "open")) throw new CorrectionConflictError("Resolve the open trade dispute before correcting the settlement.");
  const sold = canonicalizeTradeAmount(raw.usdtAmount ?? request.usdtAmount);
  if (!sold) throw new CorrectionConflictError("Enter a positive USDT amount with at most six decimals.");
  if (sold !== canonicalizeTradeAmount(request.usdtAmount) && (request.historicalCompletion || request.buyerVolumeCredit || listing?.historicalCompletionReconciliation)) {
    throw new CorrectionConflictError("This quantity is covered by a separate owner attestation. Its linked volume or historical settlement must be reconciled first.");
  }

  const relatedFees = (snapshot: AlphaExchangeDb) => snapshot.commissionRecords
    .filter(c => c.purchaseRequestId === request.id || c.correctionForRequestId === request.id)
    .sort((a,b) => a.id.localeCompare(b.id));
  const previousLedger = relatedFees(source);
  const fees = planCompletedTradeFees(db, request, { usdtAmount: sold, buyerFee: raw.buyerFee, sellerFee: raw.sellerFee });
  const offline = validatedOfflineTradeRecognitions(db);
  const previousVolume = correctionParticipantVolumes(db, seller, request, offline, recordedAt);
  const before = values(request.usdtAmount, fees.beforeFinancials, listing, previousVolume);
  const priorRules = request.ownerCorrectedFees;
  const previousOperation = request.completedTradeCorrectionId;
  const originalListing = listing && { availableAmount: listing.availableAmount, maximumTrade: listing.maximumTrade, status: listing.status,
    activeTradeRequestId: listing.activeTradeRequestId, updatedAt: listing.updatedAt };
  const existingFee = oldFee && structuredClone(oldFee);
  const previousPromotions = seller.sellerPromotionHistory;
  const previousAwards = seller.sellerAchievements;
  correctCompletedInventory(db, request, listing, sold, recordedAt);
  applyCompletedTradeFees(db, request, fees, { operationId: raw.operationId, actorUserId: owner.id, at: recordedAt, durableReservedMicros });
  request.usdtAmount = sold;
  request.fiatAmount = fees.financials.fiatAmount;
  const nextVolume = correctParticipantVolumes(db, seller, request, offline, previousVolume, recordedAt, raw.operationId);
  const after = values(sold, fees.financials, listing, nextVolume);
  if (before.usdtAmount === after.usdtAmount && before.fiatAmount === after.fiatAmount && before.sellerFeeUsdt === after.sellerFeeUsdt
    && before.buyerFeeUsdt === after.buyerFeeUsdt && historicalReconciliationHash([fees.priorBuyerFee, fees.priorSellerFee]) === historicalReconciliationHash([fees.buyerFee, fees.sellerFee])) throw new CorrectionConflictError("The correction does not change this trade.");
  const summary: CompletedTradeCorrectionSummary = { requestId: request.id, listingId: request.listingId,
    buyerId: request.buyerId, sellerId: seller.id, currency: request.currency, pricePerUsdt: savedPrice, before, after,
    creditUsdt: fees.creditUsdt, outstandingUsdt: fees.outstandingUsdt };
  // Only financial and inventory state enters the preview lock. New chat, reviews and read receipts can survive a concurrent correction.
  const planHash = historicalReconciliationHash({ inputFingerprint, previousOperation, summary, existingFee, priorRules, oldReceipt, originalListing,
    relatedFees: previousLedger,
    payableReferences: relatedFees(db).map(fee => [fee.id, fee.paymentExpectedAmount ?? null]),
    sellerRankOverride: seller.sellerRankOverride });
  if (expectedPlanHash !== undefined && expectedPlanHash !== planHash) throw new CorrectionConflictError("The trade or its balance changed. Preview the current amounts again.");
  for (const review of db.sellerReviews) {
    if (review.tradeId === (request.tradeId ?? request.id) && review.buyerId === request.buyerId && review.sellerId === request.sellerId) review.tradeAmount = sold;
  }
  // Legacy prestige notices have no event ID. Only supersede notifications paired to a single retracted promotion for that seller; older messages may have redacted the rank itself.
  const removed = (previousPromotions ?? []).filter(p => !seller.sellerPromotionHistory?.some(n => n.id === p.id));
  for (const n of db.notifications) {
    if (n.userId !== seller.id || n.category !== "trust" || n.state === "archived"
      || !["Prestige rank updated","Congratulations! New prestige rank unlocked"].includes(n.title)) continue;
    const concurrent = (previousPromotions ?? []).filter(p => { const delay = Date.parse(n.createdAt) - Date.parse(p.promotedAt);
      return delay >= 0 && delay < 1000; });
    if (concurrent.length === 1 && removed.some(p => p.id === concurrent[0]!.id)) {
      Object.assign(n, { state: "archived", isRead: true, archivedAt: recordedAt, updatedAt: recordedAt });
    }
  }
  const participantNote = synchronizeNotices(db, request, summary, raw.operationId, recordedAt);
  request.timeline = [...(request.timeline ?? []), { id: `timeline-correction-${raw.operationId}`, type: "completed_trade_corrected",
    actorUserId: owner.id, actorRole: "owner", createdAt: recordedAt, message: participantNote }];
  const systemMessage: TradeChatMessage = { id: `trade-msg-correction-${raw.operationId}`, purchaseRequestId: request.id, kind: "system",
    senderUserId: owner.id, senderRole: "owner", message: participantNote, createdAt: recordedAt, readByUserIds: [] };
  request.messages = [systemMessage, ...(request.messages ?? [])];
  db.tradeMessages = [systemMessage, ...(db.tradeMessages ?? [])];
  request.completedTradeCorrectionId = raw.operationId;
  request.updatedAt = recordedAt;
  request.completionReceipt = { ...oldReceipt, usdtAmount: sold, baseFiatAmount: fees.financials.subtotal, buyerFeeFiat: fees.financials.buyerFiatFee,
    buyerFeeUsdt: after.buyerFeeUsdt, sellerFeeUsdt: after.sellerFeeUsdt, totalPlatformFeeUsdt: after.commissionUsdt, fiatAmount: after.fiatAmount,
    history: [...oldReceipt.history, { event: "completed_trade_corrected", at: recordedAt, actor: "owner" }] };
  db.auditLogs.unshift({ id: auditId, action: "admin_override", actorUserId: owner.id, targetUserId: seller.id, reason, createdAt: recordedAt,
    purchaseRequestId: request.id, listingId: request.listingId, details: "Owner corrected a completed trade and reconciled participant, commission and inventory records.",
    oldValue: { ...before, receipt: oldReceipt, commission: existingFee, relatedFees: previousLedger, feeRules: priorRules, listing: originalListing, sellerPromotionHistory: previousPromotions,
      sellerAchievements: previousAwards, previousOperation },
    newValue: { kind: COMPLETED_TRADE_CORRECTION_AUDIT_KIND, operationId: raw.operationId, inputFingerprint, planHash, summary, feeId: fees.feeRecordId,
      relatedFees: structuredClone(relatedFees(db)), feeRules: request.ownerCorrectedFees, listingMaximum: listing?.maximumTrade, receipt: request.completionReceipt } });
  return { snapshot: db, changed: true, planHash, summary };
}
