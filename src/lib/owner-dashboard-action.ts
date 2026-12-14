import { classifyOwnerCommandFailure } from "./owner-account-command";
import { beginOwnerPendingOperation, finishOwnerPendingOperation, readOwnerPendingOperations, type OwnerPendingOperation } from "./owner-pending-operation";

export type OwnerDashboardRequest = { path: string; init: RequestInit };
export const prepareOwnerDashboardAction = (path: string, init: RequestInit): OwnerDashboardRequest => ({ path, init });
export type OwnerDashboardActionResult = {
  outcome: "saved" | "unknown" | "rejected" | "blocked";
  operation?: OwnerPendingOperation;
  payload?: Record<string, unknown>;
  code?: "action_in_progress" | "recovery_unavailable" | "invalid_timeout";
};
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
type RecoveryPlan = {
  version: 1;
  path: string;
  method: string;
  fields: Record<string, string | boolean | number>;
};
const activeOperations = new Set<string>();
export const isOwnerDashboardActionInFlight = (id: string) => activeOperations.has(id);

function requestFields(request: OwnerDashboardRequest): Record<string, unknown> {
  try {
    const body: unknown = typeof request.init.body === "string" ? JSON.parse(request.init.body) : null;
    return object(body) ? body : {};
  } catch { return {}; }
}
/** Resource-scoped protection; a failed action cannot lock unrelated dashboard tabs. */
export function ownerDashboardActionTarget(request: OwnerDashboardRequest): string {
  const path = request.path.replace(/\/(approve|reject|approval-email|reverify|purge-smoke-test)$/, "");
  const sellerId = request.path === "/api/alpha-exchange/admin/commissions" ? requestFields(request).sellerId : null;
  return `dashboard:${path}${typeof sellerId === "string" ? `:${sellerId}` : ""}`;
}
function recoveryPlan(request: OwnerDashboardRequest): RecoveryPlan {
  const body = requestFields(request);
  const fields: RecoveryPlan["fields"] = {};
  // Reasons, notification text, email addresses and credentials never enter browser recovery storage.
  for (const key of ["action", "status", "availabilityStatus", "paymentStatus", "paymentVerificationStatus", "isActive", "sellerId", "commissionAmount", "hide", "decision", "feeAmount"]) {
    const value = body[key];
    if (typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) fields[key] = value;
  }
  return { version: 1, path: request.path, method: request.init.method ?? "POST", fields };
}
export function ownerDashboardRequestForOperation(operation: OwnerPendingOperation): OwnerDashboardRequest | null {
  if (operation.command !== "dashboard_action" || !operation.value) return null;
  try {
    const plan: unknown = JSON.parse(operation.value);
    if (!object(plan) || plan.version !== 1 || typeof plan.path !== "string"
      || !/^\/api\/alpha-exchange\/admin\//.test(plan.path) || !["POST", "PATCH", "DELETE"].includes(String(plan.method))
      || !object(plan.fields) || !Object.values(plan.fields).every(value => typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)))) return null;
    return { path: plan.path, init: { method: String(plan.method), body: JSON.stringify(plan.fields) } };
  } catch { return null; }
}

/** Only operations with a precise desired-state predicate receive continuing background reads. */
export function canRecoverOwnerDashboardOperation(operation: OwnerPendingOperation): boolean {
  const request = ownerDashboardRequestForOperation(operation);
  if (!request) return false;
  const fields = requestFields(request), path = request.path;
  if (path === "/api/alpha-exchange/admin/commissions") return request.init.method === "POST" && typeof fields.sellerId === "string";
  if (/\/commissions\/[^/]+$/.test(path)) return typeof fields.paymentStatus === "string";
  if (/\/listings\/[^/]+$/.test(path)) return ["approve", "reject", "request_changes", "close", "force_close"].includes(String(fields.action));
  if (/\/sellers\/[^/]+\/profile-state$/.test(path)) return typeof fields.availabilityStatus === "string";
  if (/\/seller-applications\/[^/]+\/(approve|reject)$/.test(path)) return true;
  if (/\/private-beta\/feedback\/[^/]+$/.test(path)) return typeof fields.status === "string";
  if (/\/private-beta\/announcements\/[^/]+$/.test(path)) return typeof fields.isActive === "boolean";
  if (/\/reviews\/[^/]+\/moderate$/.test(path)) return typeof fields.hide === "boolean";
  return false;
}

