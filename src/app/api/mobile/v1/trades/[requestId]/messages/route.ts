import { after, NextRequest } from "next/server";
import { getTradeRoomRevision, postTradeRoomMessage } from "@/lib/alpha-exchange-store";
import { requireMobileApiUser } from "@/lib/mobile-api-auth";
import {
  createMobileRequestId,
  mobileError,
  mobileJson,
  parseMobileClientMetadata,
  readMobileJsonBody,
  resolveMobileLocale,
} from "@/lib/mobile-api";
import {
  mobileTradeErrorCode,
  mobileTradeErrorStatus,
  toMobileTradeMessage,
} from "@/lib/mobile-trades";
import {
  prepareTradeRoomConversationEmail,
  TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS,
} from "@/lib/marketplace-email-events";
import { checkRateLimit, checkSharedRateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/structured-logging";
import { isPublicOwnerIdentity, publicAccountId } from "@/lib/public-account-identity";
import { TRADE_CHAT_MESSAGE_MAX_LENGTH, OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH } from "@alpha-traders/contracts";

type RouteContext = {
  params: Promise<{ requestId: string }>;
};

const RESOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CLIENT_MESSAGE_ID_PATTERN = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i;

export async function POST(request: NextRequest, context: RouteContext) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);
  const params = await context.params;
  if (!RESOURCE_ID_PATTERN.test(params.requestId)) {
    return mobileError("INVALID_REQUEST", requestId, locale, 400);
  }

  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;

    const isOwner = isPublicOwnerIdentity(auth.user);
    // UTF-8 can require four bytes per character. Only a server-authenticated
    // Owner receives this larger bounded budget; all other mobile bodies retain 16 KiB.
    const body = await readMobileJsonBody(request, isOwner ? OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH * 4 + 1024 : 16_384);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    const clientMessageId = typeof body?.clientMessageId === "string"
      ? body.clientMessageId.trim().toLowerCase()
      : "";
    const messageLimit = isOwner ? OWNER_TRADE_CHAT_MESSAGE_MAX_LENGTH : TRADE_CHAT_MESSAGE_MAX_LENGTH;
    if (!message || message.length > messageLimit || !CLIENT_MESSAGE_ID_PATTERN.test(clientMessageId)) {
      return mobileError("MESSAGE_INVALID", requestId, locale, 400);
    }

    const rate = checkRateLimit({
      headers: request.headers,
      key: "mobile:trade-room-message:v2",
      identifier: auth.user.id,
      maxRequests: 40,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      return mobileError("RATE_LIMITED", requestId, locale, 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const revision = await getTradeRoomRevision({
      purchaseRequestId: params.requestId,
      actorUserId: auth.user.id,
      actorRole: auth.user.role,
    });
    if (revision.buyerId !== auth.user.id && revision.sellerId !== auth.user.id) {
      return mobileError("TRADE_NOT_FOUND", requestId, locale, 404);
    }

    // Sender identity and attachment fields are deliberately server-owned.
    // Mobile v1 accepts text only and ignores any forged identity/media fields.
    const posted = await postTradeRoomMessage({
      purchaseRequestId: params.requestId,
      actorUserId: auth.user.id,
      message,
      clientMessageId,
    });

    if (posted.created) {
      const emailHeaders = new Headers(request.headers);
      after(async () => {
        try {
          const emailBurst = await checkSharedRateLimit({
            headers: emailHeaders,
            key: "exchange:trade-room-message-email",
            identifier: `${posted.trade.id}:${posted.notificationRecipientUserId}`,
            maxRequests: 1,
            windowMs: TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS,
          });
          if (emailBurst.allowed) {
            const deliver = await prepareTradeRoomConversationEmail({
              event: "trade_room_message",
              request: posted.trade,
              recipientUserId: posted.notificationRecipientUserId,
              senderUserId: auth.user.id,
              senderRole: posted.senderParticipantRole,
              idempotencyKey: `trade-room-message:${posted.message.id}:${posted.notificationRecipientUserId}`,
            });
            await deliver();
          } else if (emailBurst.reason === "limiter_unavailable") {
            logEvent("warn", {
              event: "mobile_trade_message_email_schedule",
              actorUserId: auth.user.id,
              resourceId: posted.trade.id,
              outcome: "failed",
              reason: "burst_limiter_unavailable",
            });
          }
        } catch (emailError) {
          logEvent("error", {
            event: "mobile_trade_message_email_schedule",
            actorUserId: auth.user.id,
            resourceId: posted.trade.id,
            outcome: "failed",
            reason: "post_commit_schedule_failed",
            metadata: { errorType: emailError instanceof Error ? emailError.name : typeof emailError },
          });
        }
      });
    }

    return mobileJson(
      {
        message: toMobileTradeMessage(posted.message, auth.user.id, locale, {
          request: revision,
          counterpart: revision.buyerId === auth.user.id
            ? { buyerPublicId: publicAccountId(auth.user) }
            : { sellerPublicId: publicAccountId(auth.user) },
        }),
        created: posted.created,
      },
      requestId,
      {
        status: posted.created ? 201 : 200,
        headers: posted.created ? {} : { "X-Trade-Message-Replayed": "1" },
      },
    );
  } catch (error) {
    const code = mobileTradeErrorCode(error);
    if (code) return mobileError(code, requestId, locale, mobileTradeErrorStatus(code));
    logEvent("error", {
      event: "mobile_trade_message",
      outcome: "failed",
      reason: "service_unavailable",
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
  }
}
