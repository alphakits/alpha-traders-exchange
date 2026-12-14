import { NextRequest, NextResponse } from "next/server";
import { mobileBuyerRequestMessages } from "@alpha-traders/contracts";
import { readLimitedRequestText } from "@/lib/request-body";
import type {
  MobileApiErrorCode,
  MobileApiErrorResponse,
  MobileLocale,
  MobilePlatform,
} from "@alpha-traders/contracts";
import { resolveSupportedRequestLocale } from "@/lib/request-locale";
import { resolveMobileVersionPolicy } from "@/lib/mobile-version-policy";
import { networkAccessMessages } from "@/lib/network-access";

export const MOBILE_RESPONSE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "Content-Type": "application/json; charset=utf-8",
} as const;

export type MobileClientMetadata = {
  deviceId: string;
  appVersion: string;
  platform: MobilePlatform;
  locale: MobileLocale;
};

const DEVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;
const APP_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,49}$/;
const NON_NEGATIVE_INTEGER_PATTERN = /^(?:0|[1-9]\d*)$/;

const errorMessages: Record<MobileApiErrorCode, Record<MobileLocale, string>> = {
  AGE_CONFIRMATION_REQUIRED: {
    en: "Confirm that you are 18 or older at alphatraders.co.il before using Alpha Exchange.",
    ar: "أكد أن عمرك 18 عامًا أو أكثر على alphatraders.co.il قبل استخدام Alpha Exchange.",
  },
  PHONE_VERIFICATION_REQUIRED: {
    en: "Verify your phone in Settings or sign in at https://www.alphatraders.co.il/en/verify-account",
    ar: "أكّد رقم هاتفك من الإعدادات أو سجّل الدخول إلى https://www.alphatraders.co.il/ar/verify-account",
  },
  WHATSAPP_VERIFICATION_REQUIRED: {
    en: "Use the WhatsApp number verified on your account. To verify it, open Settings or sign in at https://www.alphatraders.co.il/en/verify-account",
    ar: "استخدم رقم واتساب الموثّق في حسابك. لتوثيقه، افتح الإعدادات أو سجّل الدخول إلى https://www.alphatraders.co.il/ar/verify-account",
  },
  TRADE_PARTICIPANT_UNAVAILABLE: {
    en: "The other participant is currently unavailable for a new trade.",
    ar: "الطرف الآخر غير متاح حاليًا لبدء صفقة جديدة.",
  },
  ...networkAccessMessages,
  CARDLESS_DETAILS_REQUIRED: {
    ar: "أدخل رمز السحب ورقم الهوية أو تاريخ الميلاد المطلوب من البنك. إذا لم تظهر الخانة الثانية، افتح نفس الصفقة عبر موقع alphatraders.co.il.",
    en: "Enter the withdrawal code and the ID number or date of birth required by the bank. If the second field is missing, open the same trade at alphatraders.co.il.",
  },
  INVALID_REQUEST: {
    ar: "الطلب غير صالح.",
    en: "The request is invalid.",
  },
  DEVICE_HEADERS_REQUIRED: {
    ar: "بيانات الجهاز وإصدار التطبيق مطلوبة.",
    en: "Device and app version headers are required.",
  },
  APP_UPDATE_REQUIRED: {
    ar: "يجب تحديث تطبيق ألفا تريدرز للمتابعة بأمان.",
    en: "Update the Alpha Traders app to continue securely.",
  },
  INVALID_CREDENTIALS: {
    ar: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    en: "The email or password is incorrect.",
  },
  EMAIL_VERIFICATION_REQUIRED: {
    ar: "يرجى تأكيد بريدك الإلكتروني قبل تسجيل الدخول.",
    en: "Please verify your email before signing in.",
  },
  ACCOUNT_DISABLED: {
    ar: "هذا الحساب غير متاح حاليًا.",
    en: "This account is currently unavailable.",
  },
  BUYER_ROLE_REQUIRED: {
    ar: "يلزم حساب مشتري لإجراء صفقة.",
    en: "A buyer account is required to start a trade.",
  },
  SELLER_ROLE_REQUIRED: {
    ar: "يلزم حساب بائع معتمد لإدارة الإعلانات.",
    en: "An approved seller account is required to manage listings.",
  },
  RATE_LIMITED: {
    ar: "محاولات كثيرة جدًا. حاول مرة أخرى بعد قليل.",
    en: "Too many attempts. Please try again shortly.",
  },
  UNAUTHORIZED: {
    ar: "يرجى تسجيل الدخول للمتابعة.",
    en: "Please sign in to continue.",
  },
  SESSION_EXPIRED: {
    ar: "انتهت صلاحية جلسة التطبيق.",
    en: "The app session has expired.",
  },
  SESSION_REVOKED: {
    ar: "تم تسجيل الخروج من هذه الجلسة.",
    en: "This session has been signed out.",
  },
  REFRESH_TOKEN_REUSED: {
    ar: "تم إيقاف الجلسة لحماية حسابك. سجل الدخول مجددًا.",
    en: "The session was stopped to protect your account. Please sign in again.",
  },
  NOT_FOUND: {
    ar: "تعذر العثور على العنصر المطلوب.",
    en: "The requested item could not be found.",
  },
  LISTING_UNAVAILABLE: {
    ar: "هذا الإعلان غير متاح لصفقة جديدة الآن.",
    en: "This listing is not available for a new trade right now.",
  },
  LISTING_ACTION_NOT_ALLOWED: {
    ar: "لا يمكن تغيير حالة هذا الإعلان الآن. حدّث مساحة البائع وتحقق من حالة الإعلان.",
    en: "This listing cannot be changed right now. Refresh the seller workspace and check its status.",
  },
  TRADE_NOT_FOUND: {
    ar: "تعذر العثور على الصفقة.",
    en: "The trade could not be found.",
  },
  TRADE_ACTION_NOT_ALLOWED: {
    ar: "لا يمكن تنفيذ هذا الإجراء في المرحلة الحالية من الصفقة.",
    en: "This action is not allowed at the current trade stage.",
  },
  TRADE_AMOUNT_INVALID: {
    ar: "تحقق من مبلغ USDT وحدود الإعلان.",
    en: "Check the USDT amount and the listing limits.",
  },
  WALLET_ADDRESS_INVALID: {
    ar: "عنوان محفظة الاستلام غير صالح للشبكة المحددة.",
    en: "The receiving wallet address is invalid for the selected network.",
  },
  PAYMENT_METHOD_INVALID: {
    ar: "طريقة الدفع المحددة غير متاحة لهذا الإعلان.",
    en: "The selected payment method is not available for this listing.",
  },
  PRICE_OFFER_INVALID: {
    ar: "تحقق من سعر العرض. يجب أن يكون صالحًا وأقل من سعر البائع ضمن الحد المسموح.",
    en: "Check the offer price. It must be valid, below the seller price, and within the allowed range.",
  },
  SAFETY_ACKNOWLEDGEMENT_REQUIRED: {
    ar: "يجب الموافقة على إرشادات السلامة قبل المتابعة.",
    en: "You must acknowledge the safety guidance before continuing.",
  },
  ACTIVE_TRADE_EXISTS: mobileBuyerRequestMessages.limit,
  PURCHASE_REQUEST_ALREADY_SUBMITTED: mobileBuyerRequestMessages.same_seller,
  PENDING_BUYER_FEEDBACK: {
    ar: "أكمل تقييم صفقتك السابقة قبل بدء صفقة جديدة.",
    en: "Complete feedback for your previous trade before starting a new one.",
  },
  AWAITING_BUYER_CONFIRMATION: {
    ar: "صفقتك السابقة بانتظار إكمال البائع. افتح غرفة الصفقة للتواصل معه قبل بدء صفقة جديدة.",
    en: "Your previous trade is waiting for the seller to complete it. Open the Trade Room to contact the seller before starting a new one.",
  },
  COMMISSION_DUE: {
    ar: "لديك عمولة معلقة. قم بتسويتها قبل قبول صفقة جديدة.",
    en: "You have a pending commission. Settle it before accepting a new trade.",
  },
  TRADE_CHAT_PENDING: {
    en: "Chat opens when the offer is accepted.",
    ar: "بتفتح المحادثة بعد قبول العرض.",
  },
  MESSAGE_INVALID: {
    ar: "أدخل رسالة من 1 إلى 1200 حرف.",
    en: "Enter a message between 1 and 1,200 characters.",
  },
  DIRECT_CONTACT_BLOCKED: {
    ar: "لحماية خصوصيتك، لا يمكن مشاركة معلومات الاتصال المباشر. أبقِ المحادثة داخل غرفة الصفقة.",
    en: "To protect your privacy, direct contact details cannot be shared. Keep the conversation inside the Trade Room.",
  },
  EVIDENCE_INVALID: {
    ar: "تعذر قبول صورة الإثبات. استخدم صورة واضحة ومدعومة ضمن الحجم المسموح.",
    en: "The evidence image could not be accepted. Use a clear supported image within the size limit.",
  },
  DISPUTE_INVALID: {
    ar: "أدخل سببًا واضحًا للنزاع من 1 إلى 500 حرف.",
    en: "Enter a clear dispute reason between 1 and 500 characters.",
  },
  REVIEW_INVALID: {
    ar: "اختر تقييمًا من 1 إلى 5 وأدخل نصًا من 1 إلى 500 حرف.",
    en: "Choose a rating from 1 to 5 and enter text between 1 and 500 characters.",
  },
  PRIVATE_CONTACT_REQUIRED: {
    ar: "أضف رقم هاتف أو واتساب صالحًا في ملفك ليتمكن مالك المنصة من التواصل معك عند الحاجة. الرقم خاص بك وبالمالك فقط.",
    en: "Add a valid private phone or WhatsApp number in your profile so the owner can reach you when needed.",
  },
  PROFILE_INVALID: {
    ar: "تحقق من بيانات الملف الشخصي وإعدادات الخصوصية.",
    en: "Check the profile details and privacy settings.",
  },
  PROFILE_NAME_COOLDOWN: {
    ar: "يمكنك تغيير اسم ملفك الشخصي مرة واحدة كل 7 أيام.",
    en: "You can change your profile name once every 7 days.",
  },
  PROFILE_UPDATE_FAILED: {
    ar: "تعذر تحديث الملف الشخصي الآن. حاول مرة أخرى.",
    en: "The profile could not be updated right now. Please try again.",
  },
  SERVICE_UNAVAILABLE: {
    ar: "الخدمة غير متاحة مؤقتًا. حاول مرة أخرى.",
    en: "The service is temporarily unavailable. Please try again.",
  },
  INTERNAL_ERROR: {
    ar: "حدث خطأ غير متوقع.",
    en: "An unexpected error occurred.",
  },
};

