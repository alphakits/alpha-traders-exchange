import { NextRequest, NextResponse } from "next/server";
import { normalizeRegistrationWhatsApp } from "@alpha-traders/contracts";
import { assertRegistrationPhoneAvailable, findUserByEmail, upsertUserProfileForAuth } from "@/lib/alpha-exchange-store";
import { checkSharedRateLimit, resolveClientIp } from "@/lib/rate-limit";
import { authLimiterUnavailable } from "@/lib/auth-limiter-response";
import { createSupabaseAuthClient, getSupabaseEmailRedirectUrl, inferLocaleFromRequest } from "@/lib/supabase-auth-provider";
import { logEvent } from "@/lib/structured-logging";
import { assertNoDirectContactContent } from "@/lib/privacy-redaction";
import { learningVerificationRedirect } from "@/lib/academy-entry";
import { AUTH_WEAK_PASSWORD_COPY, authProviderLogMetadata, isAuthProviderRateLimitError, isWeakPasswordError } from "@/lib/auth-provider-errors";
import { previewEmailRecipientFailure } from "@/lib/email-preview-safety";

const AUTH_RESPONSE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const REGISTRATION_RESPONSE_FLOOR_MS = 450;

type RegistrationErrorCode =
  | "REGISTRATION_RATE_LIMITED"
  | "REQUIRED_FIELDS"
  | "FIELD_TOO_LONG"
  | "INVALID_EMAIL"
  | "WHATSAPP_REQUIRED"
  | "INVALID_WHATSAPP"
  | "PHONE_ALREADY_IN_USE"
  | "EMAIL_ALREADY_REGISTERED"
  | "TERMS_REQUIRED"
  | "AGE_CONFIRMATION_REQUIRED"
  | "PASSWORD_TOO_SHORT"
  | "WEAK_PASSWORD"
  | "PASSWORD_MISMATCH"
  | "REGISTRATION_FAILED";

const REGISTRATION_ERROR_COPY: Record<RegistrationErrorCode, { ar: string; en: string }> = {
  REGISTRATION_RATE_LIMITED: {
    ar: "تم تقييد التسجيل مؤقتًا. يُرجى المحاولة مرة أخرى خلال بضع دقائق.",
    en: "Registration is temporarily rate-limited. Please try again in a few minutes.",
  },
  REQUIRED_FIELDS: {
    ar: "الاسم الكامل والبريد الإلكتروني وكلمة المرور مطلوبة.",
    en: "Full name, email, and password are required.",
  },
  WHATSAPP_REQUIRED: {
    ar: "رقم واتساب مطلوب للتواصل بشأن حسابك.",
    en: "A WhatsApp number is required for account contact.",
  },
  INVALID_WHATSAPP: {
    ar: "أدخل رقم واتساب صالحًا مثل 05XXXXXXXX أو رقمًا دوليًا يبدأ بـ + ورمز الدولة.",
    en: "Enter a valid WhatsApp number, such as 05XXXXXXXX or an international number starting with + and country code.",
  },
  PHONE_ALREADY_IN_USE: {
    ar: "هذا الرقم مرتبط بحساب آخر. استخدم رقمًا مختلفًا أو سجّل الدخول إلى حسابك الحالي.",
    en: "This phone number is linked to another account. Use a different number or sign in to your existing account.",
  },
  FIELD_TOO_LONG: {
    ar: "تجاوز حقل واحد أو أكثر الحد المسموح.",
    en: "One or more fields exceed allowed length.",
  },
  INVALID_EMAIL: {
    ar: "صيغة البريد الإلكتروني غير صحيحة.",
    en: "Invalid email format.",
  },
  EMAIL_ALREADY_REGISTERED: {
    ar: "البريد الإلكتروني مسجل بالفعل.",
    en: "Email already registered.",
  },
  TERMS_REQUIRED: {
    ar: "يجب الموافقة على شروط الخدمة.",
    en: "Terms must be accepted.",
  },
  AGE_CONFIRMATION_REQUIRED: {
    ar: "يجب تأكيد أن عمرك 18 عامًا أو أكثر.",
    en: "Confirm that you are 18 or older to create an account.",
  },
  PASSWORD_TOO_SHORT: {
    ar: "يجب أن تتكوّن كلمة المرور من 8 أحرف على الأقل.",
    en: "Password must be at least 8 characters.",
  },
  PASSWORD_MISMATCH: {
    ar: "كلمتا المرور غير متطابقتين.",
    en: "Passwords do not match.",
  },
  WEAK_PASSWORD: AUTH_WEAK_PASSWORD_COPY,
  REGISTRATION_FAILED: {
    ar: "تعذر إنشاء الحساب. يُرجى المحاولة مرة أخرى.",
    en: "Registration failed. Please try again.",
  },
};

