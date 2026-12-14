import { MINIMUM_LISTING_USDT, effectiveListingMinimum } from "@alpha-traders/contracts";
import { FxReferenceUnavailableError } from "@/lib/fx-reference-policy";
import { NextRequest } from "next/server";
import {
  canPublishListings,
  deleteMarketplaceListingForSeller,
  getMarketplaceListingById,
  updateMarketplaceListingForSeller,
} from "@/lib/alpha-exchange-store";
import { requireMobileApiUser } from "@/lib/mobile-api-auth";
import {
  createMobileRequestId,
  mobileError,
  mobileJson,
  parseMobileClientMetadata,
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
import { listingMaximumAfterAmountEdit, listingMaximumForAvailableAmount } from "@/lib/listing-trade-limits";
import { canonicalizeNonNegativeTradeAmount, canonicalizeTradeAmount, isTradeAmountLessThan } from "@/lib/trade-amount";
import { validateListingChangeReason } from "@/lib/listing-change-reasons";
import {
  MAX_LISTING_PAYMENT_METHODS,
  requiresIsraeliBankSelection,
  resolveListingPaymentMethods,
} from "@/lib/marketplace-payment-methods";
import {
  canResumeMobileSellerListing,
  isIdempotentSellerListingStatus,
  sellerListingMutationError,
  toMobileSellerListing,
  toMobileSellerListingDetail,
} from "@/lib/mobile-seller-workspace";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/structured-logging";

const RESOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function isValidNetwork(value: unknown): value is "TRC20" | "ERC20" | "BEP20" | "SOL" {
  return value === "TRC20" || value === "ERC20" || value === "BEP20" || value === "SOL";
}

type RouteContext = {
  params: Promise<{ listingId: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);
  const { listingId } = await context.params;
  if (!RESOURCE_ID_PATTERN.test(listingId)) return mobileError("INVALID_REQUEST", requestId, locale, 400);
  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;
    if (!canPublishListings(auth.user)) return mobileError("SELLER_ROLE_REQUIRED", requestId, locale, 403);
    const listing = await getMarketplaceListingById(listingId);
    if (!listing || listing.sellerId !== auth.user.id) return mobileError("NOT_FOUND", requestId, locale, 404);
    return mobileJson({ listing: toMobileSellerListingDetail(listing) }, requestId);
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    logEvent("error", {
      event: "mobile_seller_listing_detail",
      outcome: "failed",
      reason: "service_unavailable",
      resourceId: listingId,
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);
  const { listingId } = await context.params;
  if (!RESOURCE_ID_PATTERN.test(listingId)) {
    return mobileError("INVALID_REQUEST", requestId, locale, 400);
  }

  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;
    if (!canPublishListings(auth.user)) {
      return mobileError("SELLER_ROLE_REQUIRED", requestId, locale, 403);
    }
    const rate = await checkSharedRateLimit({
      headers: request.headers,
      key: "mobile:seller-listing-status",
      identifier: auth.user.id,
      maxRequests: 20,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      return mobileError("RATE_LIMITED", requestId, locale, 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }
    const body = await readMobileJsonBody(request);
    if (body?.bankTransferProvider === "wise" || body?.wiseAccountId) return mobileError("INVALID_REQUEST", requestId, locale, 400);
    const action = String(body?.action ?? "").trim();
    if (action !== "pause" && action !== "resume" && action !== "update") {
      return mobileError("INVALID_REQUEST", requestId, locale, 400);
    }
    const existing = await getMarketplaceListingById(listingId);
    if (!existing || existing.sellerId !== auth.user.id) {
      return mobileError("NOT_FOUND", requestId, locale, 404);
    }
    if (existing.bankTransferProvider === "wise") return mobileError("INVALID_REQUEST", requestId, locale, 400);
    if (action === "update") {
      const availableAmount = canonicalizeTradeAmount(String(body?.availableAmount ?? ""));
      if (!availableAmount) return mobileError("INVALID_REQUEST", requestId, locale, 400);
      const price = normalizeListingPrice(String(body?.price ?? "").trim()) ?? "";
      const currency = String(body?.currency ?? "ILS").trim().slice(0, 10).toUpperCase() || "ILS";
      const network = body?.network;
      const resolvedPaymentMethods = resolveListingPaymentMethods(body?.paymentMethods);
      const paymentMethods = resolvedPaymentMethods.slice(0, MAX_LISTING_PAYMENT_METHODS);
      const bankAccountId = typeof body?.bankAccountId === "string" ? body.bankAccountId.trim() : undefined;
      const banks = parseIsraeliBankSelection(String(body?.bankName ?? ""));
      // Validate omitted limits against the listing, then leave them unset so the
      // store re-applies the latest terms if another update wins the race.
      const minimumTrade = canonicalizeNonNegativeTradeAmount(
        body?.minimumTrade === undefined ? effectiveListingMinimum(existing.minimumTrade) : String(body.minimumTrade),
      );
      const maximumTrade = body?.maximumTrade === undefined
        ? listingMaximumForAvailableAmount({
            availableAmount,
            maximumTrade: listingMaximumAfterAmountEdit({
              availableAmount: existing.availableAmount, maximumTrade: listingMaximumForAvailableAmount(existing),
            }, availableAmount),
          })
        : canonicalizeTradeAmount(String(body.maximumTrade));
      const sellerDescription = String(body?.sellerDescription ?? "").trim().slice(0, 2_000);
      const notes = String(body?.notes ?? "").trim().slice(0, 2_000);
      const responseTime = String(body?.responseTime ?? "5 min").trim().slice(0, 100) || "5 min";
      const expirationHours = body?.expirationHours === undefined ? undefined : Number(body.expirationHours);
      const reasonResult = validateListingChangeReason({
        reason: body?.changeReason,
        explanation: body?.changeExplanation,
      });
      if (
        !price
        || !isValidNetwork(network)
        || !paymentMethods.length
        || resolvedPaymentMethods.length > MAX_LISTING_PAYMENT_METHODS
        || !minimumTrade || Number(minimumTrade) < MINIMUM_LISTING_USDT || !maximumTrade
        || isTradeAmountLessThan(maximumTrade, minimumTrade) !== false
        || isTradeAmountLessThan(availableAmount, maximumTrade) !== false
        || (expirationHours !== undefined && (!Number.isFinite(expirationHours) || expirationHours < 1 || expirationHours > 168))
        || !reasonResult.ok
      ) {
        return mobileError("INVALID_REQUEST", requestId, locale, 400);
      }
      if (requiresIsraeliBankSelection(paymentMethods) && (!banks.length || banks.length > getListingBankSelectionLimit(paymentMethods))) {
        return mobileError("INVALID_REQUEST", requestId, locale, 400);
      }
      const marketRate = currency === "ILS" ? await fetchUsdIlsMarketRate() : undefined;
      if (getListingPriceValidationError({ price, currency, marketRate })) {
        return mobileError("INVALID_REQUEST", requestId, locale, 400);
      }
      const listing = await updateMarketplaceListingForSeller({
        listingId,
        sellerId: auth.user.id,
        actorUserId: auth.user.id,
        availableAmount,
        price,
        currency,
        network,
        paymentMethods,
        bankAccountId,
        bankName: requiresIsraeliBankSelection(paymentMethods) ? serializeIsraeliBankSelection(banks) : undefined,
        minimumTrade: body?.minimumTrade === undefined ? undefined : minimumTrade,
        maximumTrade: body?.maximumTrade === undefined ? undefined : maximumTrade,
        expirationHours,
        notes,
        sellerDescription,
        responseTime,
        changeReason: reasonResult.reason,
        changeExplanation: reasonResult.explanation,
      });
      return mobileJson({ listing: toMobileSellerListingDetail(listing) }, requestId);
    }
    const nextStatus = action === "pause" ? "paused" : "active";
    if (isIdempotentSellerListingStatus(existing, nextStatus)) {
      return mobileJson({ listing: toMobileSellerListing(existing) }, requestId);
    }
    if (
      (action === "pause" && existing.status !== "active")
      || (action === "resume" && !canResumeMobileSellerListing(existing))
    ) {
      return mobileError("LISTING_ACTION_NOT_ALLOWED", requestId, locale, 409);
    }
    if (action === "resume") {
      const marketRate = (existing.currency ?? "ILS").trim().toUpperCase() === "ILS" ? await fetchUsdIlsMarketRate() : undefined;
      if (getListingPriceValidationError({ price: existing.price, currency: existing.currency, marketRate })) {
        return mobileError("INVALID_REQUEST", requestId, locale, 400);
      }
    }
    const listing = await updateMarketplaceListingForSeller({
      listingId,
      sellerId: auth.user.id,
      actorUserId: auth.user.id,
      status: nextStatus,
    });
    return mobileJson({ listing: toMobileSellerListing(listing) }, requestId);
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    const mapped = sellerListingMutationError(error);
    logEvent("error", {
      event: "mobile_seller_listing_status",
      outcome: "failed",
      reason: mapped.code.toLowerCase(),
      resourceId: listingId,
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError(mapped.code, requestId, locale, mapped.status);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400);
  const { listingId } = await context.params;
  if (!RESOURCE_ID_PATTERN.test(listingId)) return mobileError("INVALID_REQUEST", requestId, locale, 400);
  try {
    const auth = await requireMobileApiUser(request, requestId, metadata);
    if (!auth.user) return auth.unauthorized;
    if (!canPublishListings(auth.user)) return mobileError("SELLER_ROLE_REQUIRED", requestId, locale, 403);
    const rate = await checkSharedRateLimit({
      headers: request.headers,
      key: "mobile:seller-listing-delete",
      identifier: auth.user.id,
      maxRequests: 10,
      windowMs: 60_000,
    });
    if (!rate.allowed) return mobileError("RATE_LIMITED", requestId, locale, 429, { retryAfterSeconds: rate.retryAfterSeconds });
    const existing = await getMarketplaceListingById(listingId);
    if (!existing || existing.sellerId !== auth.user.id) return mobileError("NOT_FOUND", requestId, locale, 404);
    const body = await readMobileJsonBody(request);
    const reasonResult = validateListingChangeReason({ reason: body?.changeReason, explanation: body?.changeExplanation });
    if (!reasonResult.ok) return mobileError("INVALID_REQUEST", requestId, locale, 400);
    await deleteMarketplaceListingForSeller({
      listingId,
      sellerId: auth.user.id,
      actorUserId: auth.user.id,
      changeReason: reasonResult.reason,
      changeExplanation: reasonResult.explanation,
    });
    return mobileJson({ deleted: true as const }, requestId);
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
    const mapped = sellerListingMutationError(error);
    logEvent("error", {
      event: "mobile_seller_listing_delete",
      outcome: "failed",
      reason: mapped.code.toLowerCase(),
      resourceId: listingId,
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError(mapped.code, requestId, locale, mapped.status);
  }
}
