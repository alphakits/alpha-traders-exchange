import { NextRequest, NextResponse } from "next/server";
import { createSellerApplication, getSellerApplicationByUserId } from "@/lib/alpha-exchange-store";
import { requireApiUser, requireMarketplaceVerificationForTrading } from "@/lib/api-auth";
import { isAlphaExchangeOwnerEmail } from "@/lib/alpha-exchange-identity";
import { hasRole } from "@/lib/roles";
import { logEvent } from "@/lib/structured-logging";
import { checkSharedRateLimit, createRateLimitResponse } from "@/lib/rate-limit";
import { sellerApplicationReviewDestination, sellerApplicationStatusDestination } from "@/lib/action-destinations";
import { sellerApplicationErrorCodeFromMessage } from "@/lib/seller-application-errors";
const SELLER_APPLICATION_ERROR_STATUS: Record<string, number> = {
  "Account not found.": 404,
  "Owner accounts cannot submit seller applications.": 403,
  "Administrator accounts cannot submit seller applications.": 403,
  "You are already an approved seller.": 400,
  "Your seller application is already pending review.": 400,
  "Your account is suspended.": 403,
  "Buyer verification required before seller application.": 403,
  "Full name is required.": 400,
  "WhatsApp number is required.": 400,
  "At least one selling method is required.": 400,
};

function sellerApplicationErrorResponse(error: string, status: number) {
  return NextResponse.json(
    { error, code: sellerApplicationErrorCodeFromMessage(error) ?? "UNEXPECTED" },
    { status },
  );
}

export async function GET() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const application = await getSellerApplicationByUserId(user.id);
  return NextResponse.json({ application });
}

export async function POST(request: NextRequest) {
  const routeStartedAt = Date.now();
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const emailVerificationRequired = requireMarketplaceVerificationForTrading(user);
  if (emailVerificationRequired) return emailVerificationRequired;
  const rate = await checkSharedRateLimit({ headers: request.headers, key: "exchange:seller-application", identifier: user.id, maxRequests: 6, windowMs: 60_000 });
  if (!rate.allowed) return createRateLimitResponse(rate.retryAfterSeconds);
  if (isAlphaExchangeOwnerEmail(user.email)) {
    logEvent("warn", { event: "seller_application_submit", actorUserId: user.id, actorRole: user.role, outcome: "denied", reason: "Owner cannot apply as seller" });
    return sellerApplicationErrorResponse("Owner accounts cannot submit seller applications.", 403);
  }
  if (hasRole(user, "admin")) {
    logEvent("warn", { event: "seller_application_submit", actorUserId: user.id, actorRole: user.role, outcome: "denied", reason: "Admin cannot apply as seller" });
    return sellerApplicationErrorResponse("Administrator accounts cannot submit seller applications.", 403);
  }
  if (!hasRole(user, "buyer")) {
    logEvent("warn", { event: "seller_application_submit", actorUserId: user.id, actorRole: user.role, outcome: "denied", reason: "Buyer verification required" });
    return sellerApplicationErrorResponse("Buyer verification required before seller application.", 403);
  }
  if (user.sellerStatus === "approved_seller") {
    return sellerApplicationErrorResponse("You are already an approved seller.", 400);
  }
  if (user.sellerStatus === "pending_seller_approval") {
    return sellerApplicationErrorResponse("Your seller application is already pending review.", 400);
  }
  if (user.sellerStatus === "suspended") {
    return sellerApplicationErrorResponse("Your account is suspended.", 403);
  }

  let payload: Record<string, unknown> = {};
  const validationStartedAt = Date.now();
  try {
    const body = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) {
      payload = body as Record<string, unknown>;
    }
  } catch {
    logEvent("warn", {
      event: "seller_application_submit",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "invalid_request_body",
    });
    return sellerApplicationErrorResponse("Invalid request body.", 400);
  }

  const preferredNetworksInput = payload.preferredNetworks;
  const preferredNetworksRaw = Array.isArray(preferredNetworksInput)
    ? preferredNetworksInput.map((value) => String(value))
    : [String(preferredNetworksInput ?? "")].filter(Boolean);
  const preferredNetworks = preferredNetworksRaw.map((value) => value.trim()).filter(Boolean);

  const fullName = String(payload.fullName ?? user.fullName).trim();
  const whatsappNumber = String(payload.whatsappNumber ?? user.whatsappNumber).trim();

  if (!fullName) {
    return sellerApplicationErrorResponse("Full name is required.", 400);
  }
  if (!whatsappNumber) {
    return sellerApplicationErrorResponse("WhatsApp number is required.", 400);
  }
  if (preferredNetworks.length === 0) {
    return sellerApplicationErrorResponse("At least one selling method is required.", 400);
  }
  const validationMs = Date.now() - validationStartedAt;

  try {
    const logicStartedAt = Date.now();
    const application = await createSellerApplication({
      userId: user.id,
      fullName,
      email: String(payload.email ?? user.email),
      whatsappNumber,
      preferredNetworks,
      expectedMonthlyTradingVolume: String(payload.expectedMonthlyTradingVolume ?? ""),
      additionalNotes: String(payload.additionalNotes ?? ""),
    });
    logEvent("info", {
      event: "seller_application_submit",
      actorUserId: user.id,
      actorRole: user.role,
      resourceId: application.id,
      outcome: "success",
    });
    const logicMs = Date.now() - logicStartedAt;
    const routeMs = Date.now() - routeStartedAt;
    return NextResponse.json({ application, destination: sellerApplicationStatusDestination(), adminDestination: sellerApplicationReviewDestination(application.id) }, {
      status: 201,
      headers: {
        "X-Trade-Route-Ms": String(routeMs),
        "X-Trade-Validation-Ms": String(validationMs),
        "X-Trade-Logic-Ms": String(logicMs),
        "Server-Timing": `route;dur=${routeMs}, validate;dur=${validationMs}, logic;dur=${logicMs}`,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown seller-application failure";
    logEvent("error", {
      event: "seller_application_submit",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "failed",
      reason: message,
    });
    if (error instanceof Error && "code" in error && error.code === "WHATSAPP_VERIFICATION_REQUIRED") {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
    }
    if (error instanceof Error) {
      if (Object.prototype.hasOwnProperty.call(SELLER_APPLICATION_ERROR_STATUS, error.message)) {
        const mappedStatus = SELLER_APPLICATION_ERROR_STATUS[error.message];
        return sellerApplicationErrorResponse(error.message, mappedStatus);
      }
      if (/\brequired\b/i.test(error.message)) {
        return sellerApplicationErrorResponse(error.message, 400);
      }
    }
    return sellerApplicationErrorResponse("An unexpected error occurred. Please try again.", 500);
  }
}
