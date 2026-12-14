import { NextRequest, NextResponse } from "next/server";
import { getTradeRoomBankDetails } from "@/lib/alpha-exchange-store";
import { requireApiUser } from "@/lib/api-auth";
import { requireTradeRoomVerification } from "@/lib/trade-room-verification";

type RouteContext = {
  params: Promise<{ requestId: string }>;
};

export async function POST(_request: NextRequest, context: RouteContext) {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const emailVerificationRequired = await requireTradeRoomVerification(user, (await context.params).requestId);
  if (emailVerificationRequired) return emailVerificationRequired;

  try {
    const { requestId } = await context.params;
    const bankDetails = await getTradeRoomBankDetails({
      purchaseRequestId: requestId,
      actorUserId: user.id,
      actorRole: user.role,
    });
    return NextResponse.json({ bankDetails }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load bank details.";
    const status = message === "Trade not found."
      ? 404
      : message.includes("not allowed") || message.includes("only for") || message.includes("only after")
        ? 403
        : 400;
    return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "private, no-store, max-age=0" } });
  }
}
