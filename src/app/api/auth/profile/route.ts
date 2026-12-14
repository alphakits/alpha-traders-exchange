import { PrivateContactError } from "@/lib/buyer-contact";
import { ProfileNameCooldownError } from "@/lib/profile-name-policy";
import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { getAccountProfileData, updateAccountProfileData } from "@/lib/alpha-exchange-store";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { resolveSupportedRequestLocale } from "@/lib/request-locale";
import { accountRoleIdentity } from "@/lib/account-role-identity";

const PROFILE_RESPONSE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

type ProfileErrorCode = "PRIVATE_CONTACT_REQUIRED" | "PROFILE_NAME_COOLDOWN" | "PROFILE_RATE_LIMITED" | "FULL_NAME_REQUIRED" | "PROFILE_UPDATE_FAILED" | "PROFILE_ACCOUNT_CHANGED";

const PROFILE_ERROR_COPY: Record<ProfileErrorCode, { ar: string; en: string }> = {
  PROFILE_ACCOUNT_CHANGED: { ar: "تغيّر الحساب. حدّث الصفحة وحاول مجددًا.", en: "Account changed. Refresh the page and try again." },
  PRIVATE_CONTACT_REQUIRED: { ar: "أدخل رقم هاتف أو واتساب صالحًا مع رمز الدولة. الرقم خاص بك وبمالك المنصة فقط.", en: "Enter a valid phone or WhatsApp number with its country code. Only you and the owner can see it." },
  PROFILE_NAME_COOLDOWN: {
    ar: "يمكنك تغيير اسم ملفك الشخصي مرة واحدة كل 7 أيام.",
    en: "You can change your profile name once every 7 days.",
  },
  PROFILE_RATE_LIMITED: {
    ar: "تم إرسال طلبات تحديث كثيرة. انتظر قليلاً ثم حاول مرة أخرى.",
    en: "Too many profile update requests. Please wait and try again.",
  },
  FULL_NAME_REQUIRED: {
    ar: "الاسم الكامل مطلوب.",
    en: "Full name is required.",
  },
  PROFILE_UPDATE_FAILED: {
    ar: "تعذر تحديث الملف الشخصي. يرجى المحاولة مرة أخرى.",
    en: "Failed to update the profile. Please try again.",
  },
};

function profileLocale(request: NextRequest): "ar" | "en" {
  return resolveSupportedRequestLocale(request.headers, "en");
}

function profileError(request: NextRequest, code: ProfileErrorCode, status: number, headers: Record<string, string> = {}) {
  const locale = profileLocale(request);
  return NextResponse.json(
    { code, error: PROFILE_ERROR_COPY[code][locale] },
    { status, headers: { ...PROFILE_RESPONSE_HEADERS, ...headers } },
  );
}

type RoleBadgeVariant = "guest" | "student" | "buyer" | "pending_seller" | "approved_seller" | "administrator" | "owner";

function accountStatuses(user: { sellerStatus: string }) {
  const statuses: string[] = [];
  if (user.sellerStatus === "suspended") {
    statuses.push("Suspended");
    return statuses;
  }
  statuses.push("Active");
  if (user.sellerStatus === "pending_seller_approval") statuses.push("Pending Seller Approval");
  return statuses;
}

function roleLabelFor(variant: RoleBadgeVariant): "Guest" | "Student" | "Buyer" | "Pending Seller" | "Approved Seller" | "Administrator" | "Owner" {
  if (variant === "owner") return "Owner";
  if (variant === "administrator") return "Administrator";
  if (variant === "pending_seller") return "Pending Seller";
  if (variant === "approved_seller") return "Approved Seller";
  if (variant === "student") return "Student";
  if (variant === "guest") return "Guest";
  if (variant === "buyer") return "Buyer";
  return "Guest";
}

export async function GET(request: NextRequest) {
  const routeStartedAt = Date.now();
  const timeline: Array<{ name: string; startTime: number; endTime: number; durationMs: number }> = [];
  const authStartedAt = Date.now();
  const { user, unauthorized } = await requireApiUser();
  const authEndedAt = Date.now();
  timeline.push({
    name: "/api/auth/profile:auth",
    startTime: authStartedAt,
    endTime: authEndedAt,
    durationMs: Math.max(0, authEndedAt - authStartedAt),
  });
  if (!user) return unauthorized;
  const expectedUserId = request?.headers.get("x-alpha-expected-user-id");
  if (request && expectedUserId && expectedUserId !== user.id) return profileError(request, "PROFILE_ACCOUNT_CHANGED", 409);

  const profileLoadStartedAt = Date.now();
  const payload = await getAccountProfileData(user.id);
  const profileLoadEndedAt = Date.now();
  timeline.push({
    name: "/api/auth/profile:data",
    startTime: profileLoadStartedAt,
    endTime: profileLoadEndedAt,
    durationMs: Math.max(0, profileLoadEndedAt - profileLoadStartedAt),
  });
  const roleBadge = accountRoleIdentity(user);
  const routeMs = Date.now() - routeStartedAt;
  return NextResponse.json({
    profile: {
      ...payload.profile,
      roles: user.roles ?? [user.role],
      onboardingSelection: user.onboardingSelection,
      onboardingCompletedAt: user.onboardingCompletedAt,
    },
    stats: payload.stats,
    roleBadge,
    roleLabel: roleLabelFor(roleBadge),
    accountStatuses: accountStatuses(user),
  }, {
    headers: {
      ...PROFILE_RESPONSE_HEADERS,
      "X-Auth-Profile-Route-Ms": String(routeMs),
      "X-Auth-Profile-Timeline": JSON.stringify(timeline),
      "Server-Timing": `route;dur=${routeMs}, auth;dur=${Math.max(0, authEndedAt - authStartedAt)}, profile;dur=${Math.max(0, profileLoadEndedAt - profileLoadStartedAt)}`,
    },
  });
}

