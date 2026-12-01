import { runClientRequest } from "@/lib/client-request-deadline";
import { isKnownTradeRoomStatus, matchesTradeRoomFinancialTerms } from "@/lib/smart-trade-guidance";
import type { PurchaseRequest, SellerReviewRecord } from "@/types/alpha-exchange";

export type WorkspaceTradeMutationResult<T> =
  | { kind: "confirmed"; value: T; reconciled: boolean }
  | { kind: "rejected"; status: number; error?: string }
  | { kind: "unconfirmed" | "cancelled" | "preparation_failed" };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

/** One write, with a deadline covering preparation, response headers and JSON.
 * An ambiguous outcome is reconciled by a separate read, never by repeating it.
 * The caller owns the account epoch and aborts the controller on account change.
 */
export async function runWorkspaceTradeMutation<T>(input: {
  actorId: string;
  controller: AbortController;
  path: string;
  method: "POST" | "PATCH";
  timeoutMs?: number;
  body: (signal: AbortSignal) => Promise<Record<string, unknown>> | Record<string, unknown>;
  isCurrent: () => boolean;
  confirm: (payload: unknown) => T | null;
  reconcile: () => Promise<T | null>;
}): Promise<WorkspaceTradeMutationResult<T>> {
  let writeStarted = false;
  let rejectedStatus: number | undefined;
  try {
    const outcome = await runClientRequest(input.controller, input.timeoutMs ?? 15_000, async signal => {
      const body = await input.body(signal);
      if (!input.isCurrent() || signal.aborted) return { kind: "cancelled" } as const;
      writeStarted = true;
      const response = await fetch(input.path, {
        method: input.method,
        headers: { "Content-Type": "application/json", "X-Alpha-Expected-User-Id": input.actorId },
        body: JSON.stringify(body),
        signal,
      });
      // Even if an authentication/validation error body is malformed or stalls,
      // do not reconcile that rejected operation under a possibly changed cookie.
      if (!response.ok && response.status < 500) rejectedStatus = response.status;
      const payload: unknown = await response.json();
      if (!input.isCurrent()) return { kind: "cancelled" } as const;
      if (!response.ok && response.status < 500) {
        const error = record(payload)?.error;
        return { kind: "rejected", status: response.status,
          error: typeof error === "string" ? error : undefined } as const;
      }
      const value = response.ok ? input.confirm(payload) : null;
      return value ? { kind: "confirmed", value, reconciled: false } as const
        : { kind: "unconfirmed" } as const;
    });
    if (outcome.kind !== "unconfirmed") return outcome;
  } catch {
    if (!input.isCurrent()) return { kind: "cancelled" };
    if (rejectedStatus !== undefined) return { kind: "rejected", status: rejectedStatus };
    if (!writeStarted) return { kind: "preparation_failed" };
  }
  if (!input.isCurrent()) return { kind: "cancelled" };
  try {
    const value = await input.reconcile();
    if (!input.isCurrent()) return { kind: "cancelled" };
    if (value) return { kind: "confirmed", value, reconciled: true };
  } catch {
    // A failed read cannot establish whether the preceding write committed.
  }
  return { kind: input.isCurrent() ? "unconfirmed" : "cancelled" };
}

export function workspaceRequestReceipt(payload: unknown): PurchaseRequest | undefined {
  const request = record(record(payload)?.request);
  return request ? request as unknown as PurchaseRequest : undefined;
}

export function matchesWorkspaceTrade(current: PurchaseRequest, received: PurchaseRequest | undefined): received is PurchaseRequest {
  return Boolean(received && received.id === current.id && received.listingId === current.listingId
    && received.buyerId === current.buyerId && received.sellerId === current.sellerId
    && (!current.tradeId || received.tradeId === current.tradeId)
    && isKnownTradeRoomStatus(received.status) && matchesTradeRoomFinancialTerms(current, received));
}

function validDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function matchesReviewRecord(current: PurchaseRequest, value: unknown): value is SellerReviewRecord {
  const review = record(value);
  return Boolean(review && review.id === `review-${current.id}`
    && review.tradeId === (current.tradeId ?? current.id)
    && review.buyerId === current.buyerId && review.sellerId === current.sellerId
    && review.tradeAmount === current.usdtAmount && review.network === current.network
    && validDate(review.createdAt) && validDate(review.updatedAt));
}

/** The buyer-review route returns a SellerReviewRecord, not a trade snapshot. */
export function confirmedWorkspaceBuyerReview(current: PurchaseRequest, payload: unknown,
  expected: { actorId: string; rating: number; comment: string }): PurchaseRequest | null {
  const review = record(payload)?.review;
  if (expected.actorId !== current.buyerId || !matchesReviewRecord(current, review)
    || review.rating !== expected.rating || review.comment !== expected.comment) return null;
  return { ...current, updatedAt: review.updatedAt, buyerReview: {
    reviewerUserId: expected.actorId, rating: review.rating, comment: review.comment,
    createdAt: review.createdAt, hidden: review.hidden === true,
  } };
}

export function confirmsWorkspaceBuyerReviewRead(current: PurchaseRequest, received: PurchaseRequest | undefined,
  expected: { actorId: string; rating: number; comment: string }): received is PurchaseRequest {
  const review = received?.buyerReview;
  return matchesWorkspaceTrade(current, received) && expected.actorId === current.buyerId
    && review?.reviewerUserId === expected.actorId && review.rating === expected.rating
    && review.comment === expected.comment && validDate(review.createdAt);
}

/** The legacy response route calls its SellerReviewRecord `request`. Preserve
 * that wire contract while validating the review and reply, not HTTP 200 alone.
 */
export function confirmedWorkspaceSellerResponse(current: PurchaseRequest, payload: unknown,
  expected: { actorId: string; message: string }): PurchaseRequest | null {
  const review = record(payload)?.request;
  if (expected.actorId !== current.sellerId || !matchesReviewRecord(current, review)
    || review.sellerReply !== expected.message || !current.buyerReview
    || review.rating !== current.buyerReview.rating || review.comment !== current.buyerReview.comment) return null;
  // This legacy receipt does not carry sellerResponse.createdAt. Do not invent
  // that timestamp from the review's updatedAt (which can change on a replay).
  // The subsequent canonical request read supplies the actual reply fields.
  return { ...current, updatedAt: review.updatedAt };
}

export function confirmsWorkspaceSellerResponseRead(current: PurchaseRequest, received: PurchaseRequest | undefined,
  expected: { actorId: string; message: string }): received is PurchaseRequest {
  const reply = received?.sellerResponse;
  return matchesWorkspaceTrade(current, received) && expected.actorId === current.sellerId
    && reply?.responderUserId === expected.actorId && reply.message === expected.message && validDate(reply.createdAt);
}
