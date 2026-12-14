import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/api-auth";
import { getCommissionForAdmin, updateCommissionPaymentStatus } from "@/lib/alpha-exchange-store";
import { OwnerCommissionValidationError } from "@/lib/commission-owner-resolution";

type RouteContext = { params: Promise<{ commissionId: string }> };
function isValidPaymentStatus(value: string): value is "pending" | "paid" | "overdue" | "waived" {
  return ["pending", "paid", "overdue", "waived"].includes(value);
}
function isValidPaymentVerificationStatus(value: unknown): value is "pending_verification" | "verified" | "failed" {
  return value === "pending_verification" || value === "verified" || value === "failed";
}
function rejected(error: string) {
  return NextResponse.json({ error, code: "owner_command_validation", commandOutcome: "rejected", mutationAttempted: false }, { status: 400 });
}
export async function GET(_request: NextRequest, context: RouteContext) {
  const { user, unauthorized } = await requireApiAdmin();
  if (!user) return unauthorized;
  try {
    const { commissionId } = await context.params;
    const commission = await getCommissionForAdmin(commissionId, user.id);
    return NextResponse.json({ commission, ...(commission.ownerResolution ? { commandReceipt: {
      operationId: commission.ownerResolution.operationId, outcome: "applied", mutationApplied: true,
    } } : {}) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to read commission." }, { status: 400 });
  }
}
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { user, unauthorized } = await requireApiAdmin();
  if (!user) return unauthorized;
  let parsed: unknown;
  try { parsed = await request.json(); } catch { return rejected("Invalid request body."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return rejected("Invalid request body.");
  const body = parsed as Record<string, unknown>;
  const paymentStatus = typeof body.paymentStatus === "string" ? body.paymentStatus.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const notes = typeof body.paymentVerificationNotes === "string" ? body.paymentVerificationNotes.trim() : undefined;
  const verification = body.paymentVerificationStatus;
  if (!isValidPaymentStatus(paymentStatus)) return rejected("Invalid commission status.");
  if (!reason || reason.length > 500) return rejected("A reason of 1 to 500 characters is required.");
  if (body.paymentVerificationNotes !== undefined && typeof body.paymentVerificationNotes !== "string") return rejected("Invalid payment verification notes.");
  if (notes && notes.length > 500) return rejected("Payment verification notes must be 500 characters or fewer.");
  if (verification !== undefined && !isValidPaymentVerificationStatus(verification)) return rejected("Invalid payment verification status.");
  if (paymentStatus === "paid" && verification !== undefined && verification !== "verified") return rejected("A paid commission must have verified payment status.");
  if (paymentStatus !== "paid" && verification === "verified") return rejected("Only a paid commission can have verified payment status.");
  if (paymentStatus === "waived" && verification !== undefined) return rejected("A waived commission has no payment verification.");
  try {
    const { commissionId } = await context.params;
    const commission = await updateCommissionPaymentStatus({ commissionId, actorUserId: user.id, paymentStatus,
      paymentVerificationStatus: verification, paymentVerificationNotes: notes, reason,
      clientOperationId: typeof body.clientOperationId === "string" ? body.clientOperationId : undefined });
    return NextResponse.json({ commission, ...(commission.ownerResolution ? { commandReceipt: {
      operationId: commission.ownerResolution.operationId, outcome: "applied", mutationApplied: true,
    } } : {}) });
  } catch (error) {
    if (error instanceof OwnerCommissionValidationError) return rejected(error.message);
    // A generic exception can occur after commit; the client must recover by
    // canonical GET rather than assume that a financial mutation did not apply.
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to update commission." }, { status: 400 });
  }
}
