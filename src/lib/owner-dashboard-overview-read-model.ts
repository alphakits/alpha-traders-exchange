import type { AlphaExchangeDb, AlphaExchangeUser, PurchaseRequest, TradeChatMessage } from "@/types/alpha-exchange";
import { isPublicOwnerIdentity } from "@/lib/public-account-identity";
import { normalizeRolesForUser } from "@/lib/roles";

/** The overview links to canonical Trade Room history instead of rendering chat media. */
export type OwnerDashboardOverviewPurchaseRequest = Omit<PurchaseRequest, "messages"> & {
  messages?: Omit<TradeChatMessage, "imageUrl" | "imageName" | "imageMimeType">[];
};

/** Enumerable provenance survives normalization and clones; this is never writable state. */
export type OwnerDashboardOverviewReadModel = AlphaExchangeDb & {
  readonly __ownerDashboardOverviewReadOnly: true;
};

export class OwnerDashboardOverviewAccessError extends Error {
  constructor() { super("Owner overview access required."); this.name = "OwnerDashboardOverviewAccessError"; }
}

export function requireOwnerDashboardOverviewUser(users: AlphaExchangeUser[], viewerUserId?: string) {
  const viewer = users.find(user => user.id === viewerUserId);
  const normalized = viewer ? { ...viewer, roles: normalizeRolesForUser({
    ...viewer, roles: Array.isArray(viewer.roles) ? viewer.roles : [],
  }) } : undefined;
  if (!isPublicOwnerIdentity(normalized)) throw new OwnerDashboardOverviewAccessError();
}

/** Preserve every other field, including message text/order and independent evidence objects. */
export function ownerDashboardOverviewPurchaseRequests(requests: PurchaseRequest[]): OwnerDashboardOverviewPurchaseRequest[] {
  return requests.map(request => ({
    ...request,
    ...(Array.isArray(request.messages) ? { messages: request.messages.map(message => {
      if (!message || typeof message !== "object" || Array.isArray(message)) return message;
      const projected = { ...message };
      delete projected.imageUrl;
      delete projected.imageName;
      delete projected.imageMimeType;
      return projected;
    }) } : {}),
  }));
}

export function markOwnerDashboardOverviewReadModel(db: AlphaExchangeDb): OwnerDashboardOverviewReadModel {
  delete (db as { __runtimeVersion?: number }).__runtimeVersion;
  Object.defineProperty(db, "__ownerDashboardOverviewReadOnly", {
    value: true, enumerable: true, configurable: false, writable: false,
  });
  return db as OwnerDashboardOverviewReadModel;
}