export function createMobileRequestId(request: NextRequest) {
  const supplied = request.headers.get("x-request-id")?.trim() ?? "";
  return /^[A-Za-z0-9._:-]{8,64}$/.test(supplied) ? supplied : crypto.randomUUID();
}

export function resolveMobileLocale(request: NextRequest): MobileLocale {
  return resolveSupportedRequestLocale(request.headers, "en");
}

export function parseMobileClientMetadata(request: NextRequest): MobileClientMetadata | null {
  const deviceId = request.headers.get("x-device-id")?.trim() ?? "";
  const appVersion = request.headers.get("x-app-version")?.trim() ?? "";
  const platform = request.headers.get("x-platform")?.trim().toLowerCase() ?? "";
  if (!DEVICE_ID_PATTERN.test(deviceId) || !APP_VERSION_PATTERN.test(appVersion)) return null;
  if (platform !== "ios" && platform !== "android") return null;
  return {
    deviceId,
    appVersion,
    platform,
    locale: resolveMobileLocale(request),
  };
}

export function mobileClientVersionError(
  metadata: MobileClientMetadata,
  requestId: string,
  locale: MobileLocale,
) {
  const policy = resolveMobileVersionPolicy(metadata.platform, metadata.appVersion);
  return policy.updateRequired
    ? mobileError("APP_UPDATE_REQUIRED", requestId, locale, 426)
    : null;
}

