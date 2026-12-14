import type { SellerLevel, SupportedNetwork } from "./alpha-exchange";

/** Public profile facts only; absent history is not a fabricated zero. */
export type DemandPublicIdentity = {
  displayName: string;
  accountId: string;
  profileHref: string | null;
  approvedSeller: boolean;
  sellerRank: SellerLevel | null;
  completedPurchases: number | null;
  buyerProgress: {
    rank: SellerLevel;
    nextRank: SellerLevel | null;
    progressPercent: number;
  } | null;
};

export type DemandTerms = {
  /** Absent values preserve the original ILS request contract. */
  currency?: "ILS" | "USD";
  bankTransferProvider?: "israeli_bank" | "wise";
  amount: string;
  price: string;
  network: SupportedNetwork;
  paymentMethod: "Bank Transfer" | "Cardless ATM Withdrawal" | "Face-to-Face (Meet in Person)";
  city: string;
};
export type DemandOffer = {
  id: string;
  sellerId: string;
  listingId: string;
  listingUpdatedAt: string;
  operationId: string;
  revision: number;
  price: string;
  state: "open" | "accepted" | "withdrawn" | "superseded";
  createdAt: string;
};
export type UsdtDemand = DemandTerms & {
  id: string;
  requesterId: string;
  operationId: string;
  createTerms?: DemandTerms;
  revision: number;
  state: "open" | "matched" | "cancelled" | "expired";
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  /** Notification delivery bookkeeping; independent of lifecycle decisions. */
  expiryNotifiedRevision?: number;
  purchaseRequestId?: string;
  acceptedOfferId?: string;
  offers: DemandOffer[];
  history: Array<{ action: string; actorId: string; at: string; revision: number; purchaseRequestId?: string; offerId?: string }>;
};
export type DemandView = DemandTerms & {
  settlement?: { usdtAmount: string; fiatAmount: string; pricePerUsdt: string; currency: string };
  id: string;
  requesterName: string;
  requester?: DemandPublicIdentity;
  isMine: boolean;
  revision: number;
  state: UsdtDemand["state"] | "paused" | "fulfilled" | "trade_cancelled";
  expiresAt: string;
  updatedAt: string;
  purchaseRequestId?: string;
  offers: Array<Pick<DemandOffer, "id" | "listingId" | "price" | "state" | "revision"> & {
    sellerName: string; isMine: boolean; available: boolean; createdAt?: string;
    matchBlockCode?: "PURCHASE_REQUEST_ALREADY_SUBMITTED" | "ACTIVE_TRADE_EXISTS";
    seller?: DemandPublicIdentity;
  }>;
};
export type DemandWorkspace = {
  wiseDraftEnabled?: boolean;
  wisePaymentsMode?: "draft" | "hosted";
  actorId: string;
  canRespond: boolean;
  reference: { price: string; minimum: string; maximum: string; quotedAt?: string; validUntil?: string } | null;
  requests: DemandView[];
  listings: Array<{ id: string; price: string; amount: string }>;
  nextCursor: string | null;
  buyerCapacity?: { used: number; maximum: number };
  publishing?: { nextAllowedAt: string | null; remaining: number; openRequestId?: string | null };
};
