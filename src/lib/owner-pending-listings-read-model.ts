import type { AlphaExchangeDb, MarketplaceListing, PurchaseRequest } from "@/types/alpha-exchange";

/**
 * Detached inputs for the pending approval view. Chat media and unrelated
 * collections are intentionally absent; this is never a mutation snapshot.
 * The enumerable marker survives normalization, object spread and JSON clones.
 */
export type OwnerPendingListingsReadModel = AlphaExchangeDb & {
  readonly __ownerPendingListingsReadOnly: true;
};

export type WritableExchangeSnapshot = AlphaExchangeDb & {
  __ownerPendingListingsReadOnly?: never;
  __ownerDashboardOverviewReadOnly?: never;
};

export function markOwnerPendingListingsReadModel(db: AlphaExchangeDb): OwnerPendingListingsReadModel {
  Object.defineProperty(db, "__ownerPendingListingsReadOnly", {
    value: true, enumerable: true, configurable: false, writable: false,
  });
  return db as OwnerPendingListingsReadModel;
}

export function assertWritableExchangeSnapshot(db: AlphaExchangeDb) {
  if ("__ownerDashboardOverviewReadOnly" in db) {
    throw new Error("Owner overview read models cannot be saved as canonical snapshots.");
  }
  if ("__ownerPendingListingsReadOnly" in db) {
    throw new Error("Pending-listings read models cannot be saved as canonical snapshots.");
  }
}

/** Both the web queue and mobile overview consume only these history fields. */
export type OwnerPendingListingRequestSummary = Pick<PurchaseRequest, "id" | "sellerId" | "status">;

export type OwnerPendingListingsDashboardData = {
  pendingListings: MarketplaceListing[];
  allListings: MarketplaceListing[];
  purchaseRequests: OwnerPendingListingRequestSummary[];
};
