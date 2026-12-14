import { NextRequest, NextResponse } from "next/server";
import { getFirstActionableTradeForUser, getFirstActiveTradeForUser, getTradeRoomRequestForUserById, resolveTradeRoomRequestForNotification } from "@/lib/alpha-exchange-store";
import { getFundedTradeForParticipant } from "@/lib/funded-trade-access";
import { isMarketplaceWhatsAppVerificationRequired, needsMarketplacePhoneVerification } from "@/lib/phone-verification";
import { requireApiUser, requireMarketplaceVerificationForTrading } from "@/lib/api-auth";
import { buildTradeRoomDestination } from "@/lib/trade-room-destination";
import { allowsRuntimeDiagnostics } from "@/lib/runtime-safety";

export async function GET(request: NextRequest) {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;

  const { searchParams } = new URL(request.url);
  const includePending = searchParams.get("includePending") === "1" || searchParams.get("includePending") === "true";
  const sourceNotificationId = String(searchParams.get("notificationId") ?? "").trim() || null;
  const explicitRequestId = String(searchParams.get("requestId") ?? "").trim() || null;

  if (explicitRequestId && isMarketplaceWhatsAppVerificationRequired() && needsMarketplacePhoneVerification(user)) {
    const funded = await getFundedTradeForParticipant(user, explicitRequestId);
    if (funded) {
      return NextResponse.json({
        activeRequestId: funded.id,
        destination: buildTradeRoomDestination(funded, user.id),
        reason: "explicit_request",
      });
    }
  }
  const verification = requireMarketplaceVerificationForTrading(user);
  if (verification) return verification;

  if (explicitRequestId) {
    const resolvedRequest = await getTradeRoomRequestForUserById({
      userId: user.id,
      role: user.role,
      requestId: explicitRequestId,
    });
    if (resolvedRequest) {
      return NextResponse.json({
        activeRequestId: resolvedRequest.id,
        destination: buildTradeRoomDestination(resolvedRequest, user.id),
        reason: "explicit_request",
      });
    }
  }

  if (sourceNotificationId) {
    const resolved = await resolveTradeRoomRequestForNotification({
      userId: user.id,
      role: user.role,
      notificationId: sourceNotificationId,
      includePendingFallback: includePending,
    });
    const resolvedRequestId = resolved.request?.id ?? null;
    const destination = resolved.request ? buildTradeRoomDestination(resolved.request, user.id) : null;
    if (allowsRuntimeDiagnostics() && process.env.ALPHA_EXCHANGE_DEBUG_TRADE_ROOM === "1") console.log("[trade-room-open] notification resolution", {
      userId: user.id,
      role: user.role,
      notificationId: sourceNotificationId,
      includePending,
      relatedRequestId: resolved.notification?.relatedRequestId ?? null,
      relatedListingId: resolved.notification?.relatedListingId ?? null,
      relatedTradeId: resolved.notification?.relatedTradeId ?? null,
      destination,
      reason: resolved.reason,
      consideredStatuses: resolved.consideredStatuses,
      resolvedStatus: resolved.request?.status ?? null,
      participantTradeStatuses: resolved.participantTradeStatuses ?? [],
    });
    return NextResponse.json({
      activeRequestId: resolvedRequestId,
      destination,
      reason: resolved.reason,
      participantTradeStatuses: resolved.participantTradeStatuses ?? [],
      notification: resolved.notification
        ? {
          id: resolved.notification.id,
          relatedRequestId: resolved.notification.relatedRequestId ?? null,
          relatedListingId: resolved.notification.relatedListingId ?? null,
          relatedTradeId: resolved.notification.relatedTradeId ?? null,
        }
        : null,
    });
  }

  const activeTrade = includePending
    ? await getFirstActionableTradeForUser(user.id, user.role)
    : await getFirstActiveTradeForUser(user.id, user.role);
  if (allowsRuntimeDiagnostics() && process.env.ALPHA_EXCHANGE_DEBUG_TRADE_ROOM === "1") console.log("[trade-room-open] active trade lookup", {
    userId: user.id,
    role: user.role,
    includePending,
    activeRequestId: activeTrade?.id ?? null,
    activeStatus: activeTrade?.status ?? null,
  });
  return NextResponse.json({
    activeRequestId: activeTrade?.id ?? null,
    destination: activeTrade ? buildTradeRoomDestination(activeTrade, user.id) : null,
  });
}
