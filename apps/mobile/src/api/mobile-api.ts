import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import type {
  MobileApiErrorCode,
  MobileAdminOverviewResponse,
  MobileAdminReviewRequest,
  MobileAccountProfileResponse,
  MobileAccountProfileUpdateRequest,
  MobileAppConfigResponse,
  MobileAcademyCatalogResponse,
  MobileAcademyLessonResponse,
  MobileAuthTokens,
  MobileCreateTradeRequest,
  MobileLocale,
  MobileLoginResponse,
  MobileMarketplaceFilters,
  MobileMarketplaceListingsResponse,
  MobileMeResponse,
  MobileNotificationResponse,
  MobileNotificationPreferencesResponse,
  MobileNotificationPreferencesUpdateRequest,
  MobileNotificationsResponse,
  MobileNotificationsUpdateResponse,
  MobileOnboardingRequest,
  MobileOnboardingResponse,
  MobileProfilePhotoResponse,
  MobileRefreshResponse,
  MobileSellerProfileResponse,
  MobileSellerAvailabilityResponse,
  MobileSellerAvailabilityStatus,
  MobileSellerApplicationRequest,
  MobileSellerApplicationResponse,
  MobileSellerBankAccountCreateRequest,
  MobileSellerBankAccountsResponse,
  MobileSellerCommissionPaymentRequest,
  MobileSellerCommissionsResponse,
  MobileSellerListingCreateRequest,
  MobileSellerListingDetailResponse,
  MobileSellerListingUpdateRequest,
  MobileSellerListingResponse,
  MobileSellerListingsResponse,
  MobileTradeBankDetailsResponse,
  MobileTradeDetailResponse,
  MobileTradeMessageResponse,
  MobileTradeMutationResponse,
  MobileTradeResponse,
  MobileTradesResponse,
} from "@alpha-traders/contracts";
import { MOBILE_CURRENT_APP_VERSION } from "@alpha-traders/contracts";
import { getOrCreateDeviceId } from "../auth/session-storage";

const DEFAULT_API_ORIGIN = "https://www.alphatraders.co.il";
const REQUEST_TIMEOUT_MS = 12_000;
export const MOBILE_COLLECTION_PAGE_SIZE = 30;

export class MobileApiError extends Error {
  constructor(
    message: string,
    readonly code: MobileApiErrorCode,
    readonly status: number,
    readonly requestId?: string,
    readonly purchaseRequestId?: string,
  ) {
    super(message);
    this.name = "MobileApiError";
  }
}

function apiOrigin() {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim() || DEFAULT_API_ORIGIN;
  const parsed = new URL(configured);
  if (!__DEV__ && parsed.protocol !== "https:") {
    throw new Error("Release builds require an HTTPS API origin.");
  }
  return parsed.origin;
}

function clientPlatform() {
  return Platform.OS === "ios" ? "ios" : "android";
}

function appVersion() {
  return Constants.expoConfig?.version ?? MOBILE_CURRENT_APP_VERSION;
}

type MobileRequestOptions = {
  locale: MobileLocale;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  accessToken?: string;
  body?: Record<string, unknown> | FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
};

