import type { AlphaExchangeDb, AuditLogEntry, OwnerOfflineTradeRecognition } from "@/types/alpha-exchange";
import { canonicalizeTradeAmount } from "@/lib/trade-amount";
import { historicalReconciliationHash, isOwnerAttestedHistoricalCompletion } from "@/lib/historical-trade-reconciliation";
import { getSnapshotIdentityUsers, preserveSnapshotIdentityDirectory } from "@/lib/alpha-exchange-identity-directory";
import { hasRole } from "@/lib/roles";

export const OFFLINE_TRADE_RECOGNITION_KIND = "owner_offline_trade_recognition_v1" as const;
export interface OwnerOfflineTradeRecognitionInput {
  operationId: string; actorUserId: string; sellerId: string; buyerId: string;
  usdtAmount: string; commissionId: string; offlineCompletionConfirmed: true;
}
type RecognitionSnapshot = Pick<AlphaExchangeDb, "users" | "auditLogs" | "commissionRecords" | "purchaseRequests">;
const proofKeys = ["version", "kind", "source", "operationId", "inputFingerprint", "recordedAt", "recordedByUserId",
  "sellerId", "buyerId", "usdtAmount", "commissionId", "offlineCompletionConfirmed"].sort();
function fail(message: string): never { throw new Error(`Offline trade recognition: ${message}`); }
const exactId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.trim() === value;
const canonicalTime = (value: unknown): value is string => typeof value === "string"
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
function normalized(input: OwnerOfflineTradeRecognitionInput): OwnerOfflineTradeRecognitionInput {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,119}$/.test(input.operationId ?? "")) fail("a stable operation ID is required.");
  if (![input.actorUserId, input.sellerId, input.buyerId, input.commissionId].every(exactId)
    || input.sellerId === input.buyerId || input.actorUserId === input.sellerId || input.actorUserId === input.buyerId) {
    fail("distinct exact owner, seller and buyer identities are required.");
  }
  if (input.offlineCompletionConfirmed !== true) fail("explicit owner confirmation of offline completion is required.");
  if (typeof input.usdtAmount !== "string" || canonicalizeTradeAmount(input.usdtAmount) !== input.usdtAmount) {
    fail("an exact positive six-decimal USDT amount is required.");
  }
  return { operationId: input.operationId, actorUserId: input.actorUserId, sellerId: input.sellerId,
    buyerId: input.buyerId, usdtAmount: input.usdtAmount, commissionId: input.commissionId, offlineCompletionConfirmed: true };
}
export function offlineRecognitionAuditId(operationId: string) {
  return `offline-trade-recognition-${historicalReconciliationHash(operationId).slice(0, 32)}`;
}
function completed(request: AlphaExchangeDb["purchaseRequests"][number]) {
  return request.status === "completed" || Boolean(request.completedAt && Number.isFinite(Date.parse(request.completedAt)))
    || isOwnerAttestedHistoricalCompletion(request);
}
function validateProof(db: RecognitionSnapshot, audit: AuditLogEntry): OwnerOfflineTradeRecognition | null {
  const raw = audit.newValue;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const proof = raw as OwnerOfflineTradeRecognition;
  if (Object.keys(raw).sort().join("|") !== proofKeys.join("|")
    || proof.kind !== OFFLINE_TRADE_RECOGNITION_KIND || proof.version !== 1 || proof.source !== "owner_attestation"
    || !canonicalTime(proof.recordedAt) || audit.createdAt !== proof.recordedAt
    || audit.action !== "admin_override" || audit.actorUserId !== proof.recordedByUserId
    || audit.targetUserId !== proof.sellerId || audit.purchaseRequestId || audit.listingId) return null;
  let input: OwnerOfflineTradeRecognitionInput;
  try { input = normalized({ ...proof, actorUserId: proof.recordedByUserId }); } catch { return null; }
  if (audit.id !== offlineRecognitionAuditId(input.operationId)
    || proof.inputFingerprint !== historicalReconciliationHash(input)) return null;
  // This is read-only proof projection. Writes require the full enabled owner row below.
  const identities = getSnapshotIdentityUsers(db);
  const actor = identities.find(user => user.id === input.actorUserId);
  if (!actor || (actor.role !== "owner" && !actor.roles?.includes("owner"))
    || !identities.some(user => user.id === input.sellerId) || !identities.some(user => user.id === input.buyerId)) return null;
  const fee = db.commissionRecords.find(record => record.id === proof.commissionId);
  if (!fee || fee.sellerId !== proof.sellerId || fee.issuedByUserId !== proof.recordedByUserId) return null;
  // If an actual completion later adopts this same fee, its ordinary history owns the volume.
  // Never count an attestation and its linked execution twice.
  if (fee.purchaseRequestId) {
    const request = db.purchaseRequests.find(row => row.id === fee.purchaseRequestId);
    if (!request || request.sellerId !== proof.sellerId || request.buyerId !== proof.buyerId
      || canonicalizeTradeAmount(request.usdtAmount) !== proof.usdtAmount || completed(request)) return null;
  } else if (fee.source !== "admin_manual" || fee.listingId || fee.buyerId) return null;
  return proof;
}