/** Validate the actual route's acknowledgment, never just HTTP 200 or an arbitrary JSON body. */
export function acknowledgesOwnerDashboardAction(request: OwnerDashboardRequest, payload: unknown): payload is Record<string, unknown> {
  if (!object(payload) || payload.error) return false;
  const path = request.path;
  if (/\/commissions\/[^/]+\/reverify$/.test(path)) return typeof payload.success === "boolean" && typeof payload.notes === "string";
  if (/\/notifications\/broadcast$/.test(path)) return payload.success === true;
  if (/\/approval-email$/.test(path)) return payload.status === "accepted_for_delivery";
  if (/\/(force-expire|recalculate-all|purge-smoke-test)$/.test(path) || request.init.method === "DELETE") return payload.success === true;
  if (/\/recovery-wallet$/.test(path)) return object(payload.config) && typeof payload.config.walletAddress === "string";
  const enforcementSeller = path.match(/\/sellers\/([^/]+)\/enforcement$/)?.[1];
  if (enforcementSeller) {
    const state = payload.enforcement, fields = requestFields(request);
    if (!object(state) || typeof state.restricted !== "boolean" || (state.blockReason !== null && typeof state.blockReason !== "string")
      || !Array.isArray(state.recentAuditEntries) || !state.recentAuditEntries.every(row => object(row) && typeof row.id === "string" && typeof row.action === "string" && typeof row.createdAt === "string")
      || typeof state.totalCases !== "number" || !Number.isFinite(state.totalCases)
      || (state.activeRecord !== undefined && state.activeRecord !== null && (!object(state.activeRecord) || typeof state.activeRecord.feeAmount !== "number" || !Number.isFinite(state.activeRecord.feeAmount) || typeof state.activeRecord.feeCurrency !== "string"))
      || !object(state.latestRecord)
      || state.latestRecord.sellerId !== decodeURIComponent(enforcementSeller)) return false;
    const expected = fields.action === "issue_fee" ? "active"
      : fields.action === "mark_paid" || fields.action === "confirm_payment" ? "resolved_paid"
      : fields.action === "remove_restriction" ? "resolved_removed" : fields.action === "revoke_seller" ? "revoked" : null;
    if (fields.action === "appeal_decision") return state.latestRecord.appealStatus === fields.decision;
    return expected !== null && state.latestRecord.status === expected && (expected !== "active" || (state.restricted && typeof fields.feeAmount === "number" && state.latestRecord.feeAmount === fields.feeAmount));
  }
  const reviewId = path.match(/\/reviews\/([^/]+)\/moderate$/)?.[1];
  if (reviewId) {
    const review = payload.review, hide = requestFields(request).hide;
    return object(review) && review.id === decodeURIComponent(reviewId) && typeof hide === "boolean" && review.hidden === hide;
  }
  const routes = [
    { pattern: /\/sellers\/([^/]+)\/profile-state$/, key: "seller" },
    { pattern: /\/seller-applications\/([^/]+)\/(approve|reject)$/, key: "application" },
    { pattern: /\/listings\/([^/]+)$/, key: "listing" },
    { pattern: /\/commissions(?:\/([^/]+))?$/, key: "commission" },
    { pattern: /\/private-beta\/invites(?:\/([^/]+))?$/, key: "invite" },
    { pattern: /\/private-beta\/feedback\/([^/]+)$/, key: "feedback" },
    { pattern: /\/private-beta\/announcements(?:\/([^/]+))?$/, key: "announcement" },
  ];
  for (const { pattern, key } of routes) {
    const match = path.match(pattern);
    if (!match) continue;
    const entity = payload[key];
    if (!object(entity) || typeof entity.id !== "string" || !entity.id.length || (match[1] && entity.id !== decodeURIComponent(match[1]))) return false;
    if (key === "listing") {
      const action = requestFields(request).action;
      if (action === "approve" && (entity.status !== "active" || entity.approvalStatus !== "approved")) return false;
      if (action === "reject" && (entity.status !== "draft" || entity.approvalStatus !== "rejected")) return false;
      if (action === "request_changes" && (entity.status !== "draft" || entity.approvalStatus !== "changes_requested")) return false;
    }
    if (key === "commission" && match[1]) {
      const fields = requestFields(request);
      if (typeof fields.paymentStatus === "string" && entity.paymentStatus !== fields.paymentStatus) return false;
      if (typeof fields.paymentVerificationStatus === "string" && entity.paymentVerificationStatus !== fields.paymentVerificationStatus) return false;
    }
    return true;
  }
  return false;
}

