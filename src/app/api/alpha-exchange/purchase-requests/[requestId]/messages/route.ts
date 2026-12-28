import { after, NextRequest, NextResponse } from "next/server";
import { checkRateLimit, checkSharedRateLimit } from "@/lib/rate-limit";
import { getTradeRoomData, postTradeRoomMessage } from "@/lib/alpha-exchange-store";
import { requireApiUser } from "@/lib/api-auth";
import { requireTradeRoomVerification } from "@/lib/trade-room-verification";
import { prepareTradeRoomConversationEmail, TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS } from "@/lib/marketplace-email-events";
import { logEvent } from "@/lib/structured-logging";
import { DIRECT_CONTACT_CONTENT_ERROR } from "@/lib/privacy-redaction";

type RouteContext = {
  params: Promise<{ requestId: string }>;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const emailVerificationRequired = await requireTradeRoomVerification(user, (await context.params).requestId);
  if (emailVerificationRequired) return emailVerificationRequired;

  try {
    const { requestId } = await context.params;
    const room = await getTradeRoomData({
      purchaseRequestId: requestId,
      actorUserId: user.id,
      actorRole: user.role,
      markMessagesRead: false,
      strongConsistency: false,
    });
    return NextResponse.json({
      messages: room.messages,
      trade: room.request,
      listing: room.listing,
      counterpart: room.counterpart,
    }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load messages." },
      { status: 400 },
    );
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const routeStartedAt = Date.now();
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const emailVerificationRequired = await requireTradeRoomVerification(user, (await context.params).requestId);
  if (emailVerificationRequired) return emailVerificationRequired;

  const rate = checkRateLimit({
    headers: request.headers,
    key: "exchange:trade-room-message:v2",
    identifier: user.id,
    maxRequests: 40,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many messages. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  try {
    const { requestId } = await context.params;
    const body = (await request.json()) as { message?: string; clientMessageId?: string; imageUrl?: string; imageName?: string; imageMimeType?: string; location?: unknown };
    const posted = await postTradeRoomMessage({
      purchaseRequestId: requestId,
      actorUserId: user.id,
      message: String(body.message ?? ""),
      clientMessageId: typeof body.clientMessageId === "string" ? body.clientMessageId : undefined,
      imageUrl: body.imageUrl,
      imageName: body.imageName,
      imageMimeType: body.imageMimeType,
      location: body.location,
    });
    if (!posted.created) {
      return NextResponse.json(
        { message: posted.message, created: false, metrics: posted.metrics },
        { status: 200, headers: { "X-Trade-Message-Replayed": "1" } },
      );
    }
    const emailHeaders = new Headers(request.headers);
    // Email burst control, recipient lookup, and provider delivery all happen
    // after the chat response. Live chat never waits for email infrastructure.
    const scheduleEmail = async (recipientUserId: string) => {
      try {
        const emailBurst = await checkSharedRateLimit({
          headers: emailHeaders,
          key: "exchange:trade-room-message-email",
          identifier: `${posted.trade.id}:${recipientUserId}`,
          maxRequests: 1,
          windowMs: TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS,
        });
        if (emailBurst.allowed) {
          const deliverEmail = await prepareTradeRoomConversationEmail({
            event: "trade_room_message",
            request: posted.trade,
            recipientUserId,
            senderUserId: user.id,
            senderRole: posted.senderParticipantRole,
            idempotencyKey: `trade-room-message:${posted.message.id}:${recipientUserId}`,
          });
          await deliverEmail();
        } else if (emailBurst.reason === "limiter_unavailable") {
          logEvent("warn", {
            event: "trade_room_email_schedule",
            actorUserId: user.id,
            resourceId: posted.trade.id,
            outcome: "failed",
            reason: "burst_limiter_unavailable",
          });
        }
      } catch (emailScheduleError) {
        logEvent("error", {
          event: "trade_room_email_schedule",
          actorUserId: user.id,
          resourceId: posted.trade.id,
          outcome: "failed",
          reason: "post_commit_schedule_failed",
          metadata: { errorType: emailScheduleError instanceof Error ? emailScheduleError.name : typeof emailScheduleError },
        });
      }
    };
    after(async () => {
      await Promise.all(posted.notificationRecipientUserIds.map(scheduleEmail));
    });
    const routeMs = Date.now() - routeStartedAt;
    const queueMs = Math.max(0, routeMs - posted.metrics.totalMs);
    return NextResponse.json(
      { message: posted.message, created: true, metrics: posted.metrics },
      {
        status: 201,
        headers: {
          "X-Trade-Route-Ms": String(routeMs),
          "X-Trade-Queue-Ms": String(queueMs),
          "X-Trade-Db-Ms": String(posted.metrics.totalMs),
          "X-Trade-Read-Ms": String(posted.metrics.readDbMs),
          "X-Trade-Validation-Ms": String(posted.metrics.validationMs),
          "X-Trade-Logic-Ms": String(posted.metrics.businessMs),
          "X-Trade-Write-Ms": String(posted.metrics.writeDbMs),
          "X-Trade-Sse-Ms": String(posted.metrics.sseMs),
          "Server-Timing": `route;dur=${routeMs}, queue;dur=${queueMs}, db;dur=${posted.metrics.totalMs}, read;dur=${posted.metrics.readDbMs}, validate;dur=${posted.metrics.validationMs}, logic;dur=${posted.metrics.businessMs}, write;dur=${posted.metrics.writeDbMs}, sse;dur=${posted.metrics.sseMs}`,
        },
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to send message.";
    const chatLocked = error instanceof Error && "code" in error && error.code === "trade-chat-pending";
    const status = chatLocked ? 409 : message === "Trade not found."
      ? 404
      : message.includes("not allowed")
        ? 403
        : 400;
    return NextResponse.json(
      {
        error: message,
        code: chatLocked ? "TRADE_CHAT_PENDING" : message === DIRECT_CONTACT_CONTENT_ERROR ? "DIRECT_CONTACT_BLOCKED" : undefined,
      },
      { status },
    );
  }
}
