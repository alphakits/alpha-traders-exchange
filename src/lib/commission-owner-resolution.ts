import type { AlphaExchangeDb, CommissionRecord } from "@/types/alpha-exchange";

export const OWNER_COMMISSION_RESOLUTION = "commission_owner_resolution_v1";
export type OwnerCommissionOutcome = "paid" | "waived";
export interface OwnerCommissionResolution {
  version: 1;
  id: string;
  operationId: string;
  actorUserId: string;
  commissionId: string;
  sellerId: string;
  amountMicros: number;
  feeCreatedAt: string;
  outcome: OwnerCommissionOutcome;
  reason: string;
  recordedAt: string;
  retiredCheckoutIds: string[];
  previousPayment: Record<string, unknown>;
}
export class OwnerCommissionValidationError extends Error {
  readonly code = "owner_command_validation";
  constructor(message: string) { super(message); this.name = "OwnerCommissionValidationError"; }
}
function reject(message: string): never { throw new OwnerCommissionValidationError(message); }
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function commissionIsResolved(record: Pick<CommissionRecord, "paymentStatus">) {
  return record.paymentStatus === "paid" || record.paymentStatus === "waived";
}
export function requireOwnerCommissionOperationId(value: unknown) {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    reject("A valid operation ID is required. Refresh and try again.");
  }
  return value.toLowerCase();
}
export function validOwnerCommissionResolution(snapshot: Pick<AlphaExchangeDb, "auditLogs">, record: CommissionRecord) {
  const resolution = record.ownerResolution;
  if (!resolution || resolution.version !== 1 || resolution.commissionId !== record.id
    || resolution.sellerId !== record.sellerId || resolution.amountMicros !== Math.round(record.commissionAmount * 1e6)
    || resolution.feeCreatedAt !== record.createdAt || record.paymentStatus !== resolution.outcome
    || (resolution.outcome === "paid" ? record.paymentVerificationStatus !== "verified" || record.paymentProvider !== "owner_manual"
      : record.paymentVerificationStatus !== undefined || record.paidAt !== undefined)
    || record.paymentSignature || record.paymentNetwork || record.recipientWalletAddress
    || object(record)?.paymentBatchSettlement) return false;
  return snapshot.auditLogs.some(entry => entry.id === resolution.id && entry.actorUserId === resolution.actorUserId
    && entry.targetUserId === record.sellerId && entry.createdAt === resolution.recordedAt
    && object(entry.newValue)?.kind === OWNER_COMMISSION_RESOLUTION
    && JSON.stringify(object(entry.newValue)?.resolution) === JSON.stringify(resolution));
}
export function checkoutRetiredByOwner(snapshot: Pick<AlphaExchangeDb, "commissionRecords" | "auditLogs">, checkoutId: string) {
  return snapshot.commissionRecords.some(record => Array.isArray(record.ownerResolution?.retiredCheckoutIds) && record.ownerResolution.retiredCheckoutIds.includes(checkoutId)
    && validOwnerCommissionResolution(snapshot, record));
}
const PAYMENT_FIELDS = ["paymentProvider", "paymentNetwork", "payerWalletAddress", "recipientWalletAddress", "paymentSignature",
  "paymentVerificationStatus", "paymentVerificationNotes", "paymentLastCheckedAt", "paymentSubmittedAt", "paymentBatchSettlement",
  "paymentVerifiedAt", "paidAt", "paymentConfirmationEmailPending"] as const;
export function applyOwnerCommissionResolution(snapshot: AlphaExchangeDb, input: {
  commissionId: string; actorUserId: string; operationId: string; outcome: OwnerCommissionOutcome; reason: string;
}, recordedAt: string) {
  const actor = snapshot.users.find(user => user.id === input.actorUserId);
  if (!actor || actor.disabled || !(actor.role === "owner" || actor.roles?.includes("owner"))) reject("Only the active owner can resolve a commission manually.");
  const operationId = requireOwnerCommissionOperationId(input.operationId);
  const reason = input.reason.trim();
  if (!reason || reason.length > 500) reject("A reason of 1 to 500 characters is required.");
  if (input.outcome !== "paid" && input.outcome !== "waived") reject("Invalid owner commission outcome.");
  const record = snapshot.commissionRecords.find(fee => fee.id === input.commissionId);
  if (!record) reject("Commission record not found.");
  const id = `${input.actorUserId}:owner-commission:${operationId}`;
  const existing = snapshot.auditLogs.find(entry => entry.id === id);
  if (existing || record.ownerResolution) {
    const resolution = record.ownerResolution;
    if (!resolution || resolution.id !== id || resolution.reason !== reason || resolution.outcome !== input.outcome
      || !validOwnerCommissionResolution(snapshot, record)) reject("This operation or commission has already been resolved. Refresh to review the saved decision.");
    return { commission: record, resolution, changed: false };
  }
  if (commissionIsResolved(record) || record.paymentVerificationStatus === "verified" || object(record)?.paymentBatchSettlement) {
    reject("A settled commission cannot be overwritten by a manual decision.");
  }
  if (!["pending", "overdue"].includes(record.paymentStatus)) reject("This commission cannot be resolved in its current state.");
  const amountMicros = Math.round(record.commissionAmount * 1e6);
  if (!Number.isSafeInteger(amountMicros) || amountMicros <= 0 || !Number.isFinite(Date.parse(recordedAt))) reject("Invalid commission identity.");
  const retiredCheckoutIds = snapshot.auditLogs.flatMap(entry => {
    const value = object(entry.newValue), checkout = object(value?.checkout);
    if (value?.kind !== "commission_checkout_issued_v1" || !checkout || !Array.isArray(checkout.commissions)
      || checkout.sellerId !== record.sellerId || typeof checkout.id !== "string" || entry.id !== `${checkout.id}:issued`) return [];
    return checkout.commissions.some(member => object(member)?.id === record.id) ? [checkout.id] : [];
  }).sort();
  const previousPayment: Record<string, unknown> = {};
  const writable = record as unknown as Record<string, unknown>;
  for (const key of PAYMENT_FIELDS) {
    if (writable[key] !== undefined) previousPayment[key] = structuredClone(writable[key]);
  }
  const resolution: OwnerCommissionResolution = { version: 1, id, operationId, actorUserId: input.actorUserId,
    commissionId: record.id, sellerId: record.sellerId, amountMicros, feeCreatedAt: record.createdAt,
    outcome: input.outcome, reason, recordedAt, retiredCheckoutIds, previousPayment };
  for (const key of PAYMENT_FIELDS) delete writable[key];
  record.ownerResolution = resolution;
  record.paymentStatus = input.outcome;
  record.paymentVerificationNotes = reason;
  record.paymentLastCheckedAt = recordedAt;
  record.updatedAt = recordedAt;
  if (input.outcome === "paid") {
    record.paymentProvider = "owner_manual";
    record.paymentVerificationStatus = "verified";
    record.paidAt = recordedAt;
  }
  snapshot.auditLogs.unshift({ id, actorUserId: input.actorUserId, targetUserId: record.sellerId,
    action: input.outcome === "paid" ? "commission_paid" : "commission_recorded",
    details: input.outcome === "paid" ? "Commission manually marked paid by the owner." : "Commission waived by the owner; no payment received.",
    reason, createdAt: recordedAt, newValue: { kind: OWNER_COMMISSION_RESOLUTION, resolution } });
  return { commission: record, resolution, changed: true };
}