/** Only canonical, independently attributed, unique proofs affect participant metrics. */
export function validatedOfflineTradeRecognitions(db: RecognitionSnapshot): OwnerOfflineTradeRecognition[] {
  const candidates = new Map<string, { audit: AuditLogEntry; proof: OwnerOfflineTradeRecognition }>();
  const conflicted = new Set<string>();
  for (const audit of db.auditLogs ?? []) {
    const proof = validateProof(db, audit);
    if (!proof) continue;
    const prior = candidates.get(audit.id);
    if (prior && historicalReconciliationHash(prior.audit) !== historicalReconciliationHash(audit)) conflicted.add(audit.id);
    else candidates.set(audit.id, { audit, proof });
  }
  const byOperation = new Map<string, Set<string>>();
  const byCommission = new Map<string, Set<string>>();
  for (const [id, { proof }] of candidates) {
    for (const [map, key] of [[byOperation, proof.operationId], [byCommission, proof.commissionId]] as const) {
      const ids = map.get(key) ?? new Set<string>(); ids.add(id); map.set(key, ids);
    }
  }
  return [...candidates].filter(([id, { proof }]) => !conflicted.has(id)
    && byOperation.get(proof.operationId)!.size === 1 && byCommission.get(proof.commissionId)!.size === 1)
    .map(([, { proof }]) => proof);
}

/** Pure reviewed preparation: one audit only; no trade, fee, message, or synthetic review is created. */
export function prepareOwnerOfflineTradeRecognition(db: AlphaExchangeDb, raw: OwnerOfflineTradeRecognitionInput, recordedAt: string) {
  const input = normalized(raw);
  if (!canonicalTime(recordedAt)) fail("an exact recording timestamp is required.");
  const owner = db.users.find(user => user.id === input.actorUserId);
  if (!owner || owner.disabled || !hasRole(owner, "owner")) fail("an enabled owner is required.");
  if (![input.sellerId, input.buyerId].every(id => db.users.some(user => user.id === id && !user.disabled))) {
    fail("both active participants must exist.");
  }
  const fee = db.commissionRecords.find(record => record.id === input.commissionId);
  if (!fee || fee.sellerId !== input.sellerId || fee.source !== "admin_manual"
    || fee.issuedByUserId !== input.actorUserId || fee.purchaseRequestId || fee.listingId || fee.buyerId) {
    fail("the exact owner-issued standalone seller fee is required.");
  }
  const auditId = offlineRecognitionAuditId(input.operationId);
  const fingerprint = historicalReconciliationHash(input);
  const prior = db.auditLogs.find(audit => audit.id === auditId);
  if (prior) {
    const proof = validateProof(db, prior);
    if (!proof || proof.inputFingerprint !== fingerprint
      || !validatedOfflineTradeRecognitions(db).some(item => item.operationId === input.operationId)) fail("operation reuse conflicts with its original proof.");
    return { snapshot: db, changed: false, audit: prior, proof };
  }
  if (db.auditLogs.some(audit => {
    const value = audit.newValue as Partial<OwnerOfflineTradeRecognition> | undefined;
    return value?.kind === OFFLINE_TRADE_RECOGNITION_KIND
      && (value.operationId === input.operationId || value.commissionId === input.commissionId);
  }) || db.purchaseRequests.some(request => request.historicalCompletion?.operationId === input.operationId
    || request.buyerVolumeCredit?.operationId === input.operationId)) fail("this operation or commission already has recognition.");
  const proof: OwnerOfflineTradeRecognition = { version: 1, kind: OFFLINE_TRADE_RECOGNITION_KIND, source: "owner_attestation",
    operationId: input.operationId, inputFingerprint: fingerprint, recordedAt, recordedByUserId: input.actorUserId,
    sellerId: input.sellerId, buyerId: input.buyerId, usdtAmount: input.usdtAmount,
    commissionId: input.commissionId, offlineCompletionConfirmed: true };
  const audit: AuditLogEntry = { id: auditId, action: "admin_override", actorUserId: input.actorUserId,
    targetUserId: input.sellerId, createdAt: recordedAt,
    details: "Owner recorded completed offline trade volume for both participants. Execution time, quote and network were not recorded.",
    reason: "Owner-confirmed offline completion during a platform outage.", newValue: proof };
  const snapshot = structuredClone(db);
  preserveSnapshotIdentityDirectory(db, snapshot);
  snapshot.auditLogs = [audit, ...snapshot.auditLogs];
  return { snapshot, changed: true, audit, proof };
}
