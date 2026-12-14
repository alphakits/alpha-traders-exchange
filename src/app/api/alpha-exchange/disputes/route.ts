import { NextRequest, NextResponse } from "next/server";
import { openTradeDispute } from "@/lib/alpha-exchange-store";
import { requireApiUser, requireMarketplaceVerificationForTrading } from "@/lib/api-auth";
import { canContinueFundedTrade } from "@/lib/funded-trade-access";
import { isMarketplaceWhatsAppVerificationRequired } from "@/lib/phone-verification";
import { checkSharedRateLimit } from "@/lib/rate-limit";

const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
};

export async function POST(request: NextRequest) {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const emailVerificationRequired = requireMarketplaceVerificationForTrading(user);
  if (emailVerificationRequired && !isMarketplaceWhatsAppVerificationRequired()) return emailVerificationRequired;
  const rate = await checkSharedRateLimit({
    headers: request.headers,
    key: "exchange:dispute-open",
    identifier: user.id,
    maxRequests: 6,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many dispute requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE_NO_STORE_HEADERS, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  try {
    const body = await request.json();
    const purchaseRequestId = String(body.purchaseRequestId ?? "").trim();
    if (emailVerificationRequired && !await canContinueFundedTrade(user, purchaseRequestId)) return emailVerificationRequired;
    const reason = String(body.reason ?? "").trim().slice(0, 2000);
    if (!purchaseRequestId) {
      return NextResponse.json({ error: "purchaseRequestId is required." }, { status: 400, headers: PRIVATE_NO_STORE_HEADERS });
    }
    const dispute = await openTradeDispute({
      purchaseRequestId,
      openedByUserId: user.id,
      reason,
    });
    return NextResponse.json({ dispute }, { status: 201, headers: PRIVATE_NO_STORE_HEADERS });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to open dispute." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }
}