function registrationErrorResponse(
  locale: "ar" | "en",
  code: RegistrationErrorCode,
  status: number,
  headers: Record<string, string> = AUTH_RESPONSE_HEADERS,
) {
  return NextResponse.json({ code, error: REGISTRATION_ERROR_COPY[code][locale] }, { status, headers });
}

function isDuplicateRegistrationError(message: string) {
  const normalized = message.toLowerCase();
  return normalized.includes("already registered") || normalized.includes("already exists");
}

function registrationSuccessMessage(locale: "ar" | "en") {
  return locale === "ar"
    ? "إذا كان البريد صالحًا للتسجيل، فستصلك رسالة تأكيد. إذا كان لديك حساب بالفعل، فسجّل الدخول أو أعد تعيين كلمة المرور."
    : "If this email can be registered, you will receive a confirmation message. If you already have an account, sign in or reset your password.";
}

async function registrationAcceptedResponse(locale: "ar" | "en", startedAt: number) {
  const remainingDelay = REGISTRATION_RESPONSE_FLOOR_MS - (Date.now() - startedAt);
  if (remainingDelay > 0) {
    await new Promise((resolve) => setTimeout(resolve, remainingDelay));
  }
  return NextResponse.json({ ok: true, message: registrationSuccessMessage(locale) }, { headers: AUTH_RESPONSE_HEADERS });
}

function logRegistrationRateLimit(reason: string, details: Record<string, unknown>) {
  const retryAfterSeconds = typeof details.retryAfterSeconds === "number"
    ? details.retryAfterSeconds
    : undefined;
  logEvent("warn", {
    event: "auth_registration_rate_limit",
    outcome: "denied",
    reason,
    metadata: { retryAfterSeconds },
  });
}

