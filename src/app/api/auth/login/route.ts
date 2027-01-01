import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createEmailVerificationTokenForUser, upsertUserProfileForAuth } from "@/lib/alpha-exchange-store";
import { AUTH_COOKIE_NAME, AUTH_PHONE_VERIFIED_COOKIE_NAME, AUTH_VERIFIED_COOKIE_NAME, authenticateLocalUser, createUserSession } from "@/lib/auth";
import { shouldUseSecureAuthCookie } from "@/lib/auth-cookie";
import { checkRateLimit, checkSharedRateLimit, resolveClientIp } from "@/lib/rate-limit";
import { authLimiterUnavailable } from "@/lib/auth-limiter-response";
import { withAuthProviderDeadline } from "@/lib/auth-request-deadline";
import { createSupabaseAuthClient, inferLocaleFromRequest } from "@/lib/supabase-auth-provider";
import { isMarketplacePhoneVerificationDisabled } from "@/lib/phone-verification";
import { isVerified } from "@/lib/verification-bypass";
import { allowsRuntimeDiagnostics } from "@/lib/runtime-safety";
import { logEvent } from "@/lib/structured-logging";
import { getSiteUrl } from "@/lib/site-url";
import { buildAuthEmail, sendAuthEmailViaResend } from "@/lib/auth-email-delivery";
import { authProviderLogMetadata, isAuthProviderRateLimitError, isAuthProviderUnavailableError, isUnconfirmedEmailError } from "@/lib/auth-provider-errors";
import { readLimitedRequestText, RequestBodyTooLargeError } from "@/lib/request-body";

const AUTH_RESPONSE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
type LoginTimelineStep = {
  name: string;
  startTime: number;
  endTime: number;
  durationMs: number;
  meta?: Record<string, string | number | boolean | null>;
};

function loginRateLimitMessage(locale: "ar" | "en") {
  return locale === "ar"
    ? "تم تقييد تسجيل الدخول مؤقتًا. يُرجى المحاولة مرة أخرى بعد قليل."
    : "Too many login attempts. Please try again shortly.";
}

function pushTimelineStep(
  timeline: LoginTimelineStep[],
  name: string,
  startTime: number,
  endTime: number,
  meta?: Record<string, string | number | boolean | null>,
) {
  timeline.push({
    name,
    startTime,
    endTime,
    durationMs: Math.max(0, endTime - startTime),
    meta,
  });
}

function clearAuthCookies(cookieStore: Awaited<ReturnType<typeof cookies>>, secure: boolean) {
  const expires = new Date(0);
  cookieStore.set(AUTH_COOKIE_NAME, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires,
  });
  cookieStore.set(AUTH_VERIFIED_COOKIE_NAME, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires,
  });
  cookieStore.set(AUTH_PHONE_VERIFIED_COOKIE_NAME, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires,
  });
}

function setPhoneVerificationCookie(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
  secure: boolean,
  rememberMe: boolean,
  expiresAt: string,
  isPhoneVerified: boolean,
) {
  if (!isPhoneVerified) {
    cookieStore.set(AUTH_PHONE_VERIFIED_COOKIE_NAME, "", {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
    });
    return;
  }
  cookieStore.set(AUTH_PHONE_VERIFIED_COOKIE_NAME, "1", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires: rememberMe ? new Date(expiresAt) : undefined,
  });
}

