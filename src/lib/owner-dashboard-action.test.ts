import { beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgesOwnerDashboardAction, applyOwnerDashboardActionPayload, canRecoverOwnerDashboardOperation, executeOwnerDashboardAction, ownerDashboardRequestForOperation, prepareOwnerDashboardAction, reconcileOwnerDashboardOperations, recoverOwnerDashboardOperation } from "./owner-dashboard-action";
import { beginOwnerPendingOperation, finishOwnerPendingOperation, readOwnerPendingOperations } from "./owner-pending-operation";

const request = prepareOwnerDashboardAction("/api/alpha-exchange/admin/listings/listing-1", { method: "PATCH", body: JSON.stringify({ action: "approve" }) });
describe("owner dashboard single-attempt actions", () => {
  beforeEach(() => sessionStorage.clear());
  it("binds manual commission creation to the persisted owner operation before sending", async () => {
    const manual = prepareOwnerDashboardAction("/api/alpha-exchange/admin/commissions", {
      method: "POST", body: JSON.stringify({ sellerId: "seller-1", commissionAmount: 7.25, reason: "Adjustment" }),
    });
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.clientOperationId).toBe(readOwnerPendingOperations()[0].id);
      expect(body.sellerId).toBe("seller-1");
      throw new Error("Response lost after commit");
    });
    const result = await executeOwnerDashboardAction(manual, fetcher);
    expect(result.outcome).toBe("unknown");
    expect((await executeOwnerDashboardAction(manual, fetcher)).outcome).toBe("blocked");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(readOwnerPendingOperations()[0].id).toBe(result.operation?.id);
  });
  it("persists before sending, blocks a duplicate, and clears the canonical acknowledgment immediately", async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi.fn(() => {
      expect(readOwnerPendingOperations()[0].outcome).toBe("pending");
      return new Promise<Response>(done => { resolve = done; });
    });
    const first = executeOwnerDashboardAction(request, fetcher);
    expect((await executeOwnerDashboardAction(request, fetcher)).outcome).toBe("blocked");
    resolve(Response.json({ listing: { id: "listing-1", status: "active", approvalStatus: "approved" } }));
    expect((await first).outcome).toBe("saved");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(readOwnerPendingOperations()).toEqual([]);
  });
  it.each([{}, { listing: { id: "someone-else" } }, { success: true }, null, []])("does not accept an unrelated or malformed success body: %j", async payload => {
    expect((await executeOwnerDashboardAction(request, vi.fn(async () => Response.json(payload)))).outcome).toBe("unknown");
    expect(readOwnerPendingOperations()[0].outcome).toBe("unknown");
  });
  it("times out a stalled response body, retains uncertainty, and ignores late completion", async () => {
    let resolveBody!: (value: unknown) => void;
    const fetcher = vi.fn(async () => ({ ok: true, status: 200, json: () => new Promise(done => { resolveBody = done; }) }) as Response);
    const result = await executeOwnerDashboardAction(request, fetcher, 10);
    expect(result.outcome).toBe("unknown");
    finishOwnerPendingOperation(result.operation!.id, "clear");
    resolveBody({ listing: { id: "listing-1", status: "active", approvalStatus: "approved" } });
    await Promise.resolve();
    expect(readOwnerPendingOperations()).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("preserves an uncertain transport failure across a new executor without replay", async () => {
    const fetcher = vi.fn(async () => { throw new Error("lost response"); });
    expect((await executeOwnerDashboardAction(request, fetcher)).outcome).toBe("unknown");
    expect((await executeOwnerDashboardAction(request, fetcher)).outcome).toBe("blocked");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([401, 403, 429])("releases a request rejected at the authorization/throttle gate (%s)", async status => {
    expect((await executeOwnerDashboardAction(request, vi.fn(async () => new Response(null, { status })))).outcome).toBe("rejected");
    expect(readOwnerPendingOperations()).toEqual([]);
  });
  it("does not misrepresent a legacy HTTP 400 as rollback", async () => {
    expect((await executeOwnerDashboardAction(request, vi.fn(async () => Response.json({ error: "write failed" }, { status: 400 })))).outcome).toBe("unknown");
  });
  it("sends nothing when recovery storage is unavailable", async () => {
    sessionStorage.setItem("alpha-owner-pending-operations-v1", "corrupt");
    const fetcher = vi.fn();
    expect((await executeOwnerDashboardAction(request, fetcher)).outcome).toBe("blocked");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("requires the endpoint-specific acknowledgment for email and destructive actions", () => {
    const email = prepareOwnerDashboardAction("/api/alpha-exchange/admin/seller-applications/app-1/approval-email", { method: "POST" });
    expect(acknowledgesOwnerDashboardAction(email, { success: true })).toBe(false);
    expect(acknowledgesOwnerDashboardAction(email, { status: "accepted_for_delivery" })).toBe(true);
    expect(acknowledgesOwnerDashboardAction({ ...request, init: { method: "DELETE" } }, { success: true })).toBe(true);
    expect(acknowledgesOwnerDashboardAction({ ...request, init: { method: "DELETE" } }, { success: false })).toBe(false);
  });
  it("distinguishes a completed reverification from a verified payment", async () => {
    const reverify = prepareOwnerDashboardAction("/api/alpha-exchange/admin/commissions/fee-1/reverify", { method: "POST" });
    const result = await executeOwnerDashboardAction(reverify, vi.fn(async () => Response.json({ success: false, notes: "Receipt pending" })));
    expect(result.outcome).toBe("saved");
    expect(result.payload?.success).toBe(false);
    expect(acknowledgesOwnerDashboardAction(reverify, { success: true })).toBe(false);
  });
  it("allows unrelated targets while the exact uncertain resource remains protected", async () => {
    const lost = vi.fn(async () => { throw new Error("lost"); });
    await executeOwnerDashboardAction(request, lost);
    const other = prepareOwnerDashboardAction("/api/alpha-exchange/admin/listings/listing-2", { method: "PATCH", body: JSON.stringify({ action: "approve" }) });
    expect((await executeOwnerDashboardAction(other, vi.fn(async () => Response.json({ listing: { id: "listing-2", status: "active", approvalStatus: "approved" } })))).outcome).toBe("saved");
    expect((await executeOwnerDashboardAction(request, lost)).outcome).toBe("blocked");
    expect(lost).toHaveBeenCalledTimes(1);
    expect(readOwnerPendingOperations()).toHaveLength(1);
  });
  it("retains only safe recovery fields and automatically reconciles the exact canonical state", async () => {
    const privateRequest = prepareOwnerDashboardAction(request.path, { method: "PATCH", body: JSON.stringify({ action: "approve", reason: "Private reason", email: "private@example.test" }) });
    const result = await executeOwnerDashboardAction(privateRequest, vi.fn(async () => { throw new Error("lost"); }));
    const stored = JSON.stringify(readOwnerPendingOperations());
    expect(stored).not.toContain("Private reason"); expect(stored).not.toContain("private@example.test");
    expect(ownerDashboardRequestForOperation(result.operation!)).toMatchObject({ path: request.path });
    expect(recoverOwnerDashboardOperation(result.operation!, { listings: [{ id: "listing-2", status: "active", approvalStatus: "approved" }] })).toBeNull();
    reconcileOwnerDashboardOperations({ listings: [{ id: "listing-1", status: "draft", approvalStatus: "pending" }] });
    expect(readOwnerPendingOperations()).toHaveLength(1);
    const snapshot = { listings: [{ id: "listing-1", status: "active", approvalStatus: "approved" }] };
    expect(recoverOwnerDashboardOperation(result.operation!, snapshot)?.listing).toEqual(snapshot.listings[0]);
    reconcileOwnerDashboardOperations(snapshot);
    expect(readOwnerPendingOperations()).toEqual([]);
  });
  it("matches a response-lost manual creation only by its durable operation identity", async () => {
    const manual = prepareOwnerDashboardAction("/api/alpha-exchange/admin/commissions", { method: "POST", body: JSON.stringify({ sellerId: "seller-1", commissionAmount: 7.25, reason: "private" }) });
    const fetcher = vi.fn(async () => { throw new Error("lost"); });
    const result = await executeOwnerDashboardAction(manual, fetcher);
    const record = { id: "fee-1", source: "admin_manual", sellerId: "seller-1", commissionAmount: 7.25, issueOperationId: "another-operation" };
    expect(recoverOwnerDashboardOperation(result.operation!, { commissionRecords: [record] })).toBeNull();
    reconcileOwnerDashboardOperations({ commissionRecords: [{ ...record, issueOperationId: result.operation!.id }] });
    expect(readOwnerPendingOperations()).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("keeps an in-flight write protected even when a concurrent read already matches", async () => {
    let finish!: (response: Response) => void;
    const run = executeOwnerDashboardAction(request, vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    const record = readOwnerPendingOperations()[0];
    reconcileOwnerDashboardOperations({ listings: [{ id: "listing-1", status: "active", approvalStatus: "approved" }] });
    expect(readOwnerPendingOperations()).toEqual([record]);
    finish(Response.json({ listing: { id: "listing-1", status: "active", approvalStatus: "approved" } }));
    await run;
    expect(readOwnerPendingOperations()).toEqual([]);
  });
  it("retires a legacy saved marker automatically while retaining unconfirmed history without a global lock", async () => {
    const legacy = beginOwnerPendingOperation({ targetId: "dashboard-action", command: "dashboard_action" });
    finishOwnerPendingOperation(legacy.id, "saved");
    reconcileOwnerDashboardOperations({ listings: [] });
    expect(readOwnerPendingOperations()).toEqual([]);
    const uncertain = beginOwnerPendingOperation({ targetId: "dashboard-action", command: "dashboard_action" });
    finishOwnerPendingOperation(uncertain.id, "unknown");
    expect((await executeOwnerDashboardAction(request, vi.fn(async () => Response.json({ listing: { id: "listing-1", status: "active", approvalStatus: "approved" } })))).outcome).toBe("saved");
    expect(readOwnerPendingOperations()).toHaveLength(1);
    expect(readOwnerPendingOperations()[0].id).toBe(uncertain.id);
  });
  it("requires the exact paid and verification states for a commission acknowledgment and read recovery", async () => {
    const paid = prepareOwnerDashboardAction("/api/alpha-exchange/admin/commissions/fee-1", { method: "PATCH", body: JSON.stringify({ paymentStatus: "paid", paymentVerificationStatus: "verified" }) });
    expect(acknowledgesOwnerDashboardAction(paid, { commission: { id: "fee-1", paymentStatus: "pending" } })).toBe(false);
    const result = await executeOwnerDashboardAction(paid, vi.fn(async () => { throw new Error("lost"); }));
    reconcileOwnerDashboardOperations({ commissionRecords: [{ id: "fee-1", paymentStatus: "paid", paymentVerificationStatus: "pending_verification" }] });
    expect(readOwnerPendingOperations()).toHaveLength(1);
    const record = { id: "fee-1", paymentStatus: "paid", paymentVerificationStatus: "verified" };
    expect(recoverOwnerDashboardOperation(result.operation!, { commissionRecords: [record] })).toEqual({ commission: record });
    reconcileOwnerDashboardOperations({ commissionRecords: [record] });
    expect(readOwnerPendingOperations()).toEqual([]);
  });
  it("releases definite validation rejections without treating generic errors as rollback proof", async () => {
    const rejected = { error: "Reason is required.", code: "owner_command_validation", commandOutcome: "rejected", mutationAttempted: false };
    expect((await executeOwnerDashboardAction(request, vi.fn(async () => Response.json(rejected, { status: 400 })))).outcome).toBe("rejected");
    expect(readOwnerPendingOperations()).toEqual([]);
    expect((await executeOwnerDashboardAction(request, vi.fn(async () => Response.json({ ...rejected, mutationAttempted: true }, { status: 400 })))).outcome).toBe("unknown");
    expect(readOwnerPendingOperations()).toHaveLength(1);
  });
  it("applies only canonical entity fields while preserving surrounding records", () => {
    const before = { listings: [{ id: "listing-1", status: "draft", sellerId: "seller-1" }, { id: "listing-2", status: "active" }], users: [] };
    const next = applyOwnerDashboardActionPayload(before, request, { listing: { id: "listing-1", status: "active" } });
    expect(next.listings).toEqual([{ id: "listing-1", status: "active", sellerId: "seller-1" }, { id: "listing-2", status: "active" }]);
    expect(before.listings[0].status).toBe("draft");
  });

  it("binds manual payment resolution to the persisted operation before the PATCH and validates its receipt", async () => {
    const paid = prepareOwnerDashboardAction("/api/alpha-exchange/admin/commissions/fee-1", { method: "PATCH", body: JSON.stringify({ paymentStatus: "paid", paymentVerificationStatus: "verified", reason: "Private payment reason" }) });
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const operation = readOwnerPendingOperations()[0];
      expect(body.clientOperationId).toBe(operation.id);
      return Response.json({ commission: { id: "fee-1", paymentStatus: "paid", paymentVerificationStatus: "verified" }, commandReceipt: { operationId: operation.id, outcome: "applied", mutationApplied: true } });
    });
    expect((await executeOwnerDashboardAction(paid, fetcher)).outcome).toBe("saved");
    expect(fetcher).toHaveBeenCalledOnce(); expect(readOwnerPendingOperations()).toEqual([]);
  });
  it("does not accept another operation's receipt or infer a deletion from an incomplete list", async () => {
    const wrong = await executeOwnerDashboardAction(request, vi.fn(async () => Response.json({ listing: { id: "listing-1", status: "active", approvalStatus: "approved" }, commandReceipt: { operationId: "other", outcome: "applied", mutationApplied: true } })));
    expect(wrong.outcome).toBe("unknown");
    finishOwnerPendingOperation(wrong.operation!.id, "clear");
    const removed = await executeOwnerDashboardAction({ ...request, init: { method: "DELETE" } }, vi.fn(async () => { throw new Error("lost"); }));
    expect(recoverOwnerDashboardOperation(removed.operation!, { listings: [] })).toBeNull();
    expect(readOwnerPendingOperations()).toHaveLength(1);
  });

  it.each([
    ["approve", "active", "approved"], ["reject", "draft", "rejected"], ["request_changes", "draft", "changes_requested"],
  ])("requires the canonical requested listing state for %s, even when its ID matches", (action, status, approvalStatus) => {
    const planned = prepareOwnerDashboardAction(request.path, { method: "PATCH", body: JSON.stringify({ action }) });
    expect(acknowledgesOwnerDashboardAction(planned, { listing: { id: "listing-1", status: "draft", approvalStatus: "pending" } })).toBe(false);
    expect(acknowledgesOwnerDashboardAction(planned, { listing: { id: "listing-1", status, approvalStatus } })).toBe(true);
  });

  it("continues background checks only for operations with a precise canonical state predicate", async () => {
    const lost = vi.fn(async () => { throw new Error("lost"); });
    const pending = await executeOwnerDashboardAction(request, lost);
    expect(canRecoverOwnerDashboardOperation(pending.operation!)).toBe(true);
    expect(canRecoverOwnerDashboardOperation({ id: "legacy", command: "dashboard_action", targetId: "dashboard-action", outcome: "unknown" })).toBe(false);
    const renewal = prepareOwnerDashboardAction("/api/alpha-exchange/admin/listings/listing-2", { method: "PATCH", body: JSON.stringify({ action: "extend", expirationHours: 4 }) });
    expect(canRecoverOwnerDashboardOperation((await executeOwnerDashboardAction(renewal, lost)).operation!)).toBe(false);
  });

});