export function parseMobilePagination(
  request: NextRequest,
  options: { defaultLimit: number; maxLimit: number; maxOffset?: number },
) {
  const limitValue = request.nextUrl.searchParams.get("limit");
  const offsetValue = request.nextUrl.searchParams.get("offset");
  if (
    (limitValue !== null && !NON_NEGATIVE_INTEGER_PATTERN.test(limitValue))
    || (offsetValue !== null && !NON_NEGATIVE_INTEGER_PATTERN.test(offsetValue))
  ) {
    return null;
  }

  const limit = limitValue === null ? options.defaultLimit : Number(limitValue);
  const offset = offsetValue === null ? 0 : Number(offsetValue);
  if (
    !Number.isSafeInteger(limit)
    || limit < 1
    || limit > options.maxLimit
    || !Number.isSafeInteger(offset)
    || offset < 0
    || offset > (options.maxOffset ?? 10_000)
  ) {
    return null;
  }
  return { limit, offset };
}

export function mobilePaginationResult(
  pagination: { limit: number; offset: number },
  returnedCount: number,
  total: number,
) {
  const consumed = pagination.offset + returnedCount;
  return {
    ...pagination,
    nextOffset: returnedCount > 0 && consumed < total ? consumed : null,
  };
}

export function readMobileBearerToken(request: NextRequest) {
  const authorization = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);
  return match?.[1] ?? null;
}

