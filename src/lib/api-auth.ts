import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { clearUserSession, getCurrentSessionToken, getCurrentSessionUserForAuthorization } from "@/lib/auth";
import { hasRole } from "@/lib/roles";
import { hasSellerOperationalAccess } from "@/lib/seller-approval-verification";
import { logEvent } from "@/lib/structured-logging";
import { isMarketplacePhoneVerificationOutageActive, needsMarketplacePhoneVerification } from "@/lib/phone-verification";
import { isVerified } from "@/lib/verification-bypass";
import { needsAdultConfirmation } from "@/lib/age-eligibility";

// Authorization failures depend on the current session and can change after
// sign-in, verification or a role change. Never store or share those responses.
const AUTH_FAILURE_HEADERS = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };

export async function requireApiUser() {
  let user: Awaited<ReturnType<typeof getCurrentSessionUserForAuthorization>>;
  try {
    user = await getCurrentSessionUserForAuthorization();
  } catch (error) {
    unstable_rethrow(error);
    logEvent("error", {
      event: "api_session_unavailable",
      outcome: "failed",
      reason: "session_read_failed",
      metadata: { errorName: error instanceof Error ? error.name : typeof error },
    });
    // Refuse the action without revoking a valid cookie during a database or
    // connection failure. Clients can retry the read instead of logging out.
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Account temporarily unavailable. Please try again.", code: "SESSION_TEMPORARILY_UNAVAILABLE" }, {
        status: 503,
        headers: { ...AUTH_FAILURE_HEADERS, "Retry-After": "3" },
      }),
    };
  }
  if (!user || user.disabled === true) {
    const token = await getCurrentSessionToken();
    if (token) {
      await clearUserSession(token);
    }
    const accountDisabled = user?.disabled === true;
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user?.id,
      actorRole: user?.role,
      outcome: "denied",
      reason: accountDisabled ? "Disabled account" : "Unauthenticated request",
      metadata: { sessionCookiePresent: Boolean(token) },
    });
    const unauthorized = NextResponse.json(
      accountDisabled
        ? { error: "This account is disabled.", code: "ACCOUNT_DISABLED" }
        : { error: "Unauthorized" },
      { status: accountDisabled ? 403 : 401, headers: AUTH_FAILURE_HEADERS },
    );
    // A request can outlive the session it carried. Expiring cookies here
    // would also erase a newer login that completed while this denial waited.
    // Revoke only the presented server token; explicit logout clears cookies.
    return {
      user: null,
      unauthorized,
    };
  }
  return { user, unauthorized: null };
}

export function hasPhoneVerification(user: { id?: string; disabled?: boolean; email?: string; verifiedPhone?: string; phoneVerifiedAt?: string }) {
  return isVerified(user);
}

/**
 * Email verification remains independently required for marketplace actions.
 * The separate phone gate below follows the fail-closed server-side outage
 * policy in phone-verification.ts and never fabricates phone ownership.
 */
export function requireEmailVerificationForTrading(user: { id: string; role: string; emailVerified?: boolean }) {
  if (user.emailVerified === true) return null;
  logEvent("warn", {
    event: "permission_denied",
    actorUserId: user.id,
    actorRole: user.role,
    outcome: "denied",
    reason: "Email verification required for marketplace action",
  });
  return NextResponse.json(
    {
      error: "Email verification is required before marketplace actions.",
      code: "EMAIL_VERIFICATION_REQUIRED",
    },
    { status: 403, headers: AUTH_FAILURE_HEADERS },
  );
}

/**
 * Adult confirmation always remains required. Phone OTP is required in
 * production unless the owner explicitly enables the documented provider-
 * outage mode on the server; local fixture switches cannot alter that policy.
 * During that outage, this direct gate also requires a confirmed email.
 */
