import type { OwnerCommissionResolution } from "@/lib/commission-owner-resolution";
import type { SellerMetricEvidence } from "@alpha-traders/contracts";
import type { BankTransferProvider, WiseUsdAccount, WiseUsdAccountSnapshot } from "@/types/wise";
import type { AdminAnnouncementAttachment } from "@/lib/admin-announcement-attachment";

export type UserRole =
  | "guest"
  | "student"
  | "buyer"
  | "pending_seller_approval"
  | "approved_seller"
  | "admin"
  | "owner";
export type OnboardingSelection = "guest" | "student" | "buyer" | "seller_applicant";
export type PreferredLocale = "ar" | "en";
export type SellerStatus = "buyer" | "pending_seller_approval" | "approved_seller" | "rejected" | "suspended";
export type SellerOnlineStatus = "online" | "offline";
export type SellerAvailabilityStatus = "available" | "away" | "vacation";
export const SELLER_LEVELS = ["bronze", "silver", "gold", "diamond", "elite"] as const;
export type SellerLevel = (typeof SELLER_LEVELS)[number];

const LEGACY_SELLER_LEVEL_MAP: Record<string, SellerLevel> = {
  platinum: "diamond",
  legendary: "elite",
};

export function isSellerLevel(value: string): value is SellerLevel {
  return (SELLER_LEVELS as readonly string[]).includes(value);
}

export function normalizeSellerLevel(value: string | null | undefined): SellerLevel | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (isSellerLevel(normalized)) return normalized;
  return LEGACY_SELLER_LEVEL_MAP[normalized] ?? null;
}

export type SellerBadge = "elite_seller" | "top_rated" | "fast_responder" | "trusted_seller" | "most_active" | "platinum_seller" | "trades_1000_plus";
export type SupportedNetwork = "TRC20" | "ERC20" | "BEP20" | "SOL";

export interface SellerRankOverride {
  rank: SellerLevel;
  reason: string;
  setAt: string;
  setByUserId: string;
}

export interface SellerPromotionHistoryEntry {
  id: string;
  rank: SellerLevel;
  previousRank?: SellerLevel;
  promotedAt: string;
  lifetimeCompletedVolumeUsdt: number;
  source: "automatic" | "admin_override";
  triggerTradeId?: string;
  reason?: string;
  actorUserId?: string;
}

export type SellerAchievementKey =
  | "first_trade"
  | "trades_100"
  | "fast_responder"
  | "customer_favorite"
  | "volume_500k"
  | "perfect_month"
  | "rising_star"
  | "trusted_veteran";

export interface SellerAchievement {
  id: string;
  key: SellerAchievementKey;
  title: string;
  description: string;
  earnedAt: string;
  source: "automatic";
  metadata?: Record<string, string | number | boolean | undefined>;
}

export type CompliancePaymentRail = "manual_wallet_transfer" | "alpha_wallet_one_click";

export interface MarketplaceComplianceRecoveryWalletConfig {
  network: SupportedNetwork;
  walletAddress: string;
  defaultPaymentRail: CompliancePaymentRail;
  updatedAt: string;
  updatedByUserId: string;
}

export interface OwnerSettings {
  marketplaceComplianceRecoveryWallet?: MarketplaceComplianceRecoveryWalletConfig;
}

export interface SellerHallOfFameEntry {
  sellerId: string;
  sellerName: string;
  rank: SellerLevel;
  achievements: SellerAchievement[];
  promotedAt: string;
  publicVolumeRange: string;
}