async function mobileRequest<T>(path: string, options: MobileRequestOptions): Promise<T> {
  const requestId = Crypto.randomUUID();
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const abortFromCaller = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener("abort", abortFromCaller, { once: true });
  try {
    const deviceId = await getOrCreateDeviceId();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Accept-Language": options.locale,
      "X-Locale": options.locale,
      "X-App-Version": appVersion(),
      "X-Device-Id": deviceId,
      "X-Platform": clientPlatform(),
      "X-Request-Id": requestId,
    };
    const isMultipart = typeof FormData !== "undefined" && options.body instanceof FormData;
    const requestBody = options.body
      ? (isMultipart ? options.body as FormData : JSON.stringify(options.body))
      : undefined;
    if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;
    if (options.body && !isMultipart) headers["Content-Type"] = "application/json";

    const response = await fetch(`${apiOrigin()}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: requestBody,
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const apiError = payload as ({
        error?: string | { code?: MobileApiErrorCode; message?: string; purchaseRequestId?: string };
        code?: string;
        message?: string;
        requestId?: string;
      }) | null;
      const nestedError = apiError?.error && typeof apiError.error === "object"
        ? apiError.error
        : null;
      const message = typeof apiError?.error === "string"
        ? apiError.error
        : (nestedError?.message ?? apiError?.message ?? `Request failed with status ${response.status}.`);
      throw new MobileApiError(
        message,
        nestedError?.code ?? "INVALID_REQUEST",
        response.status,
        apiError?.requestId ?? response.headers.get("x-request-id") ?? requestId,
        nestedError?.purchaseRequestId,
      );
    }
    return payload as T;
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    if (controller.signal.aborted) {
      const message = timedOut
        ? (options.locale === "ar" ? "انتهت مهلة الطلب. حاول مرة أخرى." : "The request timed out. Please try again.")
        : (options.locale === "ar" ? "تم إلغاء الطلب." : "The request was cancelled.");
      throw new MobileApiError(message, "SERVICE_UNAVAILABLE", 0, requestId);
    }
    throw new MobileApiError(
      options.locale === "ar" ? "تعذر الوصول إلى الخدمة." : "The service could not be reached.",
      "SERVICE_UNAVAILABLE",
      0,
      requestId,
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }
}

export function getMobileAppConfig(locale: MobileLocale, signal?: AbortSignal) {
  return mobileRequest<MobileAppConfigResponse>("/api/mobile/v1/app-config", {
    locale,
    signal,
    timeoutMs: 6_000,
  });
}

export function loginMobile(email: string, password: string, locale: MobileLocale) {
  return mobileRequest<MobileLoginResponse>("/api/mobile/v1/auth/login", {
    locale,
    method: "POST",
    body: { email, password },
  });
}

export type MobileRegistrationInput = {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  whatsappNumber: string;
  agreedToTerms: boolean;
  ageConfirmed: boolean;
};

export function registerMobile(input: MobileRegistrationInput, locale: MobileLocale) {
  return mobileRequest<{ ok: true; message?: string }>("/api/auth/register", {
    locale,
    method: "POST",
    body: { ...input },
  });
}

export function requestPasswordResetMobile(email: string, locale: MobileLocale) {
  return mobileRequest<{ ok: true; message?: string }>("/api/auth/reset/request", {
    locale,
    method: "POST",
    body: { email },
  });
}

export function resendVerificationMobile(email: string, locale: MobileLocale) {
  return mobileRequest<{ message?: string }>("/api/auth/verify-email/resend", {
    locale,
    method: "POST",
    body: { email },
  });
}

export type MobileContactInput = {
  name: string;
  email: string;
  subject: string;
  message: string;
};

export type PublicMarketPairKey = "ethUsdt" | "btcUsdt" | "usdtIls";

export type PublicMarketPair = {
  quotedAt?: string;
  validUntil?: string;
  quoteStatus?: "live" | "closed" | "stale" | "unavailable";
  key: PublicMarketPairKey;
  label: string;
  price: number;
  changePercent: number | null;
  source: string;
  reference?: string;
};

export type PublicMarketSnapshot = {
  status: "live" | "degraded";
  updatedAt: string;
  stale: boolean;
  unavailablePairs: PublicMarketPairKey[];
  pairs: Record<PublicMarketPairKey, PublicMarketPair>;
};

export function getPublicMarketSnapshot(locale: MobileLocale, signal?: AbortSignal) {
  return mobileRequest<{ snapshot: PublicMarketSnapshot }>("/api/market/center", {
    locale,
    signal,
    timeoutMs: 8_000,
  });
}

export function submitContactMobile(input: MobileContactInput, locale: MobileLocale) {
  return mobileRequest<{ ok: true }>("/api/contact", {
    locale,
    method: "POST",
    body: {
      ...input,
      locale,
      website: "",
    },
  });
}

export function getMobileAdminOverview(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileAdminOverviewResponse>("/api/mobile/v1/admin/overview", {
    locale,
    accessToken: tokens.accessToken,
    signal,
    timeoutMs: 20_000,
  });
}

export function reviewMobileAdminItem(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileAdminReviewRequest,
) {
  return mobileRequest<MobileAdminOverviewResponse>("/api/mobile/v1/admin/overview", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
    timeoutMs: 30_000,
  });
}

let refreshInFlight: { refreshToken: string; promise: Promise<MobileRefreshResponse> } | null = null;

export function refreshMobile(tokens: MobileAuthTokens, locale: MobileLocale) {
  if (!refreshInFlight || refreshInFlight.refreshToken !== tokens.refreshToken) {
    const promise = mobileRequest<MobileRefreshResponse>("/api/mobile/v1/auth/refresh", {
      locale,
      method: "POST",
      body: { refreshToken: tokens.refreshToken },
    }).finally(() => {
      if (refreshInFlight?.promise === promise) refreshInFlight = null;
    });
    refreshInFlight = { refreshToken: tokens.refreshToken, promise };
  }
  return refreshInFlight.promise;
}

export function getMobileMe(tokens: MobileAuthTokens, locale: MobileLocale) {
  return mobileRequest<MobileMeResponse>("/api/mobile/v1/auth/me", {
    locale,
    accessToken: tokens.accessToken,
  });
}

export function updateMobileOnboarding(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileOnboardingRequest,
) {
  return mobileRequest<MobileOnboardingResponse>("/api/mobile/v1/onboarding", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
  });
}

export function getMobileAccountProfile(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileAccountProfileResponse>("/api/mobile/v1/profile", {
    locale,
    accessToken: tokens.accessToken,
    signal,
  });
}

export function updateMobileAccountProfile(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  update: MobileAccountProfileUpdateRequest,
) {
  return mobileRequest<MobileAccountProfileResponse>("/api/mobile/v1/profile", {
    locale,
    method: "PATCH",
    accessToken: tokens.accessToken,
    body: { ...update },
  });
}

export function uploadMobileProfilePhoto(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: {
    kind: "profile" | "cover";
    mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
    fileUri: string;
  },
) {
  const form = new FormData();
  form.append("kind", input.kind);
  form.append("file", {
    uri: input.fileUri,
    name: `${input.kind}-photo.${input.mimeType === "image/png" ? "png" : input.mimeType === "image/webp" ? "webp" : input.mimeType === "image/gif" ? "gif" : "jpg"}`,
    type: input.mimeType,
  } as unknown as Blob);
  return mobileRequest<MobileProfilePhotoResponse>("/api/mobile/v1/profile/photo", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: form,
    timeoutMs: 45_000,
  });
}

export function removeMobileProfilePhoto(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  kind: "profile" | "cover",
) {
  return mobileRequest<MobileProfilePhotoResponse>("/api/mobile/v1/profile/photo", {
    locale,
    method: "DELETE",
    accessToken: tokens.accessToken,
    body: { kind },
    timeoutMs: 30_000,
  });
}

export function getMobileAcademy(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileAcademyCatalogResponse>("/api/mobile/v1/academy", {
    locale,
    accessToken: tokens.accessToken,
    signal,
  });
}

export function getMobileAcademyLesson(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  slug: string,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileAcademyLessonResponse>(
    `/api/mobile/v1/academy/lessons/${encodeURIComponent(slug)}`,
    {
      locale,
      accessToken: tokens.accessToken,
      signal,
    },
  );
}

export function logoutMobile(tokens: MobileAuthTokens, locale: MobileLocale, scope: "device" | "all" = "device") {
  return mobileRequest<{ revoked: true }>(`/api/mobile/v1/auth/session?scope=${scope}`, {
    locale,
    method: "DELETE",
    accessToken: tokens.accessToken,
  });
}

export function getMobileNotifications(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  offset = 0,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileNotificationsResponse>(
    `/api/mobile/v1/notifications?limit=${MOBILE_COLLECTION_PAGE_SIZE}&offset=${offset}`,
    {
      locale,
      accessToken: tokens.accessToken,
      signal,
    },
  );
}

export function setMobileNotificationRead(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  notificationId: string,
  isRead: boolean,
) {
  return mobileRequest<MobileNotificationResponse>(
    `/api/mobile/v1/notifications/${encodeURIComponent(notificationId)}`,
    {
      locale,
      method: "PATCH",
      accessToken: tokens.accessToken,
      body: { isRead },
    },
  );
}

export function dismissMobileNotification(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  notificationId: string,
) {
  return mobileRequest<MobileNotificationResponse>(
    `/api/mobile/v1/notifications/${encodeURIComponent(notificationId)}`,
    {
      locale,
      method: "PATCH",
      accessToken: tokens.accessToken,
      body: { action: "dismiss" },
    },
  );
}

export function markAllMobileNotificationsRead(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
) {
  return mobileRequest<MobileNotificationsUpdateResponse>("/api/mobile/v1/notifications", {
    locale,
    method: "PATCH",
    accessToken: tokens.accessToken,
    body: { action: "mark_all_read" },
  });
}

export function getMobileNotificationPreferences(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileNotificationPreferencesResponse>("/api/mobile/v1/settings/notifications", {
    locale,
    accessToken: tokens.accessToken,
    signal,
  });
}

export function updateMobileNotificationPreferences(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileNotificationPreferencesUpdateRequest,
) {
  return mobileRequest<MobileNotificationPreferencesResponse>("/api/mobile/v1/settings/notifications", {
    locale,
    method: "PATCH",
    accessToken: tokens.accessToken,
    body: { ...input },
  });
}

export function sendMobilePhoneVerificationCode(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  phone: string,
  channel?: "sms" | "whatsapp",
) {
  return mobileRequest<{
    ok: true;
    channel: "sms" | "whatsapp";
    message: string;
    requestId: string;
  }>("/api/mobile/v1/settings/phone/send-code", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { phone, ...(channel ? { channel } : {}) },
  });
}

export function verifyMobilePhoneVerificationCode(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: { phone: string; code: string },
) {
  return mobileRequest<{
    ok: true;
    phone: { verified: true; masked: string | null };
    user: MobileMeResponse["user"];
    requestId: string;
  }>("/api/mobile/v1/settings/phone/verify-code", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
  });
}

export function getMobileMarketplace(
  locale: MobileLocale,
  offset = 0,
  signal?: AbortSignal,
  filters: MobileMarketplaceFilters = {},
  tokens?: MobileAuthTokens,
) {
  const query = new URLSearchParams({
    limit: String(MOBILE_COLLECTION_PAGE_SIZE),
    offset: String(offset),
    sort: filters.sort ?? "trust-desc",
  });
  if (filters.network) query.set("network", filters.network);
  if (filters.currency) query.set("currency", filters.currency);
  if (filters.paymentMethod) query.set("payment", filters.paymentMethod);
  if (filters.onlineOnly) query.set("online", "1");
  return mobileRequest<MobileMarketplaceListingsResponse>(
    `/api/mobile/v1/marketplace/listings?${query.toString()}`,
    { locale, signal, accessToken: tokens?.accessToken },
  );
}

export function getMobileMarketplaceListing(
  listingId: string,
  locale: MobileLocale,
  signal?: AbortSignal,
  tokens?: MobileAuthTokens,
) {
  return mobileRequest<MobileMarketplaceListingsResponse>(
    `/api/mobile/v1/marketplace/listings?listingId=${encodeURIComponent(listingId)}&limit=1&offset=0`,
    { locale, signal, accessToken: tokens?.accessToken },
  );
}

export function getMobileSellerProfile(
  listingId: string,
  locale: MobileLocale,
  signal?: AbortSignal,
  tokens?: MobileAuthTokens,
) {
  return mobileRequest<MobileSellerProfileResponse>(
    `/api/mobile/v1/marketplace/listings/${encodeURIComponent(listingId)}/seller`,
    { locale, signal, accessToken: tokens?.accessToken },
  );
}

export function getMobileSellerListings(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  offset = 0,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileSellerListingsResponse>(
    `/api/mobile/v1/seller/listings?limit=${MOBILE_COLLECTION_PAGE_SIZE}&offset=${offset}`,
    {
      locale,
      accessToken: tokens.accessToken,
      signal,
    },
  );
}

export function createMobileSellerListing(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileSellerListingCreateRequest,
) {
  return mobileRequest<MobileSellerListingResponse>("/api/mobile/v1/seller/listings", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
    timeoutMs: 30_000,
  });
}

export function setMobileSellerListingStatus(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  listingId: string,
  action: "pause" | "resume",
) {
  return mobileRequest<MobileSellerListingDetailResponse>(
    `/api/mobile/v1/seller/listings/${encodeURIComponent(listingId)}`,
    {
      locale,
      method: "PATCH",
      accessToken: tokens.accessToken,
      body: { action },
    },
  );
}

export function getMobileSellerListing(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  listingId: string,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileSellerListingDetailResponse>(
    `/api/mobile/v1/seller/listings/${encodeURIComponent(listingId)}`,
    { locale, accessToken: tokens.accessToken, signal },
  );
}

export function updateMobileSellerListing(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  listingId: string,
  input: MobileSellerListingUpdateRequest,
) {
  return mobileRequest<MobileSellerListingResponse>(
    `/api/mobile/v1/seller/listings/${encodeURIComponent(listingId)}`,
    {
      locale,
      method: "PATCH",
      accessToken: tokens.accessToken,
      body: { action: "update", ...input },
      timeoutMs: 30_000,
    },
  );
}

export function deleteMobileSellerListing(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  listingId: string,
  input: Pick<MobileSellerListingUpdateRequest, "changeReason" | "changeExplanation">,
) {
  return mobileRequest<{ deleted: true; requestId: string }>(
    `/api/mobile/v1/seller/listings/${encodeURIComponent(listingId)}`,
    {
      locale,
      method: "DELETE",
      accessToken: tokens.accessToken,
      body: { ...input },
      timeoutMs: 30_000,
    },
  );
}

export function setMobileSellerAvailability(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  availabilityStatus: MobileSellerAvailabilityStatus,
) {
  return mobileRequest<MobileSellerAvailabilityResponse>(
    "/api/mobile/v1/seller/availability",
    {
      locale,
      method: "PATCH",
      accessToken: tokens.accessToken,
      body: { availabilityStatus },
    },
  );
}

export function createMobileSellerApplication(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileSellerApplicationRequest,
) {
  return mobileRequest<MobileSellerApplicationResponse>("/api/mobile/v1/seller/application", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
  });
}

export function getMobileSellerBankAccounts(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileSellerBankAccountsResponse>("/api/mobile/v1/seller/bank-accounts", {
    locale,
    accessToken: tokens.accessToken,
    signal,
  });
}

export function createMobileSellerBankAccount(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileSellerBankAccountCreateRequest,
) {
  return mobileRequest<MobileSellerBankAccountsResponse>("/api/mobile/v1/seller/bank-accounts", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
  });
}

export function deleteMobileSellerBankAccount(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  bankAccountId: string,
) {
  return mobileRequest<MobileSellerBankAccountsResponse>(
    `/api/mobile/v1/seller/bank-accounts?bankAccountId=${encodeURIComponent(bankAccountId)}`,
    {
      locale,
      method: "DELETE",
      accessToken: tokens.accessToken,
    },
  );
}

export function getMobileSellerCommissions(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileSellerCommissionsResponse>("/api/mobile/v1/seller/commissions", {
    locale,
    accessToken: tokens.accessToken,
    signal,
    timeoutMs: 20_000,
  });
}

export function submitMobileSellerCommissionPayment(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: MobileSellerCommissionPaymentRequest,
) {
  return mobileRequest<MobileSellerCommissionsResponse>("/api/mobile/v1/seller/commissions", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: { ...input },
    timeoutMs: 45_000,
  });
}

export function getMobileTrades(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  offset = 0,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileTradesResponse>(
    `/api/mobile/v1/trades?limit=${MOBILE_COLLECTION_PAGE_SIZE}&offset=${offset}`,
    {
      locale,
      accessToken: tokens.accessToken,
      signal,
    },
  );
}

export function createMobileTrade(tokens: MobileAuthTokens, locale: MobileLocale, input: MobileCreateTradeRequest) {
  return mobileRequest<MobileTradeResponse>("/api/mobile/v1/trades", {
    locale,
    method: "POST",
    accessToken: tokens.accessToken,
    body: {
      listingId: input.listingId,
      usdtAmount: input.usdtAmount,
      receivingWalletAddress: input.receivingWalletAddress,
      paymentMethod: input.paymentMethod,
      priceMode: input.priceMode,
      offeredPrice: input.offeredPrice,
      safetyAcknowledged: input.safetyAcknowledged,
    },
  });
}

export function getMobileTrade(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
  signal?: AbortSignal,
) {
  return mobileRequest<MobileTradeDetailResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, {
    locale,
    accessToken: tokens.accessToken,
    signal,
  });
}

export function updateMobileTrade(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
  status: string,
  safetyAcknowledged = false,
) {
  return mobileRequest<MobileTradeMutationResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, {
    locale,
    method: "PATCH",
    accessToken: tokens.accessToken,
    body: { status, safetyAcknowledged },
  });
}

export function updateMobileTradeTerms(tokens: MobileAuthTokens, locale: MobileLocale, requestId: string, body: { action: string; value: string; proposalId?: string; expectedUpdatedAt: string; safetyAcknowledged: boolean; cardlessCashAmount?: string; actualCash?: string }) {
  return mobileRequest<MobileTradeMutationResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, { locale, method: "PATCH", accessToken: tokens.accessToken, body });
}

export function recalculateMobileCardlessAmount(tokens: MobileAuthTokens, locale: MobileLocale, requestId: string) {
  return mobileRequest<MobileTradeMutationResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, { locale, method: "PATCH", accessToken: tokens.accessToken, body: { action: "recalculate_cardless_amount" } });
}

export function completeMobileTrade(tokens: MobileAuthTokens, locale: MobileLocale, requestId: string, actualSoldAmount: string) {
  return mobileRequest<MobileTradeMutationResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, {
    locale, method: "PATCH", accessToken: tokens.accessToken,
    body: { action: "complete_trade", usdtSentConfirmed: true, actualSoldAmount },
  });
}

export function completeMobileCashTrade(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
) {
  return mobileRequest<MobileTradeMutationResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, {
    locale,
    method: "PATCH",
    accessToken: tokens.accessToken,
    body: { action: "complete_cash_trade" },
  });
}

export function submitMobileCardlessCode(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
  details: import("@alpha-traders/contracts").CardlessWithdrawalDetails | { usePreparedDetails: true },
  clientOperationId: string,
) {
  return mobileRequest<MobileTradeMutationResponse>(`/api/mobile/v1/trades/${encodeURIComponent(requestId)}`, {
    locale,
    method: "PATCH",
    accessToken: tokens.accessToken,
    body: { action: "submit_cardless_code", ...details, clientOperationId },
  });
}

export function getMobileTradeBankDetails(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
) {
  return mobileRequest<MobileTradeBankDetailsResponse>(
    `/api/mobile/v1/trades/${encodeURIComponent(requestId)}/bank-details`,
    { locale, method: "POST", accessToken: tokens.accessToken },
  );
}

export function uploadMobileTradeEvidence(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: {
    requestId: string;
    side: "buyer" | "seller";
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    fileUri: string;
  },
) {
  const form = new FormData();
  form.append("side", input.side);
  form.append("evidence", {
    uri: input.fileUri,
    name: input.side === "buyer" ? "payment-evidence.jpg" : "release-evidence.jpg",
    type: input.mimeType,
  } as unknown as Blob);
  return mobileRequest<MobileTradeResponse>(
    `/api/mobile/v1/trades/${encodeURIComponent(input.requestId)}/evidence`,
    {
      locale,
      method: "POST",
      accessToken: tokens.accessToken,
      body: form,
      timeoutMs: 45_000,
    },
  );
}

export function sendMobileTradeMessage(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  input: {
    requestId: string;
    message: string;
    clientMessageId: string;
  },
) {
  return mobileRequest<MobileTradeMessageResponse>(
    `/api/mobile/v1/trades/${encodeURIComponent(input.requestId)}/messages`,
    {
      locale,
      method: "POST",
      accessToken: tokens.accessToken,
      body: {
        message: input.message,
        clientMessageId: input.clientMessageId,
      },
    },
  );
}

export function openMobileTradeDispute(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
  reason: string,
) {
  return mobileRequest<MobileTradeDetailResponse>(
    `/api/mobile/v1/trades/${encodeURIComponent(requestId)}/dispute`,
    {
      locale,
      method: "POST",
      accessToken: tokens.accessToken,
      body: { reason },
    },
  );
}

export function submitMobileBuyerReview(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
  rating: number,
  comment: string,
  mode: "buyer_review" | "seller_buyer_review" = "buyer_review",
) {
  return mobileRequest<MobileTradeDetailResponse>(
    `/api/mobile/v1/trades/${encodeURIComponent(requestId)}/review`,
    {
      locale,
      method: "POST",
      accessToken: tokens.accessToken,
      body: { rating, comment, mode },
    },
  );
}

export function submitMobileSellerReviewResponse(
  tokens: MobileAuthTokens,
  locale: MobileLocale,
  requestId: string,
  message: string,
) {
  return mobileRequest<MobileTradeDetailResponse>(
    `/api/mobile/v1/trades/${encodeURIComponent(requestId)}/review`,
    {
      locale,
      method: "POST",
      accessToken: tokens.accessToken,
      body: { message },
    },
  );
}