export async function POST(request: NextRequest) {
  const routeStartedAt = Date.now();
  const timeline: LoginTimelineStep[] = [];
  const authDebug = allowsRuntimeDiagnostics() && process.env.ALPHA_AUTH_DEBUG === "1";
  const secureCookies = shouldUseSecureAuthCookie(request);
  const cookieStore = await cookies();
  const locale = inferLocaleFromRequest(request);
  const clientIp = resolveClientIp(request.headers);
  const isProduction = process.env.NODE_ENV === "production";
  const ipRateMaxRequests = isProduction ? 120 : 600;
  const ipEmailRateMaxRequests = isProduction ? 24 : 240;
  try {
    let body: Record<string, unknown> = {};
    let rawBody = "";
    try {
      rawBody = await readLimitedRequestText(request, 16 * 1024);
      const contentType = request.headers.get("content-type") ?? "";
      if (authDebug) {
        // Credentials can arrive as spaced/escaped JSON or form data. Never
        // attempt to redact a raw body with a format-specific expression.
        console.error("[auth/login] body received", { length: rawBody.length });
      }
      if (!rawBody.trim()) {
        body = {};
      } else if (contentType.includes("application/x-www-form-urlencoded")) {
        const params = new URLSearchParams(rawBody);
        body = Object.fromEntries(params.entries());
      } else {
        const parsed: unknown = JSON.parse(rawBody);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: AUTH_RESPONSE_HEADERS });
        }
        body = parsed as Record<string, unknown>;
      }
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        return NextResponse.json({ error: "Request body is too large." }, { status: 413, headers: AUTH_RESPONSE_HEADERS });
      }
      if (error instanceof SyntaxError) {
        if (authDebug) {
          // SyntaxError messages may quote the malformed credential body.
          console.error("[auth/login] parse failure", { errorName: error.name, bodyLength: rawBody.length });
        }
        return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: AUTH_RESPONSE_HEADERS });
      }
      throw error;
    }
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const rememberMe = body.rememberMe !== false;

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400, headers: AUTH_RESPONSE_HEADERS });
    }
    if (email.length > 254 || password.length > 256) {
      return NextResponse.json({ error: "Invalid credentials format." }, { status: 400, headers: AUTH_RESPONSE_HEADERS });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Invalid email format." }, { status: 400, headers: AUTH_RESPONSE_HEADERS });
    }

    // Login availability must not depend on a second database write. The
    // shared limiter used to fail closed whenever its table or connection was
    // slow, which locked every customer out even while authentication itself
    // was healthy. Keep both abuse guards on the serving instance so they are
    // immediate and cannot turn a limiter incident into a login outage.
    const ipRate = checkRateLimit({
      headers: request.headers,
      key: "auth:login:availability-v2:ip",
      maxRequests: ipRateMaxRequests,
      windowMs: 10 * 60_000,
    });
    if (!ipRate.allowed) {
      if (ipRate.reason === "limiter_unavailable") return authLimiterUnavailable("login", locale, ipRate.retryAfterSeconds);
      return NextResponse.json(
        { error: loginRateLimitMessage(locale) },
        { status: 429, headers: { ...AUTH_RESPONSE_HEADERS, "Retry-After": String(ipRate.retryAfterSeconds) } },
      );
    }
    const ipEmailRate = checkRateLimit({
      headers: request.headers,
      key: "auth:login:availability-v2:ip-email",
      identifier: `${clientIp}:${email}`,
      maxRequests: ipEmailRateMaxRequests,
      windowMs: 10 * 60_000,
    });
    if (!ipEmailRate.allowed) {
      if (ipEmailRate.reason === "limiter_unavailable") return authLimiterUnavailable("login", locale, ipEmailRate.retryAfterSeconds);
      return NextResponse.json(
        { error: loginRateLimitMessage(locale) },
        { status: 429, headers: { ...AUTH_RESPONSE_HEADERS, "Retry-After": String(ipEmailRate.retryAfterSeconds) } },
      );
    }
    const localAuthStartedAt = Date.now();
    const localUser = await authenticateLocalUser(email, password);
    const localAuthEndedAt = Date.now();
    const localAuthMs = localAuthEndedAt - localAuthStartedAt;
    pushTimelineStep(timeline, "Password hashing / verification", localAuthStartedAt, localAuthEndedAt, { provider: "local" });
    if (localUser) {
      // Local-password records are subject to the same verified-email
      // requirement as Supabase users. Never let a successful password check
      // promote an unverified (or legacy-unmarked) account to verified.
      if (localUser.emailVerified !== true) {
        // Pre-Supabase local accounts still have a legitimate, server-owned
        // recovery path. A successful password check proves the account
        // identity, but never its mailbox ownership: issue a one-time local
        // verification link only when this dedicated limiter allows it.
        const localVerificationRate = await checkSharedRateLimit({
          headers: request.headers,
          key: "auth:login:local-email-verification",
          identifier: `${clientIp}:${localUser.id}`,
          maxRequests: 3,
          windowMs: 60 * 60_000,
        });
        if (localVerificationRate.allowed) {
          try {
            const verification = await createEmailVerificationTokenForUser(localUser.id);
            const verificationUrl = new URL(`${getSiteUrl()}/${locale}/verify-email`);
            verificationUrl.searchParams.set("token", verification.token);
            const mail = buildAuthEmail("verification", locale, verificationUrl.toString());
            const delivery = await sendAuthEmailViaResend({
              to: localUser.email,
              subject: mail.subject,
              html: mail.html,
              text: mail.text,
            });
            logEvent(delivery.ok ? "info" : "warn", {
              event: "auth_local_email_verification_delivery",
              actorUserId: localUser.id,
              outcome: delivery.ok ? "success" : "failed",
              reason: delivery.ok ? "local_verification_link_sent" : delivery.reason,
              metadata: { provider: "resend" },
            });
          } catch {
            logEvent("warn", {
              event: "auth_local_email_verification_delivery",
              actorUserId: localUser.id,
              outcome: "failed",
              reason: "local_verification_link_issue_failed",
              metadata: { provider: "resend" },
            });
          }
        }
        clearAuthCookies(cookieStore, secureCookies);
        return NextResponse.json(
          {
            error: "Please verify your email before signing in. Check your inbox or request a new verification email.",
            requiresEmailVerification: true,
          },
          { status: 403, headers: AUTH_RESPONSE_HEADERS },
        );
      }
      const upsertStartedAt = Date.now();
      const user = await upsertUserProfileForAuth({
        fullName: localUser.fullName,
        email: localUser.email,
        whatsappNumber: localUser.whatsappNumber,
        emailVerified: true,
      });
      const upsertMs = Date.now() - upsertStartedAt;

      const sessionStartedAt = Date.now();
      const { token, expiresAt } = await createUserSession(user.id, rememberMe ? 14 : 1);
      const sessionEndedAt = Date.now();
      const sessionMs = sessionEndedAt - sessionStartedAt;
      pushTimelineStep(timeline, "Database session creation", sessionStartedAt, sessionEndedAt, { provider: "local" });
      const cookieWriteStartedAt = Date.now();
      cookieStore.set(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        secure: secureCookies,
        sameSite: "lax",
        path: "/",
        expires: rememberMe ? new Date(expiresAt) : undefined,
      });
      cookieStore.set(AUTH_VERIFIED_COOKIE_NAME, "1", {
        httpOnly: true,
        secure: secureCookies,
        sameSite: "lax",
        path: "/",
        expires: rememberMe ? new Date(expiresAt) : undefined,
      });
      setPhoneVerificationCookie(
        cookieStore,
        secureCookies,
        rememberMe,
        expiresAt,
        isMarketplacePhoneVerificationDisabled() || isVerified(user),
      );
      const cookieWriteEndedAt = Date.now();
      pushTimelineStep(timeline, "Cookie write", cookieWriteStartedAt, cookieWriteEndedAt, { provider: "local" });
      const routeMs = Date.now() - routeStartedAt;
      const dbMs = localAuthMs + upsertMs + sessionMs;
      return NextResponse.json({
        user: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          role: user.role,
          roles: user.roles ?? [user.role],
          sellerStatus: user.sellerStatus,
          onboardingSelection: user.onboardingSelection,
          onboardingCompletedAt: user.onboardingCompletedAt,
        },
      }, {
        headers: {
          ...AUTH_RESPONSE_HEADERS,
          "X-Auth-Route-Ms": String(routeMs),
          "X-Auth-Db-Ms": String(dbMs),
          "X-Auth-Local-Auth-Ms": String(localAuthMs),
          "X-Auth-Upsert-Ms": String(upsertMs),
          "X-Auth-Session-Ms": String(sessionMs),
          "X-Auth-Login-Timeline": JSON.stringify(timeline),
          "Server-Timing": `route;dur=${routeMs}, db;dur=${dbMs}, localAuth;dur=${localAuthMs}, upsert;dur=${upsertMs}, session;dur=${sessionMs}`,
        },
      });
    }

    const supabaseAuthStartedAt = Date.now();
    const { data, error } = await withAuthProviderDeadline(request.signal, (signal) => {
      const supabase = createSupabaseAuthClient({ requestHeaders: request.headers, signal });
      return supabase.auth.signInWithPassword({ email, password });
    });
    const supabaseAuthEndedAt = Date.now();
    const supabaseAuthMs = supabaseAuthEndedAt - supabaseAuthStartedAt;
    pushTimelineStep(timeline, "Password hashing / verification", supabaseAuthStartedAt, supabaseAuthEndedAt, { provider: "supabase" });
    if (error) {
      if (isAuthProviderRateLimitError(error) || isAuthProviderUnavailableError(error)) {
        const rateLimited = isAuthProviderRateLimitError(error);
        logEvent("warn", {
          event: "auth_login",
          outcome: "failed",
          reason: rateLimited ? "provider_rate_limit" : "provider_unavailable",
          metadata: authProviderLogMetadata(error),
        });
        return NextResponse.json({ error: rateLimited
          ? "Too many login attempts. Please try again shortly."
          : "Unable to sign in. Please try again." }, {
          status: rateLimited ? 429 : 503,
          headers: { ...AUTH_RESPONSE_HEADERS, "Retry-After": rateLimited ? "60" : "10" },
        });
      }
      clearAuthCookies(cookieStore, secureCookies);
      if (isUnconfirmedEmailError(error)) {
        return NextResponse.json(
          {
            error: "Please verify your email before signing in. Check your inbox or request a new verification email.",
            requiresEmailVerification: true,
          },
          { status: 403, headers: AUTH_RESPONSE_HEADERS },
        );
      }
      return NextResponse.json({ error: "Invalid credentials." }, { status: 401, headers: AUTH_RESPONSE_HEADERS });
    }
    const supabaseUser = data.user;
    if (!supabaseUser?.email) {
      clearAuthCookies(cookieStore, secureCookies);
      return NextResponse.json({ error: "Invalid credentials." }, { status: 401, headers: AUTH_RESPONSE_HEADERS });
    }
    if (!supabaseUser.email_confirmed_at) {
      clearAuthCookies(cookieStore, secureCookies);
      return NextResponse.json(
        {
          error: "Please verify your email before signing in. Check your inbox or request a new verification email.",
          requiresEmailVerification: true,
        },
        { status: 403, headers: AUTH_RESPONSE_HEADERS },
      );
    }
    const upsertStartedAt = Date.now();
    const user = await upsertUserProfileForAuth({
      fullName: String(supabaseUser.user_metadata?.full_name ?? supabaseUser.email.split("@")[0]),
      email: supabaseUser.email,
      whatsappNumber: String(supabaseUser.user_metadata?.whatsapp_number ?? ""),
      emailVerified: true,
    });
    const upsertMs = Date.now() - upsertStartedAt;

    const sessionStartedAt = Date.now();
    const { token, expiresAt } = await createUserSession(user.id, rememberMe ? 14 : 1);
    const sessionEndedAt = Date.now();
    const sessionMs = sessionEndedAt - sessionStartedAt;
    pushTimelineStep(timeline, "Database session creation", sessionStartedAt, sessionEndedAt, { provider: "supabase" });
    const cookieWriteStartedAt = Date.now();
    cookieStore.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      secure: secureCookies,
      sameSite: "lax",
      path: "/",
      expires: rememberMe ? new Date(expiresAt) : undefined,
    });
    cookieStore.set(AUTH_VERIFIED_COOKIE_NAME, "1", {
      httpOnly: true,
      secure: secureCookies,
      sameSite: "lax",
      path: "/",
      expires: rememberMe ? new Date(expiresAt) : undefined,
    });
    setPhoneVerificationCookie(
      cookieStore,
      secureCookies,
      rememberMe,
      expiresAt,
      isMarketplacePhoneVerificationDisabled() || isVerified(user),
    );
    const cookieWriteEndedAt = Date.now();
    pushTimelineStep(timeline, "Cookie write", cookieWriteStartedAt, cookieWriteEndedAt, { provider: "supabase" });
    const routeMs = Date.now() - routeStartedAt;
    const dbMs = upsertMs + sessionMs;
    return NextResponse.json({
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        roles: user.roles ?? [user.role],
        sellerStatus: user.sellerStatus,
        onboardingSelection: user.onboardingSelection,
        onboardingCompletedAt: user.onboardingCompletedAt,
      },
    }, {
      headers: {
        ...AUTH_RESPONSE_HEADERS,
        "X-Auth-Route-Ms": String(routeMs),
        "X-Auth-Db-Ms": String(dbMs),
        "X-Auth-Supabase-Ms": String(supabaseAuthMs),
        "X-Auth-Upsert-Ms": String(upsertMs),
        "X-Auth-Session-Ms": String(sessionMs),
        "X-Auth-Login-Timeline": JSON.stringify(timeline),
        "Server-Timing": `route;dur=${routeMs}, db;dur=${dbMs}, supabase;dur=${supabaseAuthMs}, upsert;dur=${upsertMs}, session;dur=${sessionMs}`,
      },
    });
  } catch (error) {
    logEvent("error", {
      event: "auth_login",
      outcome: "failed",
      reason: "unexpected_error",
      metadata: { errorType: error instanceof Error ? error.name : typeof error },
    });
    // Never expose provider configuration, database, or other internal error
    // details through a public authentication response. The structured server
    // log above retains the diagnostic category for operators while callers
    // receive a stable, non-enumerating failure message.
    return NextResponse.json(
      { error: "Unable to sign in. Please try again." },
      { status: 503, headers: { ...AUTH_RESPONSE_HEADERS, "Retry-After": "10" } },
    );
  }
}
