import { MINIMUM_LISTING_USDT, canonicalizeTradeAmount } from "@alpha-traders/contracts";
import { scheduleListingPublicationEmails } from "@/lib/marketplace-email-events";
import { FxReferenceUnavailableError } from "@/lib/fx-reference-policy";
import { NextRequest } from "next/server";
import {
  canPublishListings,
  createMarketplaceListingWithOutcome,
  getMyMarketplaceListings,
  getSellerListingWorkspaceSummary,
} from "@/lib/alpha-exchange-store";
import { needsMarketplaceWhatsAppVerification } from "@/lib/phone-verification";
import { requireMobileApiUser } from "@/lib/mobile-api-auth";
import {
  createMobileRequestId,
  mobileError,
  mobileMarketplaceAccessError,
  mobileJson,
  mobilePaginationResult,
  parseMobileClientMetadata,
  parseMobilePagination,
  readMobileJsonBody,
  resolveMobileLocale,
} from "@/lib/mobile-api";
import {
  getListingBankSelectionLimit,
  parseIsraeliBankSelection,
  serializeIsraeliBankSelection,
} from "@/lib/israeli-banks";
import { fetchUsdIlsMarketRate, getListingPriceValidationError } from "@/lib/listing-price-validation";
import { normalizeListingPrice } from "@/lib/price-offer";
import {
  MAX_LISTING_PAYMENT_METHODS,
  requiresIsraeliBankSelection,
  resolveListingPaymentMethods,
} from "@/lib/marketplace-payment-methods";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { toMobileSellerListing } from "@/lib/mobile-seller-workspace";
import { logEvent } from "@/lib/structured-logging";
import type { SupportedNetwork } from "@/types/alpha-exchange";

const SELLER_LISTING_STATUSES = new Set([
  "all",
  "draft",
  "active",
  "paused",
  "matched",
  "in_trade",
  "expired",
  "completed",
  "cancelled",
  "closed",
]);

function toNumber(value: unknown) {
  const amount = Number(String(value ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(amount) ? amount : 0;
}

function isValidNetwork(value: unknown): value is SupportedNetwork {
  return value === "TRC20" || value === "ERC20" || value === "BEP20" || value === "SOL";
}

export async function GET(request: NextRequest) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);
  const pagination = parseMobilePagination(request, { defaultLimit: 30, maxLimit: 50 });
  if (!pagination) return mobileError("INVALID_REQUEST", requestId, locale, 400);
  const status = request.nextUrl.searchParams.get("status")?.trim() || "all";
  if (!SELLER_LISTING_STATUSES.has(status)) {
    return mobileError("INVALID_REQUEST", requestId, locale, 400);
  }

  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;
    if (!canPublishListings(auth.user)) {
      return mobileError("SELLER_ROLE_REQUIRED", requestId, locale, 403);
    }
    const [rawListings, rawSummary] = await Promise.all([
      getMyMarketplaceListings(auth.user.id, status),
      getSellerListingWorkspaceSummary(auth.user.id),
    ]);
    const ownedListings = rawListings
      .filter((listing) => listing.sellerId === auth.user.id)
      .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime());
    const listings = ownedListings.slice(
      pagination.offset,
      pagination.offset + pagination.limit,
    ).map(toMobileSellerListing);
    return mobileJson({
      listings,
      total: ownedListings.length,
      pagination: mobilePaginationResult(pagination, listings.length, ownedListings.length),
      availabilityStatus: auth.user.availabilityStatus ?? "available",
      summary: {
        activeListingLimit: rawSummary.activeListingLimit,
        openListingCount: rawSummary.openListingCount,
        openTradeCount: rawSummary.openTradeCount,
        pendingCommissionCount: rawSummary.pendingCommissionCount,
        canCreateListing: rawSummary.canCreateListing,
        ...(!rawSummary.canCreateListing && needsMarketplaceWhatsAppVerification(auth.user) ? { requiresWhatsAppVerification: true } : {}),
      },
    }, requestId);
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    logEvent("error", {
      event: "mobile_seller_listings_list",
      outcome: "failed",
      reason: "service_unavailable",
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
  }
}

