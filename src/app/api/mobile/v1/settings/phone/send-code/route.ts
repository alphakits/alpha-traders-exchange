import { NextRequest } from "next/server";
import { beginProfilePhoneVerification, recordWhatsAppOtpDispatch } from "@/lib/alpha-exchange-store";
import { requireMobileApiUser } from "@/lib/mobile-api-auth";
import {
  createMobileRequestId,
  mobileError,
  mobileJson,
  parseMobileClientMetadata,
  readMobileJsonBody,
  resolveMobileLocale,
} from "@/lib/mobile-api";
import { phoneVerificationDeliveryPreflight, sendPhoneVerificationCode } from "@/lib/phone-verification-delivery";
import { parsePhoneVerificationChannel } from "@/lib/phone-verification-channel";
import { isMarketplacePhoneVerificationEnabled, isMarketplaceWhatsAppVerificationRequired } from "@/lib/phone-verification";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/structured-logging";

export async function POST(request: NextRequest) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);

  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;
    if (!isMarketplacePhoneVerificationEnabled()) {
      return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    }
    const rate = await checkSharedRateLimit({
      headers: request.headers,
      identifier: auth.user.id,
      key: "phone-otp-send",
      maxRequests: 5,
      windowMs: 60 * 60_000,
    });
    if (!rate.allowed) {
      return mobileError("RATE_LIMITED", requestId, locale, 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const body = await readMobileJsonBody(request);
    if (!body || Object.keys(body).some((key) => key !== "phone" && key !== "channel") || typeof body.phone !== "string") {
      return mobileError("INVALID_REQUEST", requestId, locale, 400);
    }
    const channel = parsePhoneVerificationChannel(body.channel);
    if (channel === null) return mobileError("INVALID_REQUEST", requestId, locale, 400);
    if (channel === "sms" && isMarketplaceWhatsAppVerificationRequired()) {
      return mobileError("WHATSAPP_VERIFICATION_REQUIRED", requestId, locale, 403);
    }
    if (phoneVerificationDeliveryPreflight(body.phone, channel)) return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    const { phone, code, challengeId } = await beginProfilePhoneVerification({
      userId: auth.user.id,
      phone: body.phone,
      ...(channel ? { channel } : {}),
    });
    const sent = await sendPhoneVerificationCode({ phone, code, locale, ...(channel ? { channel } : {}) });
    if (!sent.ok) {
      logEvent("warn", {
        event: "mobile_phone_verification_send",
        outcome: "failed",
        reason: sent.supportCode,
        metadata: { provider: sent.provider ?? "invalid", requestId, userId: auth.user.id },
      });
      return mobileError(
        sent.supportCode === "OTP_PHONE_INVALID" ? "INVALID_REQUEST" : "SERVICE_UNAVAILABLE",
        requestId,
        locale,
        sent.supportCode === "OTP_PHONE_INVALID" ? 400 : 503,
      );
    }

    if (sent.channel === "whatsapp") await recordWhatsAppOtpDispatch({ userId: auth.user.id, phone, code, challengeId });
    return mobileJson({
      ok: true,
      channel: sent.channel,
      message: locale === "ar"
        ? `تم إرسال رمز التحقق عبر ${sent.channel === "whatsapp" ? "WhatsApp" : "رسالة نصية"}.`
        : `Verification code sent via ${sent.channel === "whatsapp" ? "WhatsApp" : "SMS"}.`,
    }, requestId);
  } catch (error) {
    logEvent("warn", {
      event: "mobile_phone_verification_send",
      outcome: "failed",
      reason: "invalid_request",
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("INVALID_REQUEST", requestId, locale, 400);
  }
}