export function requirePhoneVerificationForTrading(user: { id: string; role: string; roles?: string[]; email?: string; emailVerified?: boolean; verifiedPhone?: string; phoneVerifiedAt?: string; ageEligibility?: unknown }) {
  if (needsAdultConfirmation(user)) return NextResponse.json({
    code: "AGE_CONFIRMATION_REQUIRED", error: "Confirm that you are 18 or older before using Alpha Exchange.",
  }, { status: 403, headers: AUTH_FAILURE_HEADERS });
  if (isMarketplacePhoneVerificationOutageActive()) {
    const emailVerification = requireEmailVerificationForTrading(user);
    if (emailVerification) return emailVerification;
  }
  if (!needsMarketplacePhoneVerification(user)) return null;
  logEvent("warn", {
    event: "permission_denied",
    actorUserId: user.id,
    actorRole: user.role,
    outcome: "denied",
    reason: "Phone verification required for marketplace action",
  });
  return NextResponse.json(
    {
      error: "Phone verification is required before marketplace actions.",
      code: "PHONE_VERIFICATION_REQUIRED",
    },
    { status: 403, headers: AUTH_FAILURE_HEADERS },
  );
}

export function requireMarketplaceVerificationForTrading(user: {
  id: string; role: string; roles?: string[]; email?: string;
  emailVerified?: boolean; verifiedPhone?: string; phoneVerifiedAt?: string;
  ageEligibility?: unknown;
}) {
  return requireEmailVerificationForTrading(user) ?? requirePhoneVerificationForTrading(user);
}

export async function requireApiAdmin() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) {
    return { user: null, unauthorized };
  }
  if (!hasRole(user, "admin") && !hasRole(user, "owner")) {
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "Admin access required",
    });
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Admin access required." }, { status: 403, headers: AUTH_FAILURE_HEADERS }),
    };
  }
  const phoneVerification = requirePhoneVerificationForTrading(user);
  if (phoneVerification) return { user: null, unauthorized: phoneVerification };
  return { user, unauthorized: null };
}

export async function requireApiOwner() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return { user: null, unauthorized };
  if (!hasRole(user, "owner")) {
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "Owner access required",
    });
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Owner access required." }, { status: 403, headers: AUTH_FAILURE_HEADERS }),
    };
  }
  const phoneVerification = requirePhoneVerificationForTrading(user);
  if (phoneVerification) return { user: null, unauthorized: phoneVerification };
  return { user, unauthorized: null };
}

export async function requireApiBuyer() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return { user: null, unauthorized };
  if (!hasRole(user, "buyer")) {
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "Buyer access required",
    });
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Buyer verification required." }, { status: 403, headers: AUTH_FAILURE_HEADERS }),
    };
  }
  const verification = requirePhoneVerificationForTrading(user);
  if (verification) return { user: null, unauthorized: verification };
  return { user, unauthorized: null };
}

export async function requireApiStudent() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return { user: null, unauthorized };
  if (!hasRole(user, "student")) {
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "Student access required",
    });
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Student access required." }, { status: 403, headers: AUTH_FAILURE_HEADERS }),
    };
  }
  return { user, unauthorized: null };
}

export async function requireApiSeller() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return { user: null, unauthorized };
  if (!hasSellerOperationalAccess(user)) {
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "Approved seller access required",
    });
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Approved seller access required." }, { status: 403, headers: AUTH_FAILURE_HEADERS }),
    };
  }
  const verification = requirePhoneVerificationForTrading(user);
  if (verification) return { user: null, unauthorized: verification };
  return { user, unauthorized: null };
}

export async function requireApiSellerWorkspaceActor() {
  const result = await requireApiUser();
  if (!result.user) return result;
  const user = result.user;
  const emailVerificationRequired = requireMarketplaceVerificationForTrading(user);
  if (emailVerificationRequired) {
    return { user: null, unauthorized: emailVerificationRequired };
  }
  const isSellerWorkspaceUser =
    user.sellerStatus === "approved_seller" ||
    hasRole(user, "pending_seller_approval") ||
    user.sellerStatus === "suspended";

  if (!isSellerWorkspaceUser) {
    logEvent("warn", {
      event: "permission_denied",
      actorUserId: user.id,
      actorRole: user.role,
      outcome: "denied",
      reason: "Seller workspace access required",
    });
    return {
      user: null,
      unauthorized: NextResponse.json({ error: "Seller account required." }, { status: 403, headers: AUTH_FAILURE_HEADERS }),
    };
  }

  return result;
}
