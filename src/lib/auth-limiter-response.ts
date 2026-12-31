import { NextResponse } from "next/server";
import type { SupportedRequestLocale } from "@/lib/request-locale";
import { logEvent } from "@/lib/structured-logging";

// Still deny the operation, but don't tell a customer they exhausted a quota
// when the limiter could not check it.
export function authLimiterUnavailable(
  operation: "login" | "register" | "verify_email" | "resend_verification" | "reset_request" | "reset_confirm",
  locale: SupportedRequestLocale,
  retryAfterSeconds: number,
) {
  logEvent("error", { event: "auth_limiter_unavailable", outcome: "failed", reason: operation });
  const error = locale === "ar"
    ? "خدمة الحسابات غير متاحة مؤقتًا. يُرجى المحاولة لاحقًا."
    : "Account services are temporarily unavailable. Please try again later.";
  return NextResponse.json({ error, ...(operation === "register" ? { code: "REGISTRATION_FAILED" } : {}) }, {
    status: 503,
    headers: { "Cache-Control": "private, no-store, max-age=0", "Retry-After": String(retryAfterSeconds) },
  });
}