function rows(snapshot: Record<string, unknown>, collection: string): Record<string, unknown>[] | null {
  const value = collection.startsWith("privateBeta.")
    ? object(snapshot.privateBeta) ? snapshot.privateBeta[collection.slice(12)] : null
    : snapshot[collection];
  return Array.isArray(value) && value.every(object) ? value : null;
}
/** Read-only reconciliation. A match proves the requested state, never a new permission or a reason to replay. */
export function recoverOwnerDashboardOperation(operation: OwnerPendingOperation, snapshot: unknown): Record<string, unknown> | null {
  if (operation.command !== "dashboard_action" || !object(snapshot) || activeOperations.has(operation.id)) return null;
  const request = ownerDashboardRequestForOperation(operation);
  const fields = request ? requestFields(request) : {};
  // This is a server-persisted idempotency identity, not an amount/name heuristic.
  const issued = rows(snapshot, "commissionRecords")?.find(row => row.source === "admin_manual"
    && row.issueOperationId === operation.id && (!fields.sellerId || row.sellerId === fields.sellerId));
  if (issued) return { commission: issued };
  if (!request) return null;
  const path = request.path;
  let collection = "", key = "", id = "";
  let expected: Record<string, unknown> = {};
  const match = (pattern: RegExp) => path.match(pattern)?.[1];
  const commissionId = match(/\/commissions\/([^/]+)$/);
  const listingId = match(/\/listings\/([^/]+)$/);
  const sellerId = match(/\/sellers\/([^/]+)\/profile-state$/);
  const application = path.match(/\/seller-applications\/([^/]+)\/(approve|reject)$/);
  const feedbackId = match(/\/private-beta\/feedback\/([^/]+)$/);
  const announcementId = match(/\/private-beta\/announcements\/([^/]+)$/);
  const reviewId = match(/\/reviews\/([^/]+)\/moderate$/);
  if (commissionId && typeof fields.paymentStatus === "string") {
    collection = "commissionRecords"; key = "commission"; id = commissionId;
    expected = { paymentStatus: fields.paymentStatus, ...(typeof fields.paymentVerificationStatus === "string" ? { paymentVerificationStatus: fields.paymentVerificationStatus } : {}) };
  } else if (listingId) {
    collection = "listings"; key = "listing"; id = listingId;
    if (fields.action === "approve") expected = { status: "active", approvalStatus: "approved" };
    else if (fields.action === "reject" || fields.action === "request_changes") expected = { status: "draft", approvalStatus: fields.action === "reject" ? "rejected" : "changes_requested" };
    else if (fields.action === "close" || fields.action === "force_close") expected = { status: "closed" };
  } else if (sellerId && typeof fields.availabilityStatus === "string") {
    collection = "approvedSellers"; key = "seller"; id = sellerId; expected = { availabilityStatus: fields.availabilityStatus };
  } else if (application) {
    collection = "applications"; key = "application"; id = application[1]; expected = { status: application[2] === "approve" ? "approved" : "rejected" };
  } else if (feedbackId && typeof fields.status === "string") {
    collection = "privateBeta.feedback"; key = "feedback"; id = feedbackId; expected = { status: fields.status };
  } else if (announcementId && typeof fields.isActive === "boolean") {
    collection = "privateBeta.announcements"; key = "announcement"; id = announcementId; expected = { isActive: fields.isActive };
  }
  if (reviewId && typeof fields.hide === "boolean") {
    collection = "sellerReviews"; key = "review"; id = reviewId; expected = { hidden: fields.hide };
  }
  if (!collection) return null;
  const records = rows(snapshot, collection);
  if (!records) return null;
  const record = records.find(row => row.id === decodeURIComponent(id));
  if (!record || !Object.keys(expected).length || !Object.entries(expected).every(([field, value]) => record[field] === value)) return null;
  return { [key]: record };
}
export function reconcileOwnerDashboardOperations(snapshot: unknown): void {
  if (!object(snapshot)) return;
  for (const operation of readOwnerPendingOperations()) {
    if (operation.command !== "dashboard_action" || activeOperations.has(operation.id)) continue;
    if (operation.outcome === "saved" || recoverOwnerDashboardOperation(operation, snapshot)) finishOwnerPendingOperation(operation.id, "clear");
  }
}