export async function readMobileJsonBody(request: NextRequest, maxBytes = 16_384) {
  try {
    const value: unknown = JSON.parse(await readLimitedRequestText(request, maxBytes));
    if (!value || Array.isArray(value) || typeof value !== "object") return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function mobileJson<T extends Record<string, unknown>>(
  payload: T,
  requestId: string,
  options: { status?: number; headers?: Record<string, string> } = {},
) {
  return NextResponse.json(
    { ...payload, requestId },
    {
      status: options.status ?? 200,
      headers: {
        ...MOBILE_RESPONSE_HEADERS,
        "X-Request-Id": requestId,
        Vary: "Accept-Language, X-App-Version, X-Platform",
        ...(options.headers ?? {}),
      },
    },
  );
}

export function mobileMarketplaceAccessError(error: unknown) {
  if (!(error instanceof Error) || error.name !== "TradeBlockedError" || !("code" in error)) return null;
  if (error.code === "WHATSAPP_VERIFICATION_REQUIRED") return { code: error.code, status: 403 } as const;
  if (error.code === "TRADE_PARTICIPANT_UNAVAILABLE") return { code: error.code, status: 409 } as const;
  return null;
}

export function mobileError(
  code: MobileApiErrorCode,
  requestId: string,
  locale: MobileLocale,
  status: number,
  options: { retryAfterSeconds?: number; message?: string; purchaseRequestId?: string } = {},
) {
  const payload: MobileApiErrorResponse = {
    error: {
      code,
      message: options.message ?? errorMessages[code][locale],
      ...(code === "PURCHASE_REQUEST_ALREADY_SUBMITTED" && options.purchaseRequestId
        ? { purchaseRequestId: options.purchaseRequestId } : {}),
    },
    requestId,
  };
  return NextResponse.json(payload, {
    status,
    headers: {
      ...MOBILE_RESPONSE_HEADERS,
      "X-Request-Id": requestId,
      Vary: "Accept-Language, X-App-Version, X-Platform",
      ...(options.retryAfterSeconds
        ? { "Retry-After": String(options.retryAfterSeconds) }
        : {}),
    },
  });
}