export async function POST(request: NextRequest) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);

  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;
    if (!canPublishListings(auth.user)) {
      return mobileError("SELLER_ROLE_REQUIRED", requestId, locale, 403);
    }
    const rate = await checkSharedRateLimit({
      headers: request.headers,
      key: "mobile:seller-listing-create",
      identifier: auth.user.id,
      maxRequests: 10,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      return mobileError("RATE_LIMITED", requestId, locale, 429, { retryAfterSeconds: rate.retryAfterSeconds });
    }

    const body = await readMobileJsonBody(request);
    if (body?.bankTransferProvider === "wise" || body?.wiseAccountId) return mobileError("INVALID_REQUEST", requestId, locale, 400);
    if (!body) return mobileError("INVALID_REQUEST", requestId, locale, 400);
    const clientOperationId = body.clientOperationId;
    if (clientOperationId !== undefined && typeof clientOperationId !== "string") return mobileError("INVALID_REQUEST", requestId, locale, 400);
    const availableAmount = canonicalizeTradeAmount(String(body.availableAmount ?? "").trim()) ?? "";
    const price = normalizeListingPrice(String(body.price ?? "").trim()) ?? "";
    const currency = String(body.currency ?? "ILS").trim().slice(0, 10).toUpperCase() || "ILS";
    const network = body.network;
    const resolvedPaymentMethods = resolveListingPaymentMethods(body.paymentMethods);
    const paymentMethods = resolvedPaymentMethods.slice(0, MAX_LISTING_PAYMENT_METHODS);
    const bankAccountId = typeof body.bankAccountId === "string" ? body.bankAccountId.trim() : undefined;
    const banks = parseIsraeliBankSelection(String(body.bankName ?? ""));
    const minimumTrade = canonicalizeTradeAmount(String(body.minimumTrade ?? MINIMUM_LISTING_USDT).trim()) ?? "";
    const maximumTrade = canonicalizeTradeAmount(String(body.maximumTrade ?? availableAmount).trim()) ?? "";
    const sellerDescription = String(body.sellerDescription ?? "").trim().slice(0, 2_000);
    const notes = String(body.notes ?? "").trim().slice(0, 2_000);
    const responseTime = String(body.responseTime ?? "5 min").trim().slice(0, 100) || "5 min";
    const expirationHours = body.expirationHours === undefined ? 24 : Number(body.expirationHours);

    if (
      toNumber(availableAmount) <= 0
      || toNumber(price) <= 0
      || !isValidNetwork(network)
      || !paymentMethods.length
      || resolvedPaymentMethods.length > MAX_LISTING_PAYMENT_METHODS
      || body.acceptedCommissionPolicy !== true
      || toNumber(minimumTrade) < MINIMUM_LISTING_USDT
      || toNumber(maximumTrade) <= 0
      || toNumber(maximumTrade) < toNumber(minimumTrade)
      || toNumber(maximumTrade) > toNumber(availableAmount)
      || !Number.isFinite(expirationHours)
      || expirationHours < 1
      || expirationHours > 168
    ) {
      return mobileError("INVALID_REQUEST", requestId, locale, 400);
    }
    if (requiresIsraeliBankSelection(paymentMethods)) {
      if (!banks.length || banks.length > getListingBankSelectionLimit(paymentMethods)) {
        return mobileError("INVALID_REQUEST", requestId, locale, 400);
      }
    }
    if (clientOperationId === undefined) {
      const marketRate = currency === "ILS" ? await fetchUsdIlsMarketRate() : undefined;
      if (getListingPriceValidationError({ price, currency, marketRate })) return mobileError("INVALID_REQUEST", requestId, locale, 400);
    }

    const { listing, created } = await createMarketplaceListingWithOutcome({
      clientOperationId,
      sellerId: auth.user.id,
      sellerDisplayName: auth.user.fullName,
      availableAmount,
      price,
      currency,
      network,
      paymentMethods,
      bankAccountId,
      bankName: requiresIsraeliBankSelection(paymentMethods) ? serializeIsraeliBankSelection(banks) : undefined,
      minimumTrade,
      maximumTrade,
      expirationHours,
      notes,
      sellerDescription,
      responseTime,
      acceptedCommissionPolicy: true,
      actorUserId: auth.user.id,
    });
    if (created) scheduleListingPublicationEmails(listing);
    return mobileJson({ listing: toMobileSellerListing(listing) }, requestId, { status: created ? 201 : 200 });
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    if (error instanceof Error && error.name === "ListingPublicationConflictError") {
      return mobileError("LISTING_ACTION_NOT_ALLOWED", requestId, locale, 409, {
        message: locale === "ar" ? "سبق نشر إعلان ببيانات مختلفة باستخدام هذا الطلب. تحقق من إعلاناتك." : "This publish request was already used with different details. Check your listings.",
      });
    }
    const access = mobileMarketplaceAccessError(error);
    if (access) return mobileError(access.code, requestId, locale, access.status);
    logEvent("error", {
      event: "mobile_seller_listing_create",
      outcome: "failed",
      reason: "invalid_or_unavailable",
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("INVALID_REQUEST", requestId, locale, 400);
  }
}