/** Apply only canonical response fields; a failing surrounding refresh cannot undo a confirmed action. */
export function applyOwnerDashboardActionPayload<T extends object>(snapshot: T, request: OwnerDashboardRequest, payload: Record<string, unknown>): T {
  const next = { ...snapshot } as Record<string, unknown>;
  const mappings: Array<[string, string]> = [["commission", "commissionRecords"], ["listing", "listings"], ["seller", "approvedSellers"], ["application", "applications"], ["review", "sellerReviews"]];
  for (const [key, collection] of mappings) {
    const entity = payload[key], existing = next[collection];
    if (!object(entity) || typeof entity.id !== "string" || !Array.isArray(existing)) continue;
    next[collection] = existing.some(row => object(row) && row.id === entity.id)
      ? existing.map(row => object(row) && row.id === entity.id ? { ...row, ...entity } : row) : [...existing, entity];
  }
  if (object(next.privateBeta)) {
    const beta = { ...next.privateBeta };
    for (const [key, collection] of [["invite", "inviteCodes"], ["feedback", "feedback"], ["announcement", "announcements"]]) {
      const entity = payload[key], existing = beta[collection];
      if (!object(entity) || typeof entity.id !== "string" || !Array.isArray(existing)) continue;
      beta[collection] = existing.some(row => object(row) && row.id === entity.id)
        ? existing.map(row => object(row) && row.id === entity.id ? { ...row, ...entity } : row) : [...existing, entity];
    }
    next.privateBeta = beta;
  }
  const deleted = request.init.method === "DELETE" && payload.success === true ? request.path.match(/\/listings\/([^/]+)$/)?.[1] : null;
  if (deleted && Array.isArray(next.listings)) next.listings = next.listings.filter(row => !object(row) || row.id !== decodeURIComponent(deleted));
  if (/\/recovery-wallet$/.test(request.path) && object(payload.config) && object(next.complianceSettings)) {
    next.complianceSettings = { ...next.complianceSettings, recoveryWallet: payload.config };
  }
  return next as T;
}

/** Persist before a lazy single attempt; ambiguous outcomes survive navigation and are never replayed. */
export async function executeOwnerDashboardAction(request: OwnerDashboardRequest, fetcher = globalThis.fetch, timeoutMs = 20_000): Promise<OwnerDashboardActionResult> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return { outcome: "blocked", code: "invalid_timeout" };
  let operation: OwnerPendingOperation;
  try {
    const targetId = ownerDashboardActionTarget(request);
    const existing = readOwnerPendingOperations().find(row => row.targetId === targetId);
    if (existing) return { outcome: "blocked", code: "action_in_progress", operation: existing };
    operation = beginOwnerPendingOperation({ targetId, command: "dashboard_action", value: JSON.stringify(recoveryPlan(request)) });
  } catch { return { outcome: "blocked", code: "recovery_unavailable" }; }
  activeOperations.add(operation.id);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new Error("timeout")); controller.abort(); }, timeoutMs);
    });
    const response = await Promise.race([(async () => {
      const init = { ...request.init };
      if ((request.path === "/api/alpha-exchange/admin/commissions" && init.method === "POST")
        || (/^\/api\/alpha-exchange\/admin\/commissions\/[^/]+$/.test(request.path) && init.method === "PATCH")) {
        const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
        if (!object(body)) throw new Error("Invalid manual commission request");
        init.body = JSON.stringify({ ...body, clientOperationId: operation.id });
      }
      const result = await fetcher(request.path, { ...init, credentials: "same-origin", cache: "no-store", signal: controller.signal });
      if ([401, 403, 429].includes(result.status)) return { ok: false, status: result.status, payload: null };
      const payload: unknown = await result.json();
      return { ok: result.ok, status: result.status, payload };
    })(), deadline]);
    const receipt = object(response.payload) ? response.payload.commandReceipt : undefined;
    const receiptMatches = receipt === undefined || (object(receipt) && receipt.operationId === operation.id
      && receipt.outcome === "applied" && receipt.mutationApplied === true);
    const outcome = response.ok
      ? acknowledgesOwnerDashboardAction(request, response.payload) && receiptMatches ? "saved" : "unknown"
      : classifyOwnerCommandFailure(response.status, response.payload).outcome;
    // The canonical mutation receipt is sufficient. A later unrelated read is not another approval step.
    try { finishOwnerPendingOperation(operation.id, outcome === "unknown" ? "unknown" : "clear"); }
    catch { /* Keep the original protective marker if storage becomes unavailable after the write. */ }
    return { outcome, operation, ...(object(response.payload) ? { payload: response.payload } : {}) };
  } catch {
    try { finishOwnerPendingOperation(operation.id, "unknown"); } catch { /* Original pending marker remains protective. */ }
    return { outcome: "unknown", operation };
  } finally {
    activeOperations.delete(operation.id);
    if (timer !== undefined) clearTimeout(timer);
  }
}