export async function POST(request: NextRequest) {
  const locale = inferLocaleFromRequest(request);
  const clientIp = resolveClientIp(request.headers);
  const ipRate = await checkSharedRateLimit({
    headers: request.headers,
    key: "auth:register:ip",
    maxRequests: 25,
    windowMs: 10 * 60_000,
  });
  if (!ipRate.allowed) {
    if (ipRate.reason === "limiter_unavailable") return authLimiterUnavailable("register", locale, ipRate.retryAfterSeconds);
    logRegistrationRateLimit("ip_limit_reached", {
      retryAfterSeconds: ipRate.retryAfterSeconds,
    });
    return registrationErrorResponse(locale, "REGISTRATION_RATE_LIMITED", 429, {
      ...AUTH_RESPONSE_HEADERS,
      "Retry-After": String(ipRate.retryAfterSeconds),
    });
  }
  let validRegistrationStartedAt: number | null = null;
  try {
    const body = await request.json();
    const fullName = String(body.fullName ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const confirmPassword = String(body.confirmPassword ?? "");
    const whatsappInput = typeof body.whatsappNumber === "string" ? body.whatsappNumber.trim() : "";
    const agreedToTerms = body.agreedToTerms === true;

    if (!fullName || !email || !password || !confirmPassword) {
      return registrationErrorResponse(locale, "REQUIRED_FIELDS", 400);
    }
    if (fullName.length > 100 || whatsappInput.length > 30 || email.length > 254 || password.length > 256) {
      return registrationErrorResponse(locale, "FIELD_TOO_LONG", 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return registrationErrorResponse(locale, "INVALID_EMAIL", 400);
    }
    if (!whatsappInput) {
      return registrationErrorResponse(locale, "WHATSAPP_REQUIRED", 400);
    }
    const whatsappNumber = normalizeRegistrationWhatsApp(whatsappInput);
    if (!whatsappNumber) {
      return registrationErrorResponse(locale, "INVALID_WHATSAPP", 400);
    }
    assertNoDirectContactContent(fullName);

    if (!agreedToTerms) {
      return registrationErrorResponse(locale, "TERMS_REQUIRED", 400);
    }
    if (body.ageConfirmed !== true) {
      return registrationErrorResponse(locale, "AGE_CONFIRMATION_REQUIRED", 400);
    }
    if (password.length < 8) {
      return registrationErrorResponse(locale, "PASSWORD_TOO_SHORT", 400);
    }
    if (password !== confirmPassword) {
      return registrationErrorResponse(locale, "PASSWORD_MISMATCH", 400);
    }

    const ipEmailRate = await checkSharedRateLimit({
      headers: request.headers,
      key: "auth:register:ip-email",
      identifier: `${clientIp}:${email}`,
      maxRequests: 8,
      windowMs: 10 * 60_000,
    });
    if (!ipEmailRate.allowed) {
      if (ipEmailRate.reason === "limiter_unavailable") return authLimiterUnavailable("register", locale, ipEmailRate.retryAfterSeconds);
      logRegistrationRateLimit("email_limit_reached", {
        ip: clientIp,
        email,
        retryAfterSeconds: ipEmailRate.retryAfterSeconds,
      });
      return registrationErrorResponse(locale, "REGISTRATION_RATE_LIMITED", 429, {
        ...AUTH_RESPONSE_HEADERS,
        "Retry-After": String(ipEmailRate.retryAfterSeconds),
      });
    }

    // Supabase signup may send its own confirmation email before Resend runs.
    if (previewEmailRecipientFailure([email])) {
      return registrationErrorResponse(locale, "REGISTRATION_FAILED", 503);
    }
    validRegistrationStartedAt = Date.now();
    const existingUser = await findUserByEmail(email);
    if (existingUser) {
      logRegistrationRateLimit("duplicate_registration", {
        ip: clientIp,
        email,
        provider: "local-profile",
      });
      return registrationAcceptedResponse(locale, validRegistrationStartedAt);
    }

    await assertRegistrationPhoneAvailable(whatsappNumber);
    const supabase = createSupabaseAuthClient({ requestHeaders: request.headers });
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: learningVerificationRedirect(locale, body.intent, getSupabaseEmailRedirectUrl(locale)),
        data: {
          full_name: fullName,
          preferred_locale: locale,
          whatsapp_number: whatsappNumber,
        },
      },
    });

    if (error) {
      if (isDuplicateRegistrationError(error.message)) {
        logRegistrationRateLimit("duplicate_registration", {
          ip: clientIp,
          email,
          provider: "supabase",
        });
        return registrationAcceptedResponse(locale, validRegistrationStartedAt);
      }
      const weakPassword = isWeakPasswordError(error);
      const rateLimited = isAuthProviderRateLimitError(error);
      logEvent("warn", {
        event: "auth_registration",
        outcome: "failed",
        reason: weakPassword ? "weak_password" : rateLimited ? "provider_rate_limit" : "provider_signup_failed",
        metadata: authProviderLogMetadata(error),
      });
      if (weakPassword) return registrationErrorResponse(locale, "WEAK_PASSWORD", 422);
      if (rateLimited) return registrationErrorResponse(locale, "REGISTRATION_RATE_LIMITED", 429, {
        ...AUTH_RESPONSE_HEADERS,
        "Retry-After": "60",
      });
      return registrationErrorResponse(locale, "REGISTRATION_FAILED", 503);
    }
    if (!data.user) {
      return registrationErrorResponse(locale, "REGISTRATION_FAILED", 503);
    }
    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return registrationAcceptedResponse(locale, validRegistrationStartedAt);
    }

    await upsertUserProfileForAuth({
      fullName,
      email,
      whatsappNumber,
      emailVerified: false,
      ageConfirmed: true,
      preferredLocale: locale,
    });

    return registrationAcceptedResponse(locale, validRegistrationStartedAt);
  } catch (error) {
    if (error instanceof Error && error.message === "This phone number is already linked to another account.") {
      return registrationErrorResponse(locale, "PHONE_ALREADY_IN_USE", 409);
    }
    // Provider, storage, and validation internals must not leak into the UI.
    logEvent("error", {
      event: "auth_registration",
      outcome: "failed",
      reason: "unexpected_error",
      metadata: { errorType: error instanceof Error ? error.name : typeof error },
    });
    return registrationErrorResponse(locale, "REGISTRATION_FAILED", validRegistrationStartedAt !== null ? 503 : 400);
  }
}
