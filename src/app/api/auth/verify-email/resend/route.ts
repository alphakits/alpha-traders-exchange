import { NextRequest, NextResponse } from "next/server";
import { learningVerificationRedirect } from "@/lib/academy-entry";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { authLimiterUnavailable } from "@/lib/auth-limiter-response";
import { createSupabaseAuthClient, getSupabaseEmailRedirectUrl, inferLocaleFromRequest } from "@/lib/supabase-auth-provider";
import { authProviderLogMetadata, isAuthProviderRateLimitError } from "@/lib/auth-provider-errors";
import { logEvent } from "@/lib/structured-logging";
import { previewEmailRecipientFailure } from "@/lib/email-preview-safety";

const AUTH_RESPONSE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

function verificationGenericMessage(locale: "ar" | "en") {
  return locale === "ar"
    ? "إذا كان الحساب موجودًا وغير موثق، فسنرسل رسالة تحقق جديدة."
    : "If the account exists and is unverified, a new verification email has been sent.";
}

function verificationDeliveryFailedMessage(locale: "ar" | "en") {
  return locale === "ar"
    ? "تعذر إرسال رسالة التحقق الآن. يُرجى المحاولة مرة أخرى بعد قليل."
    : "We could not send a verification email right now. Please try again shortly.";
}

function verificationRateLimitedMessage(locale: "ar" | "en") {
  return locale === "ar"
    ? "طلبات كثيرة جدًا. يُرجى المحاولة مرة أخرى بعد قليل."
    : "Too many requests. Please try again shortly.";
}

function validEmailRequiredMessage(locale: "ar" | "en") {
  return locale === "ar" ? "يلزم إدخال بريد إلكتروني صالح." : "A valid email is required.";
}

export async function POST(request: NextRequest) {
  const locale = inferLocaleFromRequest(request);
  const rate = await checkSharedRateLimit({
    headers: request.headers,
    key: "auth:verify-email:resend",
    maxRequests: 5,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    if (rate.reason === "limiter_unavailable") return authLimiterUnavailable("resend_verification", locale, rate.retryAfterSeconds);
    return NextResponse.json(
      { error: verificationRateLimitedMessage(locale) },
      { status: 429, headers: { ...AUTH_RESPONSE_HEADERS, "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  try {
    const body = await request.json();
    const email = String(body?.email ?? "").trim().toLowerCase();
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: validEmailRequiredMessage(locale) }, { status: 400, headers: AUTH_RESPONSE_HEADERS });
    }
    if (previewEmailRecipientFailure([email])) {
      return NextResponse.json(
        { error: verificationDeliveryFailedMessage(locale) },
        { status: 503, headers: AUTH_RESPONSE_HEADERS },
      );
    }
    let resendError: { message?: string; status?: number; code?: string } | null = null;
    try {
      const supabase = createSupabaseAuthClient({ requestHeaders: request.headers });
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: {
          emailRedirectTo: learningVerificationRedirect(locale, body.intent, getSupabaseEmailRedirectUrl(locale)),
        },
      });
      resendError = error;
    } catch (error) {
      resendError = error instanceof Error ? { message: error.message } : { message: "unexpected_resend_error" };
    }

    if (resendError) {
      const limited = isAuthProviderRateLimitError(resendError);
      if (process.env.NODE_ENV !== "test") {
        logEvent("warn", {
          event: "auth_verify_email_resend",
          outcome: "failed",
          reason: limited ? "provider_rate_limit" : "provider_resend_failed",
          metadata: authProviderLogMetadata(resendError),
        });
      }
      if (limited) {
        return NextResponse.json(
          { error: verificationRateLimitedMessage(locale) },
          { status: 429, headers: { ...AUTH_RESPONSE_HEADERS, "Retry-After": "60" } },
        );
      }
      return NextResponse.json(
        { error: verificationDeliveryFailedMessage(locale) },
        { status: 503, headers: AUTH_RESPONSE_HEADERS },
      );
    }

    return NextResponse.json(
      { message: verificationGenericMessage(locale) },
      { headers: AUTH_RESPONSE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { error: verificationDeliveryFailedMessage(locale) },
      { status: 400, headers: AUTH_RESPONSE_HEADERS },
    );
  }
}