export interface AlphaExchangeUser {
  id: string;
  fullName: string;
  profileNameChangedAt?: string;
  email: string;
  passwordHash: string;
  whatsappNumber: string;
  preferredNetworks: SupportedNetwork[];
  profilePhotoUrl: string;
  languages: string[];
  /** Site interface locale. Optional only for backward compatibility with legacy persisted payloads. */
  preferredLocale?: PreferredLocale;
  bio: string;
  tradingExperience?: string;
  workingHours?: string;
  preferredPaymentMethods?: string[];
  country?: string;
  city?: string;
  coverBannerUrl?: string;
  onlineStatus: SellerOnlineStatus;
  availabilityStatus: SellerAvailabilityStatus;
  lastActiveAt?: string;
  lastSeenAt?: string;
  presenceHidden?: boolean;
  isFeaturedSeller?: boolean;
  isProfileHidden?: boolean;
  showTradeStats?: boolean;
  showLastActive?: boolean;
  allowDirectMessages?: boolean;
  allowProfileSearch?: boolean;
  showPhonePublic?: boolean;
  showEmailPublic?: boolean;
  /** Accounts this user has blocked from future marketplace interactions. */
  blockedUserIds?: string[];
  notificationPreferences?: NotificationPreferences;
  /** Private, opt-in marketplace notification filter. Never included in public profiles. */
  marketplacePriceAlert?: import("@/lib/marketplace-price-alert").MarketplacePriceAlert;
  role: UserRole;
  roles?: UserRole[];
  sellerStatus: SellerStatus;
  /** Optional historical identity-review metadata; canonical sellerStatus controls seller access. */
  sellerApprovalVerification?: SellerApprovalVerification;
  emailVerified?: boolean;
  emailVerifiedAt?: string;
  emailVerificationTokenHash?: string;
  emailVerificationTokenExpiresAt?: string;
  emailVerificationSentAt?: string;
  isFoundingMember?: boolean;
  isFoundingSeller?: boolean;
  registeredViaInviteCodeId?: string;
  verifiedPhone?: string;
  phoneVerifiedAt?: string;
  /** Minted only after a code accepted by the WhatsApp provider is correctly confirmed. */
  whatsappPhoneVerification?: { phone: string; verifiedAt: string };
  phoneOtpDispatchConfirmedAt?: string;
  /** Private server-recorded adult confirmation; never inferred from roles or provider metadata. */
  ageEligibility?: import("@/lib/age-eligibility").AdultEligibility;
  phoneOtpHash?: string;
  phoneOtpSalt?: string;
  phoneOtpExpiresAt?: string;
  phoneOtpAttempts?: number;
  phoneOtpPhone?: string;
  phoneOtpChannel?: "sms" | "whatsapp";
  phoneOtpRequestedAt?: string;
  phoneOtpSendsDate?: string;
  phoneOtpSendsToday?: number;
  buyerVerificationStatus?: "not_started" | "otp_sent" | "verified";
  buyerVerificationAttempts?: number;
  buyerVerificationWindowStartedAt?: string;
  buyerOtpSendsToday?: number;
  buyerOtpSendsDate?: string;
  buyerOtpRequestedAt?: string;
  buyerFirstName?: string;
  buyerLastName?: string;
  buyerDisplayName?: string;
  onboardingSelection?: OnboardingSelection;
  onboardingCompletedAt?: string;
  lifetimeCompletedVolumeUsdt?: number;
  sellerPrestigeRank?: SellerLevel;
  sellerRankOverride?: SellerRankOverride;
  sellerPromotionHistory?: SellerPromotionHistoryEntry[];
  sellerAchievements?: SellerAchievement[];
  ownerSettings?: OwnerSettings;
  sellerBankAccounts?: SellerBankAccount[];
  /** Private local-draft account records; never include in session or public DTOs. */
  wiseUsdAccounts?: WiseUsdAccount[];
  disabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SellerBankAccount {
  id: string;
  sellerId: string;
  accountHolderName: string;
  bankName: string;
  branchNumber: string;
  accountNumber: string;
  accountLast4: string;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationPreferences {
  inApp: boolean;
  email: boolean;
  sms: boolean;
  browserPush?: boolean;
  browserPushTradeUpdates?: boolean;
  browserPushChatMessages?: boolean;
  browserPushListings?: boolean;
  browserPushFeedback?: boolean;
  browserPushAdminAlerts?: boolean;
  browserPushPromptDismissedAt?: string;
  browserPushPermissionState?: "default" | "granted" | "denied";
  browserPushSubscriptionHash?: string;
}

export type NotificationCenterCategory = "trades" | "listings" | "account" | "reviews" | "system" | "announcements";
export type NotificationPriorityLevel = "critical" | "high" | "normal" | "low";
export type NotificationState = "read" | "unread" | "archived";

export interface NotificationTradeSnapshot {
  requestId: string;
  requestDisplayNumber?: number;
  tradeId?: string;
  tradeDisplayNumber?: number;
  listingDisplayNumber?: number;
  sellerId: string;
  buyerId: string;
  counterpartyName: string;
  counterpartyAvatarUrl?: string;
  usdtAmount: string;
  fiatAmount: string;
  currency: string;
  paymentMethod?: string;
  currentStage: string;
  hasPendingTerms?: boolean;
  requiredAction: string;
}

export type SellerApplicationStatus = "pending" | "approved" | "rejected";

export interface SellerApprovalVerification {
  method: "manual_authorized_reviewer_v1";
  identityDocumentReviewed: true;
  liveIdentityVideoReviewed: true;
  contactOwnershipConfirmed: true;
  marketplaceRulesAccepted: true;
  verifiedAt: string;
  verifiedByUserId: string;
}

export interface SellerApplication {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  whatsappNumber: string;
  preferredNetworks: string[];
  expectedMonthlyTradingVolume: string;
  additionalNotes: string;
  status: SellerApplicationStatus;
  /**
   * A minimal approval attestation. Raw identity documents and videos are
   * intentionally not stored in the Exchange application record.
   */
  verification?: SellerApprovalVerification;
  displayNumber?: number;
  createdAt: string;
  updatedAt: string;
}

export type ListingStatus = "draft" | "active" | "paused" | "matched" | "in_trade" | "expired" | "completed" | "cancelled" | "closed";
export type ListingApprovalStatus = "pending" | "approved" | "rejected" | "changes_requested";

export interface SellerPublicProfile {
  sellerId: string;
  sellerName: string;
  publicTradingName?: string;
  fullName?: string;
  username?: string;
  profilePhotoUrl: string;
  memberSince: string;
  languages: string[];
  preferredNetworks: SupportedNetwork[];
  bio: string;
  tradingExperience?: string;
  workingHours?: string;
  preferredPaymentMethods?: string[];
  country?: string;
  city?: string;
  coverBannerUrl?: string;
  isFoundingSeller?: boolean;
  isFeaturedSeller?: boolean;
  isFoundingMember?: boolean;
  isProfileHidden?: boolean;
  isOwner?: boolean;
  role?: UserRole;
  roles?: UserRole[];
  sellerStatus?: SellerStatus;
  allowDirectMessages?: boolean;
  isEmailVerified?: boolean;
  isPhoneVerified?: boolean;
  contact?: {
    email: string;
    phone: string;
  };
  onlineStatus: SellerOnlineStatus;
  availabilityStatus: SellerAvailabilityStatus;
  lastActiveAt?: string;
  lastSeenAt?: string;
  presenceHidden?: boolean;
  emailVerified?: boolean;
}

export interface SellerReviewRecord {
  id: string;
  tradeId: string;
  buyerId: string;
  sellerId: string;
  rating: number;
  comment: string;
  sellerReply?: string;
  createdAt: string;
  updatedAt: string;
  editedAt?: string;
  hidden: boolean;
  hiddenReason?: string;
  verifiedTrade: boolean;
  tradeAmount: string;
  network: string;
}

export interface SellerProfileReviewEntry {
  id: string;
  tradeId: string;
  rating: number;
  comment: string;
  createdAt: string;
  buyerId: string;
  buyerName: string;
  verifiedPurchase: boolean;
  hidden?: boolean;
  sellerResponse?: TradeReviewResponse;
}

export interface SellerProfileActivityEntry {
  id: string;
  type: "trade_completed" | "review_submitted" | "trust_score_updated" | "achievement_earned";
  message: string;
  createdAt: string;
}

export interface SellerOwnerToolData {
  auditHistory: AuditLogEntry[];
  commissionHistory: CommissionRecord[];
  tradeHistory: PurchaseRequest[];
  marketplaceEnforcement?: {
    restricted: boolean;
    blockReason: string | null;
    activeRecord?: MarketplaceEnforcementRecord;
    latestRecord?: MarketplaceEnforcementRecord;
    recentAuditEntries: MarketplaceEnforcementAuditEntry[];
    totalCases: number;
  };
}

export interface PremiumSellerProfileData extends SellerMetricEvidence {
  sellerId: string;
  profile: SellerPublicProfile;
  sellerLevel: SellerLevel;
  nextRank?: SellerLevel;
  progressToNextRankPercent?: number;
  amountToNextRankUsdt?: number;
  publicVolumeRange: string;
  lifetimeCompletedVolumeUsdt?: number;
  trustScore: number;
  completedTrades: number;
  tradeVolume?: number;
  exactTradeVolume?: number;
  commissionPaid?: number;
  averageTradeSize?: number;
  averageRating: number;
  responseTimeMinutes: number;
  completionRate: number;
  repeatBuyersPercent: number;
  totalReviews: number;
  yearsOnPlatform: number;
  badges: SellerBadge[];
  promotionHistory: SellerPromotionHistoryEntry[];
  achievements: SellerAchievement[];
  prestigeVolumeUsdt?: number;
  prestigeVolumePublicLabel: string;
  hallOfFameEligible: boolean;
  latestReviews: SellerProfileReviewEntry[];
  recentActivity: SellerProfileActivityEntry[];
  ownerTools?: SellerOwnerToolData;
}

export interface SellerReputationSnapshot extends SellerMetricEvidence {
  sellerId: string;
  trustScore: number;
  reliabilityScore: number;
  responseScore: number;
  activityScore: number;
  marketplacePosition: number;
  reputationSummary: string;
  level: SellerLevel;
  badges: SellerBadge[];
  rating: number;
  completedTrades: number;
  totalUsdtVolume: number;
  successRate: number;
  acceptanceRate: number;
  cancellationRate: number;
  completionRate: number;
  responseTimeMinutes: number;
  customerSatisfaction?: number;
  recentActivityScore: number;
  accountAgeDays: number;
  profileCompletion: number;
  verificationScore: number;
  /** Unavailable until a dispute records an adjudicated losing party. */
  disputesLost?: number;
  accountSuspended?: boolean;
  marketplaceViolations: number;
  listingQualityScore: number;
  profileViews?: number;
  listingViews?: number;
  tradeRequests: number;
  monthlyGrowthPercent?: number;
  estimatedCommissionPaid: number;
  revenueGenerated: number;
  repeatBuyers: number;
  /** Average completed trade amount in USDT, independent of settlement currency. */
  averageTradeSize: number;
  publicVolumeRange?: string;
  nextRank?: SellerLevel;
  remainingVolumeToNextRank?: number;
  prestigeProgressPercent?: number;
  lifetimeCompletedVolumeUsdt?: number;
  prestigeVolumeUsdt?: number;
  isRankOverridden?: boolean;
}

export type PublicSellerReputationSnapshot = Omit<SellerReputationSnapshot,
  "totalUsdtVolume" | "estimatedCommissionPaid" | "revenueGenerated" | "averageTradeSize" | "publicVolumeRange" | "remainingVolumeToNextRank" | "prestigeProgressPercent" | "lifetimeCompletedVolumeUsdt" | "prestigeVolumeUsdt" | "profileViews" | "listingViews" | "monthlyGrowthPercent" | "customerSatisfaction">;

/** Server-owned provenance for an explicitly attested historical correction. */
export interface HistoricalOwnerAttestation {
  source: "owner_attestation";
  operationId: string;
  inputFingerprint: string;
  recordedAt: string;
  recordedByUserId: string;
  reason: string;
}

export interface HistoricalTradeCompletion extends HistoricalOwnerAttestation {
  offlineCompletionConfirmed: true;
  originalTerms: { status: PurchaseRequestStatus; usdtAmount: string; fiatAmount: string; pricePerUsdt: string };
  reconciledUsdtAmount: string;
  reconstructedFiatAmount: string;
  /** A saved quote calculation, not evidence of the cash amount received. */
  fiatAmountBasis: "saved_quote_reconstruction";
  listingTotalUsdt: string;
  preservedCompletedRequestIds: string[];
  stateHash: string;
  planHash: string;
}

/** Owner-attested buyer recognition; never changes settlement, inventory or fees. */
export interface BuyerVolumeCredit extends HistoricalOwnerAttestation {
  requestId: string;
  buyerId: string;
  settledUsdtAmount: string;
  creditedUsdtAmount: string;
}

export interface MarketplaceListing {
  historicalCompletionReconciliation?: HistoricalOwnerAttestation & { requestId: string };
  id: string;
  sellerId: string;
  sellerDisplayName: string;
  photos: string[];
  displayNumber?: number;
  originalAmount: string;
  availableAmount: string;
  price: string;
  currency: string;
  network: SupportedNetwork;
  paymentMethod: string;
  paymentMethods: string[];
  bankAccountId?: string;
  bankTransferProvider?: BankTransferProvider;
  wiseAccountId?: string;
  bankName?: string;
  minimumTrade: string;
  maximumTrade: string;
  expiresAt?: string;
  expiredAt?: string;
  expirationEmailPendingAt?: string;
  expirationEmailSentAt?: string;
  lastRenewedAt?: string;
  notes?: string;
  sellerDescription: string;
  responseTime: string;
  status: ListingStatus;
  approvalStatus?: ListingApprovalStatus;
  activeTradeRequestId?: string;
  sellerActiveTradeCount?: number;
  /** Viewer-only marketplace fields, never persisted to the seller's listing. */
  viewerBuyerRequestCount?: number;
  viewerBuyerRequestId?: string;
  newRequestBlockReason?: "commission_due" | "trade_limit" | "inventory_reserved";
  lockedAt?: string;
  ownerReviewReason?: string;
  publishedBySellerAt?: string;
  ownerReviewedAt?: string;
  ownerReviewedBy?: string;
  completedAt?: string;
  cancelledAt?: string;
  closedAt?: string;
  blockingReason?: string;
  createdAt: string;
  updatedAt: string;
  sellerProfile?: SellerPublicProfile;
  sellerReputation?: PublicSellerReputationSnapshot;
}

export type PurchaseRequestStatus =
  | "pending"
  | "accepted"
  | "payment_sent"
  | "funds_received"
  | "usdt_release_pending"
  | "usdt_sent"
  | "completed"
  | "locked"
  | "review_open"
  | "declined"
  | "cancelled";

export type TradeTimelineEventType =
  | "request_submitted"
  | "price_offer_submitted"
  | "request_accepted"
  | "price_offer_accepted"
  | "payment_sent"
  | "seller_confirmed_funds"
  | "buyer_confirmed_funds"
  | "usdt_release_started"
  | "usdt_sent"
  | "trade_completed"
  | "trade_timed_out"
  | "trade_locked"
  | "review_unlocked"
  | "dispute_opened"
  | "dispute_resolved"
  | "commission_recorded"
  | "commission_paid"
  | "buyer_evidence_uploaded"
  | "seller_evidence_uploaded"
  | "request_declined"
  | "price_offer_declined"
  | "request_cancelled"
  | "buyer_confirmed_receipt"
  | "buyer_confirmation_overdue"
  | "trade_closed_manually"
  | "trade_inactivity_warning_sent"
  | "completed_trade_corrected"
  | "bank_details_revealed";

export interface TradeTimelineEntry {
  id: string;
  type: TradeTimelineEventType;
  actorUserId: string;
  actorRole: UserRole;
  message: string;
  createdAt: string;
}

export interface TradeReview {
  reviewerUserId: string;
  rating: number;
  comment: string;
  createdAt: string;
  hidden?: boolean;
  hiddenReason?: string;
}

export interface TradeReviewResponse {
  responderUserId: string;
  message: string;
  createdAt: string;
}

export type TradeEvidenceSide = "buyer" | "seller";
export type TradeEvidenceStatus = "uploaded" | "replaced";

export interface TradeEvidenceFile {
  id: string;
  purchaseRequestId: string;
  side: TradeEvidenceSide;
  uploadedByUserId: string;
  uploadedAt: string;
  fileName: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  sizeBytes: number;
  storagePath: string;
  status: TradeEvidenceStatus;
}

export interface TradeChatMessage {
  location?: import("@alpha-traders/contracts").TradeChatLocation;
  id: string;
  /** Opaque send-attempt ID for matching a live snapshot before POST acknowledgement. */
  clientMessageId?: string;
  purchaseRequestId: string;
  kind: "user" | "system";
  senderUserId: string;
  senderRole: UserRole;
  message: string;
  credentialKind?: "cardless_code";
  confidential?: boolean;
  payloadHash?: string;
  imageUrl?: string;
  imageName?: string;
  imageMimeType?: string;
  createdAt: string;
  sentAt?: string;
  deliveredAt?: string;
  seenAt?: string;
  readByUserIds: string[];
  deletedAt?: string;
}

/**
 * Server-owned reminder timestamps for an active Trade Room. These fields are
 * deliberately scoped to the exact sender-to-recipient direction so a Buyer
 * reminder never blocks the Seller from sending their own reminder, or either
 * participant from interacting with another trade.
 */
export interface TradeRoomPokeState {
  buyerToSellerAt?: string;
  sellerToBuyerAt?: string;
}

export type TradeActionReminderStage =
  | "pending"
  | "accepted"
  | "payment_sent"
  | "funds_received"
  | "usdt_release_pending"
  | "usdt_sent";

export interface TradeActionReminderRecipientState {
  userId: string;
  lastSentAt: string;
  reminderCount: number;
}

/**
 * Durable, server-owned delivery markers for automatic Trade Room reminders.
 * The stage timestamp deliberately ignores chat, reconnect, and manual Poke
 * activity: only a real lifecycle action starts a new one-hour clock.
 */
export interface TradeActionReminderState {
  stage: TradeActionReminderStage;
  actionStartedAt: string;
  buyer?: TradeActionReminderRecipientState;
  seller?: TradeActionReminderRecipientState;
}

export type NotificationCategory = "trade" | "listing" | "account" | "trust" | "application" | "dispute" | "report" | "system" | "review";

/** Explicit, privacy-safe external event. Never infer this from notification copy. */
export type WhatsAppNotificationEvent =
  | "new_request"
  | "request_accepted"
  | "request_declined"
  | "trade_update"
  | "trade_room_message"
  | "trade_room_reminder"
  | "trade_completed"
  | "trade_cancelled";

export interface AlphaExchangeNotification {
  /** Server-owned identity of a real event; retries never reset its read state. */
  eventKey?: string;
  /** Explicit user acknowledgement, separate from automatic incident resolution. */
  acknowledgedAt?: string;
  /** This inbox revision was manually restored to unread, with no new push event. */
  manualUnreadAt?: string;
  /** Hidden owner-alert acknowledgement retained after explicit deletion. */
  deletedAt?: string;
  demandEmail?: { demandId: string; offerId?: string; revision: number; state: "pending" | "queued" | "suppressed" };
  id: string;
  userId: string;
  category: NotificationCategory;
  title: string;
  message: string;
  /**
   * Explicit copy for user-authored announcements. These fields let the same
   * persisted notification follow the interface when a user switches locale.
   * Legacy/system notifications continue to use the translation catalogue.
   */
  titleEn?: string;
  messageEn?: string;
  titleAr?: string;
  messageAr?: string;
  isRead: boolean;
  relatedTradeId?: string;
  relatedRequestId?: string;
  relatedListingId?: string;
  relatedRequestDisplayNumber?: number;
  relatedTradeDisplayNumber?: number;
  relatedListingDisplayNumber?: number;
  /** Human-readable seller context for owner/admin notifications. */
  relatedSellerName?: string;
  /** Safe public handle; never an internal user id. */
  relatedSellerUsername?: string;
  relatedHref?: string;
  actionHref?: string;
  actionLabel?: string;
  reason?: string;
  /** Server-owned event allowlist used by the WhatsApp outbox. */
  whatsappEvent?: WhatsAppNotificationEvent;
  /** Stable occurrence time; presentation-state updates must not change it. */
  whatsappEventAt?: string;
  /** Opaque server-owned key used to reconcile the durable delivery row. */
  whatsappEventKey?: string;
  /** Persisted only to support opted-in external delivery when in-app is off. */
  whatsappChannelOnly?: boolean;
  centerCategory?: NotificationCenterCategory;
  state?: NotificationState;
  priority?: NotificationPriorityLevel;
  priorityRank?: number;
  tradeSnapshot?: NotificationTradeSnapshot;
  archivedAt?: string;
  updatedAt?: string;
  createdAt: string;
}

export interface AlphaExchangeTradeReminder {
  requestId: string;
  tradeId: string;
  displayNumber?: number;
  title: string;
  message: string;
  actionLabel: string;
  actionHref: string;
  relatedListingId?: string;
  relatedListingDisplayNumber?: number;
  priority: "high" | "critical";
  kind: "buyer_action_required" | "seller_action_required" | "feedback_required";
  createdAt: string;
}

export interface AlphaExchangeActivityLogEntry {
  id: string;
  userId: string;
  category: NotificationCategory;
  title: string;
  details: string;
  createdAt: string;
}

export interface TradeDisputeCase {
  id: string;
  displayNumber?: number;
  tradeId: string;
  purchaseRequestId: string;
  openedByUserId: string;
  sellerId: string;
  buyerId: string;
  reason: string;
  buyerEvidenceId?: string;
  sellerEvidenceId?: string;
  status: "open" | "resolved";
  resolvedAt?: string;
  resolvedByUserId?: string;
  resolutionNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SellerReport {
  id: string;
  displayNumber?: number;
  reporterUserId: string;
  sellerId: string;
  purchaseRequestId?: string;
  reason: string;
  createdAt: string;
}

export type InviteCodeStatus = "active" | "expired" | "disabled";

export interface PrivateBetaInviteCode {
  id: string;
  code: string;
  status: InviteCodeStatus;
  maxUses: number;
  usedCount: number;
  expiresAt?: string;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrivateBetaInviteUse {
  id: string;
  inviteCodeId: string;
  code: string;
  usedByUserId: string;
  usedByEmail: string;
  usedAt: string;
}

export type BetaFeedbackCategory = "bug" | "suggestion" | "confusing_ux" | "feature_request" | "performance" | "other";
export type BetaFeedbackStatus = "new" | "in_review" | "resolved";

export interface BetaFeedbackEntry {
  id: string;
  userId: string;
  category: BetaFeedbackCategory;
  message: string;
  status: BetaFeedbackStatus;
  createdAt: string;
  updatedAt: string;
}

export type BetaAnnouncementType = "maintenance" | "new_feature" | "bug_fix" | "known_issue";

export interface BetaAnnouncement {
  id: string;
  /**
   * Legacy aliases kept for persisted rows and older clients. New records use
   * the English copy for these fields while the locale-specific fields below
   * remain the source of truth.
   */
  title: string;
  message: string;
  titleEn: string;
  messageEn: string;
  titleAr: string;
  messageAr: string;
  type: BetaAnnouncementType;
  isActive: boolean;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export type AdminAnnouncementAudience =
  | "all_verified_users"
  | "buyers"
  | "approved_sellers"
  | "administrators";

export type AdminAnnouncementStatus =
  | "queued"
  | "sending"
  | "completed"
  | "partial_failure"
  | "failed";

export type AdminAnnouncementRecipientStatus = "pending" | "sent" | "failed";

export interface AdminAnnouncementRecipient {
  userId: string;
  email: string;
  name: string;
  status: AdminAnnouncementRecipientStatus;
  batchIndex: number;
  attemptedAt?: string;
  attemptCount?: number;
  retryCount?: number;
  lastRetryAfterMs?: number;
  lastBatchKey?: string;
  providerEmailId?: string;
  providerStatus?: number;
  failureReason?: string;
}

export interface AdminAnnouncementRun {
  id: string;
  requestKey: string;
  audience: AdminAnnouncementAudience;
  subject: string;
  title: string;
  content: string;
  ctaText: string;
  ctaUrl: string;
  /** Private email attachment; never include its contents in public run summaries. */
  attachment?: AdminAnnouncementAttachment;
  status: AdminAnnouncementStatus;
  recipientCount: number;
  successCount: number;
  failureCount: number;
  retryCount: number;
  recipients: AdminAnnouncementRecipient[];
  createdByUserId: string;
  startedAt: string;
  finishedAt?: string;
  batchLockedAt?: string;
  batchLockId?: string;
  lastProviderRequestAt?: string;
  nextRetryAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseRequest {
  /** Revision token for transactional owner correction merges. */
  completedTradeCorrectionId?: string;
  /** Server-owned receipt committed atomically with successful completion. */
  /** Owner correction rules are retained for subsequent quantity changes. */
  ownerCorrectedFees?: {
    buyerFee: import("@/lib/completed-trade-correction-fees").CorrectionFeeRule;
    sellerFee: import("@/lib/completed-trade-correction-fees").CorrectionFeeRule;
    creditUsdt: string;
    /** A zero-due correction closes the payable without turning its face value into a discount on a later revision. */
    closedPayableIds: string[];
  };
  completionReceipt?: import("@alpha-traders/contracts").TradeCompletionReceipt;
  buyerVolumeCredit?: BuyerVolumeCredit;
  /** Safe participant-facing provenance, without private owner audit details. */
  buyerVolumeCreditSummary?: { source: "owner_attestation"; recordedAt: string; creditedUsdtAmount: string };
  historicalCompletion?: HistoricalTradeCompletion;
  /** Safe display provenance, derived server-side from the private marker. */
  historicalCompletionSummary?: { source: "owner_attestation"; recordedAt: string; fiatAmountBasis: "saved_quote_reconstruction" };
  usdtDemandId?: string;
  usdtDemandOfferId?: string;
  feePolicyVersion?: "buyer_seller_1pct_v1";
  /** Set by the server when submitted; legacy requests retain their existing rounding. */
  commissionCalculationVersion?: "usdt_6dp_v2";
  /** Server-owned count of submitted financial proposals; never refunded. */
  amountAdjustmentCount?: number;
  counterPrices?: string[];
  /** Durable, server-owned follow-up committed with a terminal trade transition. */
  trustReconciliation?: { requestedAt: string; requestedByUserId: string; reconciledAt?: string };
  /** First recorded seller terms proposal for measuring time to respond. */
  firstSellerResponseAt?: string;
  termsProposal?: import("@alpha-traders/contracts").TradeTermsProposal;
  id: string;
  tradeId?: string;
  displayNumber?: number;
  buyerId: string;
  listingId: string;
  sellerId: string;
  buyerName: string;
  /** Canonical public owner identity, derived server-side. */
  buyerIsOwner?: boolean;
  // Legacy admin-audit fields. They are intentionally never included in
  // Buyer/Seller trade DTOs and new requests do not persist them.
  buyerWhatsapp?: string;
  buyerNotes?: string;
  usdtAmount: string;
  fiatAmount: string;
  /** Unit price frozen when the buyer submits the request. */
  pricePerUsdt?: string;
  /** Public listing price at submission time, retained for an auditable comparison. */
  listingPriceAtRequest?: string;
  priceMode?: "listing_price" | "buyer_offer";
  priceOfferDiscount?: string;
  priceOfferAcceptedAt?: string;
  currency: string;
  network: SupportedNetwork;
  buyerReceivingWalletAddress?: string;
  paymentMethod: string;
  buyerSafetyAcknowledged?: boolean;
  sellerSafetyAcknowledged?: boolean;
  sellerBankAccountId?: string;
  bankTransferProvider?: BankTransferProvider;
  sellerWiseAccountId?: string;
  buyerWiseAccountId?: string;
  sellerWiseAccountSnapshot?: WiseUsdAccountSnapshot;
  buyerWiseAccountSnapshot?: WiseUsdAccountSnapshot;
  /** Server-only immutable payment instructions captured with the request. */
  sellerBankAccountSnapshot?: {
    accountHolderName: string;
    bankName: string;
    branchNumber: string;
    accountNumber: string;
    accountLast4: string;
  };
  bankName?: string;
  timeline: TradeTimelineEntry[];
  tradeCreatedAt?: string;
  paymentSentAt?: string;
  /** First sensitive payment-detail disclosure, retained for audit and redaction decisions. */
  sensitivePaymentSharedAt?: string;
  sensitivePaymentKind?: "bank_details" | "cardless_code";
  /** Prepared credentials remain private after acceptance until the buyer confirms sending. */
  cardlessCodeAwaitingBuyerConfirmation?: boolean;
  fundsReceivedAt?: string;
  usdtReleaseStartedAt?: string;
  usdtReleaseDeadlineAt?: string;
  usdtSentAt?: string;
  completedAt?: string;
  timedOutAt?: string;
  timeoutReason?: string;
  inactivityWarningSentAt?: string;
  buyerConfirmationArchivedAt?: string;
  lockedAt?: string;
  reviewUnlockedAt?: string;
  buyerEvidence?: TradeEvidenceFile;
  sellerEvidence?: TradeEvidenceFile;
  buyerReview?: TradeReview;
  sellerBuyerReview?: TradeReview;
  sellerResponse?: TradeReviewResponse;
  closedAt?: string;
  closedByUserId?: string;
  closeReason?: string;
  closeExplanation?: string;
  messages?: TradeChatMessage[];
  pokeState?: TradeRoomPokeState;
  actionReminderState?: TradeActionReminderState;
  status: PurchaseRequestStatus;
  createdAt: string;
  updatedAt: string;
}

export type CommissionPaymentStatus = "pending" | "paid" | "overdue" | "waived";

export interface OnchainCommissionRoute {
  version: 2;
  network: "TRC20";
  recipient: string;
}

export interface OwnerWalletCheckoutPolicy {
  version: 3;
  id: "owner_wallet_usdt_v3";
}

export interface CommissionRecord {
  /** Additional receivable for an already settled trade. Original payment evidence stays with its original fee. */
  correctionForRequestId?: string;
  /** Marks this trade-backed fee as priced by an audited owner correction. */
  ownerCorrectedAmount?: true;
  ownerResolution?: OwnerCommissionResolution;
  /** Audited owner exception for one unissued manual fee; never payment proof. */
  ownerCommissionException?: {
    version: 1; id: string; authorizedByUserId: string; authorizedAt: string;
    reasonCode: "offline_platform_outage_one_time"; tradeVolumeUsdt: number;
    sellerCommissionRate: number; buyerCommissionRate: number; buyerId: string;
    originalCommissionAmount: number; commissionAmount: number;
  };
  checkoutPolicy?: OwnerWalletCheckoutPolicy;
  /** Server-selected receiving route recorded before a new trade fee can be shown to its seller. */
  onchainRoute?: OnchainCommissionRoute;
  /** Paid according to the named owner's attestation; never provider proof. */
  ownerSettlementAttestation?: HistoricalOwnerAttestation;
  id: string;
  /** Immutable calculation boundary copied from the originating request. */
  commissionCalculationVersion?: "usdt_6dp_v2";
  /**
   * Trade-backed commissions keep these linkage fields. Manual commissions
   * deliberately omit them instead of inventing marketplace entity IDs.
   */
  purchaseRequestId?: string;
  tradeId?: string;
  displayNumber?: number;
  listingId?: string;
  sellerId: string;
  buyerId?: string;
  source?: "trade" | "admin_manual" | "tolerance_carry_forward";
  issuedByUserId?: string;
  /** Immutable identity/fingerprint for safe manual-assignment retries. */
  issueOperationId?: string;
  issueRequestHash?: string;
  /** Seller-visible explanation supplied by the admin who issued it. */
  issueReason?: string;
  rate: number;
  grossAmount: number;
  /** Original fiat settlement currency; commissionAmount remains denominated in USDT. */
  grossCurrency?: string;
  /** Identifies trades created under the explicit buyer+seller fee schedule. */
  feePolicyVersion?: "buyer_seller_1pct_v1";
  /** Seller's own 1% marketplace fee in USDT. */
  sellerFeeAmount?: number;
  /** Buyer's 1% share due to Alpha through the seller; seller covers any collection shortfall. */
  buyerFeeCollectedAmount?: number;
  /** Total payable to Alpha. Legacy records contain seller-only commission here. */
  commissionAmount: number;
  paymentStatus: CommissionPaymentStatus;
  paymentProvider?: "phantom" | "crypto_wallet" | "qa_reset" | "owner_manual";
  paymentNetwork?: string;
  payerWalletAddress?: string;
  recipientWalletAddress?: string;
  paymentSignature?: string;
  paymentVerificationStatus?: "pending_verification" | "verified" | "failed";
  paymentVerificationNotes?: string;
  /** Timestamp of an actual payment verification result, not a workspace refresh. */
  paymentLastCheckedAt?: string;
  /**
   * Exact six-decimal TRC20 amount assigned to this unpaid commission.
   * The tiny unique suffix binds an incoming transfer to one commission when
   * every seller pays the same memo-less Binance deposit address.
  */
  paymentExpectedAmount?: number;
  /** Unique for new intents; legacy_base only grandfathers pre-cutover submitted TxIDs. */
  paymentExpectedAmountMode?: "unique_v1" | "legacy_base";
  /** When the exact amount was first issued to the seller; never changes. */
  paymentExpectedAmountAssignedAt?: string;
  /** Superseded issued amounts that remain reserved and can never be assigned again. */
  paymentReservedExpectedAmounts?: number[];
  paymentSubmittedAt?: string;
  /** Persisted with settlement until its idempotent confirmation email is queued. */
  paymentConfirmationEmailPending?: {
    id: string;
    requestedAt: string;
    lastAttemptAt?: string;
    amountDueUsdt: number;
    remainingCommissions: Array<{ id: string; displayNumber?: number }>;
  };
  dueAt?: string;
  paidAt?: string;
  overdueNotifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type MarketplaceEnforcementStatus =
  | "active"
  | "resolved_paid"
  | "resolved_removed"
  | "revoked";

export interface MarketplaceEnforcementRecord {
  id: string;
  sellerId: string;
  violationNumber: number;
  status: MarketplaceEnforcementStatus;
  feeAmount: number;
  feeCurrency: "USDT";
  recoveryWalletNetwork?: SupportedNetwork;
  recoveryWalletAddress?: string;
  recoveryPaymentRail?: CompliancePaymentRail;
  recoveryPaymentStatus?: "pending_payment" | "awaiting_verification" | "confirmed_paid";
  recoveryPaymentRequestedAt?: string;
  recoveryPaymentSubmittedAt?: string;
  recoveryPaymentSubmittedByUserId?: string;
  recoveryPaymentSubmissionNote?: string;
  recoveryPaymentConfirmedAt?: string;
  recoveryPaymentConfirmedByUserId?: string;
  recoveryPaymentQrPayload?: string;
  appealStatus?: "none" | "submitted" | "accepted" | "rejected";
  appealMessage?: string;
  appealSubmittedAt?: string;
  appealSubmittedByUserId?: string;
  appealDecisionByUserId?: string;
  appealDecisionAt?: string;
  appealDecisionNotes?: string;
  reason: string;
  adminNotes?: string;
  dueAt?: string;
  issuedByUserId: string;
  issuedAt: string;
  paidAt?: string;
  paidByUserId?: string;
  restrictionRemovedAt?: string;
  restrictionRemovedByUserId?: string;
  revokedAt?: string;
  revokedByUserId?: string;
  createdAt: string;
  updatedAt: string;
}

export type MarketplaceEnforcementAuditAction =
  | "fee_issued"
  | "payment_submitted"
  | "fee_paid"
  | "appeal_submitted"
  | "appeal_decided"
  | "restriction_removed"
  | "seller_revoked"
  | "admin_note";

export interface MarketplaceComplianceEvidenceReference {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  uploadedByUserId: string;
  uploadedAt: string;
}

export interface MarketplaceEnforcementAuditEntry {
  id: string;
  sellerId: string;
  enforcementRecordId?: string;
  action: MarketplaceEnforcementAuditAction;
  actorUserId: string;
  reason?: string;
  notes?: string;
  evidenceReferences?: MarketplaceComplianceEvidenceReference[];
  metadata?: Record<string, string | number | boolean | null | undefined>;
  createdAt: string;
}

export type AuditAction =
  | "trade_delivery_attestation"
  | "seller_approved"
  | "seller_verification_recorded"
  | "seller_rejected"
  | "seller_suspended"
  | "seller_reactivated"
  | "seller_featured"
  | "seller_hidden"
  | "seller_unhidden"
  | "listing_created"
  | "listing_expired"
  | "listing_renewed"
  | "listing_expiration_extended"
  | "listing_edited"
  | "listing_paused"
  | "listing_resumed"
  | "listing_matched"
  | "listing_reopened"
  | "listing_completed"
  | "listing_cancelled"
  | "listing_closed"
  | "listing_removed"
  | "purchase_request_submitted"
  | "purchase_completed"
  | "commission_recorded"
  | "commission_paid"
  | "commission_overdue"
  | "seller_vacation_enabled"
  | "seller_vacation_disabled"
  | "trade_timed_out"
  | "admin_override"
  | "trade_review_submitted"
  | "trade_review_responded"
  | "trust_score_updated"
  | "beta_invite_created"
  | "beta_invite_expired"
  | "beta_invite_disabled"
  | "beta_feedback_status_updated"
  | "beta_announcement_created"
  | "beta_announcement_updated"
  | "admin_announcement_started"
  | "admin_announcement_completed"
  | "trade_evidence_uploaded"
  | "trade_evidence_replaced"
  | "trade_evidence_viewed_by_owner"
  | "trade_evidence_viewed_by_moderator"
  | "trade_evidence_downloaded"
  | "marketplace_compliance_evidence_downloaded"
  | "seller_prestige_promoted"
  | "seller_prestige_overridden"
  | "marketplace_enforcement_fee_issued"
  | "marketplace_enforcement_fee_paid"
  | "marketplace_enforcement_restriction_removed"
  | "marketplace_enforcement_seller_revoked"
  | "seller_bank_account_added"
  | "seller_bank_account_updated"
  | "seller_bank_account_deleted"
  | "wise_account_saved"
  | "wise_account_deleted"
  | "wise_account_reviewed"
  | "trade_closed_manually"
  | "trade_inactivity_warning_sent"
  | "trade_bank_details_revealed"
  | "trade_dispute_resolved";

/** Owner-confirmed offline volume. Recording time is not an execution timestamp. */
export interface OwnerOfflineTradeRecognition {
  version: 1;
  kind: "owner_offline_trade_recognition_v1";
  source: "owner_attestation";
  operationId: string;
  inputFingerprint: string;
  recordedAt: string;
  recordedByUserId: string;
  sellerId: string;
  buyerId: string;
  usdtAmount: string;
  commissionId: string;
  offlineCompletionConfirmed: true;
}

export interface AuditLogEntry {
  id: string;
  action: AuditAction;
  actorUserId: string;
  targetUserId?: string;
  listingId?: string;
  purchaseRequestId?: string;
  details?: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
  createdAt: string;
}

export interface AuthSession {
  token: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  deviceLabel?: string;
}

export interface PasswordResetToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
}

export interface TrustSnapshotRecord {
  sellerId: string;
  snapshot: SellerReputationSnapshot;
  updatedAt: string;
}

export interface TrustScoreChangeLog {
  id: string;
  sellerId: string;
  oldScore: number;
  newScore: number;
  alphaChange?: { from: number; to: number };
  reason: string;
  triggeredBy: string;
  createdAt: string;
}

export type SmsDeliveryStatus = "queued" | "sent" | "delivered" | "failed";
export type SmsEventType =
  | "seller_application_submitted"
  | "trade_requires_admin_review"
  | "purchase_request_created"
  | "trade_accepted"
  | "payment_sent"
  | "funds_received"
  | "usdt_sent"
  | "trade_completed";

export interface SmsDeliveryRecord {
  id: string;
  eventKey: string;
  eventType: SmsEventType;
  recipientUserId: string;
  /** E.164 number; never return this field to browser clients. */
  recipientPhone: string;
  body: string;
  status: SmsDeliveryStatus;
  retryCount: number;
  twilioMessageSid?: string;
  providerStatus?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  deliveredAt?: string;
  failedAt?: string;
}

export interface AlphaExchangeDb {
  usdtDemands?: import("./usdt-demand").UsdtDemand[];
  users: AlphaExchangeUser[];
  sellerApplications: SellerApplication[];
  marketplaceListings: MarketplaceListing[];
  purchaseRequests: PurchaseRequest[];
  commissionRecords: CommissionRecord[];
  auditLogs: AuditLogEntry[];
  authSessions: AuthSession[];
  passwordResetTokens: PasswordResetToken[];
  notifications: AlphaExchangeNotification[];
  activityLog: AlphaExchangeActivityLogEntry[];
  disputes: TradeDisputeCase[];
  sellerReports: SellerReport[];
  trustSnapshots: TrustSnapshotRecord[];
  trustScoreHistory: TrustScoreChangeLog[];
  tradeEvidenceFiles: TradeEvidenceFile[];
  tradeMessages?: TradeChatMessage[];
  privateBetaInvites: PrivateBetaInviteCode[];
  privateBetaInviteUses: PrivateBetaInviteUse[];
  betaFeedback: BetaFeedbackEntry[];
  betaAnnouncements: BetaAnnouncement[];
  adminAnnouncementRuns: AdminAnnouncementRun[];
  sellerReviews: SellerReviewRecord[];
  smsDeliveries?: SmsDeliveryRecord[];
  marketplaceEnforcementRecords?: MarketplaceEnforcementRecord[];
  marketplaceEnforcementAuditLog?: MarketplaceEnforcementAuditEntry[];
}

export interface OwnerBusinessDashboardMetrics {
  today: {
    completedTrades: number;
    tradeVolumeUsdt: number;
    estimatedCommission: number;
    newBuyers: number;
    newSellers: number;
    newListings: number;
    listingsApproved: number;
    listingsRejected: number;
    pendingListings: number;
    pendingSellerApplications: number;
    openDisputes: number;
    resolvedDisputes: number;
    missingBuyerEvidence: number;
    missingSellerEvidence: number;
    tradesWaitingEvidence: number;
    evidenceVerified: number;
    evidenceMissing: number;
  };
  thisWeek: {
    tradeVolumeUsdt: number;
    revenue: number;
    topSeller: string;
    fastestGrowingSeller: string;
    highestTrustScoreIncrease: string;
    averageResponseTimeMinutes: number;
    responseSampleCount?: number;
    averageTradeCompletionTimeMinutes: number;
    averageBuyerRating: number;
    repeatBuyersPercent: number;
  };
  sellerLeaderboard: Array<SellerMetricEvidence & {
    sellerId: string;
    sellerName: string;
    trustScore: number;
    tradeVolumeUsdt: number;
    completedTrades: number;
    averageRating: number;
    responseTimeMinutes: number;
  }>;
  marketplaceHealth: {
    completionRatePercent: number;
    cancellationRatePercent: number;
    disputeRatePercent: number;
    averageTrustScore: number;
    activeSellers: number;
    activeBuyers: number;
    listingsSold: number;
    listingsWaitingApproval: number;
  };
  financialOverview: {
    estimatedCommissionToday: number;
    estimatedCommissionThisWeek: number;
    estimatedCommissionThisMonth: number;
    largestTradeUsdt: number;
    largestTradeId: string;
    largestSeller: string;
    averageTradeSizeUsdt: number;
  };
  liveActivity: Array<{
    id: string;
    type: "new_seller_joined" | "trade_completed" | "listing_approved" | "listing_published" | "review_submitted" | "trust_score_updated" | "dispute_opened";
    message: string;
    createdAt: string;
  }>;
}

export interface OwnerPrivateBetaDashboardData {
  inviteCodes: PrivateBetaInviteCode[];
  inviteUses: PrivateBetaInviteUse[];
  pendingInvites: PrivateBetaInviteCode[];
  feedback: BetaFeedbackEntry[];
  feedbackSummary: {
    mostCommonRequests: Array<{ category: BetaFeedbackCategory; count: number }>;
    criticalBugs: number;
    suggestions: number;
    resolved: number;
  };
  announcements: BetaAnnouncement[];
}