export async function PATCH(request: NextRequest) {
  const routeStartedAt = Date.now();
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const expectedUserId = request.headers.get("x-alpha-expected-user-id");
  if (expectedUserId && expectedUserId !== user.id) return profileError(request, "PROFILE_ACCOUNT_CHANGED", 409);
  const rate = await checkSharedRateLimit({ headers: request.headers, key: "auth:profile-update", identifier: user.id, maxRequests: 20, windowMs: 60_000 });
  if (!rate.allowed) {
    return profileError(request, "PROFILE_RATE_LIMITED", 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }

  try {
    const validationStartedAt = Date.now();
    const body = await request.json();
    const fullName = body.fullName !== undefined ? String(body.fullName).trim().slice(0, 100) : undefined;
    const profilePhotoUrl = body.profilePhotoUrl !== undefined ? String(body.profilePhotoUrl).trim().slice(0, 500) : undefined;
    const coverBannerUrl = body.coverBannerUrl !== undefined ? String(body.coverBannerUrl).trim().slice(0, 500) : undefined;
    const bio = body.bio !== undefined ? String(body.bio).slice(0, 2000) : undefined;
    const country = body.country !== undefined ? String(body.country).trim().slice(0, 100) : undefined;
    const language = body.language !== undefined ? String(body.language).trim().slice(0, 20) : undefined;
    const whatsappNumber = body.whatsappNumber !== undefined ? String(body.whatsappNumber).trim().slice(0, 30) : undefined;
    const isProfileHidden = typeof body.isProfileHidden === "boolean" ? body.isProfileHidden : undefined;
    const showTradeStats = typeof body.showTradeStats === "boolean" ? body.showTradeStats : undefined;
    const showLastActive = typeof body.showLastActive === "boolean" ? body.showLastActive : undefined;
    const allowDirectMessages = typeof body.allowDirectMessages === "boolean" ? body.allowDirectMessages : undefined;
    const allowProfileSearch = typeof body.allowProfileSearch === "boolean" ? body.allowProfileSearch : undefined;
    const showPhonePublic = typeof body.showPhonePublic === "boolean" ? body.showPhonePublic : undefined;
    const showEmailPublic = typeof body.showEmailPublic === "boolean" ? body.showEmailPublic : undefined;

    if (fullName !== undefined && !fullName) {
      return profileError(request, "FULL_NAME_REQUIRED", 400);
    }
    const validationMs = Date.now() - validationStartedAt;

    const logicStartedAt = Date.now();
    await updateAccountProfileData({
      userId: user.id,
      profilePhotoUrl,
      coverBannerUrl,
      fullName,
      bio,
      country,
      language,
      whatsappNumber,
      isProfileHidden,
      showTradeStats,
      showLastActive,
      allowDirectMessages,
      allowProfileSearch,
      showPhonePublic,
      showEmailPublic,
    });

    const payload = await getAccountProfileData(user.id);
    const roleBadge = accountRoleIdentity(user);
    const logicMs = Date.now() - logicStartedAt;
    const routeMs = Date.now() - routeStartedAt;
    return NextResponse.json({
      profile: {
        ...payload.profile,
        roles: user.roles ?? [user.role],
        onboardingSelection: user.onboardingSelection,
        onboardingCompletedAt: user.onboardingCompletedAt,
      },
      stats: payload.stats,
      roleBadge,
      roleLabel: roleLabelFor(roleBadge),
      accountStatuses: accountStatuses(user),
    }, {
      headers: {
        ...PROFILE_RESPONSE_HEADERS,
      "X-Trade-Route-Ms": String(routeMs),
        "X-Trade-Validation-Ms": String(validationMs),
        "X-Trade-Logic-Ms": String(logicMs),
        "Server-Timing": `route;dur=${routeMs}, validate;dur=${validationMs}, logic;dur=${logicMs}`,
      },
    });
  } catch (error) {
    if (error instanceof PrivateContactError) return profileError(request, "PRIVATE_CONTACT_REQUIRED", 400);
    if (error instanceof ProfileNameCooldownError) {
      return NextResponse.json({ code: "PROFILE_NAME_COOLDOWN", error: PROFILE_ERROR_COPY.PROFILE_NAME_COOLDOWN[profileLocale(request)], nextNameChangeAt: error.nextAllowedAt }, { status: 409, headers: PROFILE_RESPONSE_HEADERS });
    }
    return profileError(request, "PROFILE_UPDATE_FAILED", 400);
  }
}
