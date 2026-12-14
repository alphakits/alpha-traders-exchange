// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { OwnerCommissionValidationError } from "@/lib/commission-owner-resolution";

const mocks = vi.hoisted(() => ({
  requireApiAdmin: vi.fn(),
  getCommissionForAdmin: vi.fn(),
  updateCommissionPaymentStatus: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireApiAdmin: mocks.requireApiAdmin }));
vi.mock("@/lib/alpha-exchange-store", () => mocks);
import { GET, PATCH } from "@/app/api/alpha-exchange/admin/commissions/[commissionId]/route";

const operationId = "35944789-c70b-4d26-89de-58be3c4b47af";
const commission = { id: "fee-1", sellerId: "seller-1", paymentStatus: "paid",
  paymentVerificationStatus: "verified", paymentProvider: "owner_manual",
  ownerResolution: { operationId } };
const context = () => ({ params: Promise.resolve({ commissionId: "fee-1" }) });
const request = (body: unknown, method = "PATCH") => new NextRequest(
  "https://www.alphatraders.co.il/api/alpha-exchange/admin/commissions/fee-1",
  { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) },
);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireApiAdmin.mockResolvedValue({ user: { id: "owner-1", role: "owner" }, unauthorized: null });
  mocks.updateCommissionPaymentStatus.mockResolvedValue(commission);
  mocks.getCommissionForAdmin.mockResolvedValue(commission);
});

describe("owner commission resolution transport", () => {
  it("binds owner identity and returns the exact durable manual receipt", async () => {
    const response = await PATCH(request({ paymentStatus: "paid", paymentVerificationStatus: "verified",
      reason: " Payment received ", clientOperationId: operationId, actorUserId: "forged-owner" }), context());
    expect(response.status).toBe(200);
    expect(mocks.updateCommissionPaymentStatus).toHaveBeenCalledWith({
      commissionId: "fee-1", actorUserId: "owner-1", paymentStatus: "paid", paymentVerificationStatus: "verified",
      paymentVerificationNotes: undefined, reason: "Payment received", clientOperationId: operationId,
    });
    expect(await response.json()).toEqual({ commission, commandReceipt: { operationId, outcome: "applied", mutationApplied: true } });
    expect(mocks.getCommissionForAdmin).not.toHaveBeenCalled();
  });
  it.each([401, 403])("keeps the authorization gate at HTTP %s for both reads and writes", async status => {
    mocks.requireApiAdmin.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Denied" }, { status }) });
    expect((await PATCH(request({ paymentStatus: "paid", reason: "Reason" }), context())).status).toBe(status);
    expect((await GET(request(null, "GET"), context())).status).toBe(status);
    expect(mocks.updateCommissionPaymentStatus).not.toHaveBeenCalled();
    expect(mocks.getCommissionForAdmin).not.toHaveBeenCalled();
  });
  it.each([
    null, [], "paid",
    { paymentStatus: "invalid", reason: "Reason" },
    { paymentStatus: "paid", reason: " " },
    { paymentStatus: "paid", reason: "x".repeat(501) },
    { paymentStatus: "paid", reason: "Reason", paymentVerificationNotes: 123 },
    { paymentStatus: "paid", reason: "Reason", paymentVerificationNotes: "x".repeat(501) },
    { paymentStatus: "paid", reason: "Reason", paymentVerificationStatus: "pending_verification" },
    { paymentStatus: "pending", reason: "Reason", paymentVerificationStatus: "verified" },
    { paymentStatus: "waived", reason: "Reason", paymentVerificationStatus: "failed" },
  ])("returns a definite unapplied rejection for invalid request %j", async body => {
    const response = await PATCH(request(body), context());
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "owner_command_validation", commandOutcome: "rejected", mutationAttempted: false });
    expect(mocks.updateCommissionPaymentStatus).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON before touching the mutation", async () => {
    const response = await PATCH(new NextRequest("https://www.alphatraders.co.il/api/alpha-exchange/admin/commissions/fee-1",
      { method: "PATCH", body: "{" }), context());
    expect(await response.json()).toMatchObject({ commandOutcome: "rejected", mutationAttempted: false });
    expect(mocks.updateCommissionPaymentStatus).not.toHaveBeenCalled();
  });
  it("distinguishes a proven pre-write validation error from a possible post-commit failure", async () => {
    mocks.updateCommissionPaymentStatus.mockRejectedValueOnce(new OwnerCommissionValidationError("The owner is not active."));
    const rejected = await PATCH(request({ paymentStatus: "paid", reason: "Reason", clientOperationId: operationId }), context());
    expect(await rejected.json()).toMatchObject({ commandOutcome: "rejected", mutationAttempted: false });
    mocks.updateCommissionPaymentStatus.mockRejectedValueOnce(new Error("Connection interrupted after commit"));
    const unknown = await PATCH(request({ paymentStatus: "paid", reason: "Reason", clientOperationId: operationId }), context());
    const payload = await unknown.json();
    expect(unknown.status).toBe(400);
    expect(payload).not.toHaveProperty("mutationAttempted");
    expect(payload).not.toHaveProperty("commandOutcome", "rejected");
    expect(payload).not.toHaveProperty("commission");
  });
  it("keeps waiver separate from payment verification", async () => {
    const waived = { ...commission, paymentStatus: "waived", paymentVerificationStatus: undefined, paymentProvider: undefined };
    mocks.updateCommissionPaymentStatus.mockResolvedValue(waived);
    const response = await PATCH(request({ paymentStatus: "waived", reason: "Owner waived fee", clientOperationId: operationId }), context());
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.commission.paymentStatus).toBe("waived");
    expect(payload.commission).not.toHaveProperty("paymentVerificationStatus");
  });
  it("recovers the current receipt with a private read and never replays a write", async () => {
    const response = await GET(request(null, "GET"), context());
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.getCommissionForAdmin).toHaveBeenCalledWith("fee-1", "owner-1");
    expect(await response.json()).toEqual({ commission, commandReceipt: { operationId, outcome: "applied", mutationApplied: true } });
    expect(mocks.updateCommissionPaymentStatus).not.toHaveBeenCalled();
  });
  it("does not invent a receipt when canonical readback is unavailable", async () => {
    mocks.getCommissionForAdmin.mockRejectedValue(new Error("Read unavailable"));
    const response = await GET(request(null, "GET"), context());
    expect(response.status).toBe(400);
    expect(await response.json()).not.toHaveProperty("commandReceipt");
    expect(mocks.updateCommissionPaymentStatus).not.toHaveBeenCalled();
  });
});
