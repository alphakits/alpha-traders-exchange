import { MINIMUM_LISTING_USDT } from "@alpha-traders/contracts";
import { scheduleListingPublicationEmails } from "@/lib/marketplace-email-events";
import { FxReferenceUnavailableError } from "@/lib/fx-reference-policy";
import { NextRequest, NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { logEvent } from "@/lib/structured-logging";
import { canPublishListings, createMarketplaceListingWithOutcome, getMarketplaceListings } from "@/lib/alpha-exchange-store";
import { requireApiUser, requireMarketplaceVerificationForTrading, requirePhoneVerificationForTrading } from "@/lib/api-auth";
import { getListingBankSelectionLimit, parseIsraeliBankSelection, serializeIsraeliBankSelection } from "@/lib/israeli-banks";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { fetchUsdIlsMarketRate, getListingPriceValidationError } from "@/lib/listing-price-validation";
import { MAX_LISTING_PAYMENT_METHODS, requiresIsraeliBankSelection, resolveListingPaymentMethods } from "@/lib/marketplace-payment-methods";
import type { SupportedNetwork } from "@/types/alpha-exchange";
import { sellerListingWorkspaceDestination } from "@/lib/action-destinations";
import { allowsRuntimeDiagnostics } from "@/lib/runtime-safety";
import { getCurrentSessionUser } from "@/lib/auth";
import { normalizeListingPrice } from "@/lib/price-offer";
import { canonicalizeNonNegativeTradeAmount, canonicalizeTradeAmount } from "@/lib/trade-amount";

function toNumber(value: unknown) {
  return Number(String(value ?? "").replace(/[^\d.]/g, ""));
}

function isValidNetwork(value: unknown): value is SupportedNetwork {
  return value === "TRC20" || value === "ERC20" || value === "BEP20" || value === "SOL";
}

export async function GET() {
  const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };
  let stage = "session";
  try {
    const viewer = await getCurrentSessionUser();
    const phoneVerification = viewer && requirePhoneVerificationForTrading(viewer);
    if (phoneVerification) return phoneVerification;
    stage = "listings";
    const listings = await getMarketplaceListings(undefined, undefined, viewer?.id);
    return NextResponse.json({ listings }, { headers });
  } catch (error) {
    unstable_rethrow(error);
    logEvent("error", {
      event: "marketplace_listings_unavailable", outcome: "failed", reason: `${stage}_read_failed`,
      metadata: { errorName: error instanceof Error ? error.name : typeof error },
    });
    return NextResponse.json({ error: "Marketplace temporarily unavailable.", code: "MARKETPLACE_UNAVAILABLE" }, {
      status: 503, headers: { ...headers, "Retry-After": "10" },
    });
  }
}

function isListingCreateProfilingEnabled() {
  return allowsRuntimeDiagnostics() && process.env.ALPHA_EXCHANGE_PROFILE_LISTING_CREATE === "1";
}
function createProfileLogger() {
  const startedAt = Date.now();
  return (stage: string) => {
    if (!isListingCreateProfilingEnabled()) return;
    console.log(`[alpha-exchange-profile] listings.route ${stage} +${Date.now() - startedAt}ms`);
  };
}
export async function POST(request: NextRequest) {
  const routeStartedAt = Date.now();
  const logProfile = createProfileLogger();
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const expectedUserId = request.headers.get("x-alpha-expected-user-id");
  if (expectedUserId && expectedUserId !== user.id) {
    return NextResponse.json({ error: "Account changed. Please retry." }, { status: 409, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" } });
  }
  logProfile("requireApiUser");
  const emailVerificationRequired = requireMarketplaceVerificationForTrading(user);
  if (emailVerificationRequired) return emailVerificationRequired;
  if (!canPublishListings(user)) {
    return NextResponse.json({ error: "You must be approved by Alpha Traders before publishing listings." }, { status: 403 });
  }
  const rate = await checkSharedRateLimit({ headers: request.headers, key: "exchange:create-listing", identifier: user.id, maxRequests: 10, windowMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many listing requests. Please try again shortly." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  try {
    const validationStartedAt = Date.now();
    const body = await request.json();
    logProfile("request.json");
    const clientOperationId = body.clientOperationId;
    if (clientOperationId !== undefined && typeof clientOperationId !== "string") {
      return NextResponse.json({ error: "Invalid publish request ID." }, { status: 400 });
    }
    const rawAvailableAmount = String(body.availableAmount ?? "").trim();
    const availableAmount = canonicalizeTradeAmount(rawAvailableAmount) ?? "";
    const rawPrice = String(body.price ?? "").trim();
    const price = normalizeListingPrice(rawPrice) ?? "";
    const responseTime = String(body.responseTime ?? "").trim().slice(0, 100) || "5 min";
    const currency = String(body.currency ?? "ILS").trim().slice(0, 10) || "ILS";
    const resolvedPaymentMethods = resolveListingPaymentMethods(body.paymentMethods, body.paymentMethod);
    const paymentMethods = resolvedPaymentMethods.slice(0, MAX_LISTING_PAYMENT_METHODS);
    const bankAccountId = typeof body.bankAccountId === "string" ? body.bankAccountId.trim() : undefined;
    const bankTransferProvider = body.bankTransferProvider;
    if (bankTransferProvider !== undefined && bankTransferProvider !== "wise" && bankTransferProvider !== "israeli_bank") throw new Error("Invalid bank transfer provider.");
    const wiseAccountId = typeof body.wiseAccountId === "string" ? body.wiseAccountId.trim() : undefined;
    const bankSelection = parseIsraeliBankSelection(String(body.bankName ?? ""));
    const rawMinimumTrade = String(body.minimumTrade ?? MINIMUM_LISTING_USDT).trim();
    const rawMaximumTrade = String(body.maximumTrade ?? rawAvailableAmount).trim();
    const minimumTrade = canonicalizeNonNegativeTradeAmount(rawMinimumTrade) ?? "";
    const maximumTrade = canonicalizeTradeAmount(rawMaximumTrade) ?? "";
    const expiresAt = String(body.expiresAt ?? "").trim();
    const expirationHours = body.expirationHours !== undefined ? Number(body.expirationHours) : undefined;
    const notes = String(body.notes ?? "").trim().slice(0, 2000);
    const sellerDescription = String(body.sellerDescription ?? "").trim().slice(0, 2000);
    const photos = Array.isArray(body.photos) ? body.photos.map((photo: unknown) => String(photo).trim()).filter(Boolean).slice(0, 6) : [];
    const acceptedCommissionPolicy = body.acceptedCommissionPolicy === true;
    const network = body.network;

    if (!availableAmount) {
      return NextResponse.json({ error: "Available amount must be a valid positive USDT amount with no more than six decimal places." }, { status: 400 });
    }
    if (!rawPrice || !price) {
      return NextResponse.json({ error: "Price must be greater than zero." }, { status: 400 });
    }
    // A replay of a committed publication must not depend on a new FX quote.
    // Keyed requests validate prices inside the store, after checking for a replay.
    if (clientOperationId === undefined) {
      const marketRate = currency.trim().toUpperCase() === "ILS" ? await fetchUsdIlsMarketRate() : undefined;
      const priceValidationError = getListingPriceValidationError({ price, currency, marketRate });
      if (priceValidationError) return NextResponse.json({ error: priceValidationError }, { status: 400 });
    }
    if (!isValidNetwork(network)) {
      return NextResponse.json({ error: "Invalid network." }, { status: 400 });
    }
    if (!paymentMethods.length) {
      return NextResponse.json({ error: "A valid payment method is required (Bank Transfer, Face-to-Face, or Cardless ATM Withdrawal)." }, { status: 400 });
    }
    if (resolvedPaymentMethods.length > MAX_LISTING_PAYMENT_METHODS) {
      return NextResponse.json({ error: `Select no more than ${MAX_LISTING_PAYMENT_METHODS} payment methods per listing.` }, { status: 400 });
    }
    if (bankTransferProvider !== "wise" && requiresIsraeliBankSelection(paymentMethods)) {
      const bankLimit = getListingBankSelectionLimit(paymentMethods);
      if (!bankSelection.length) {
        return NextResponse.json({ error: "Please choose at least one supported bank before publishing the listing." }, { status: 400 });
      }
      if (bankSelection.length > bankLimit) {
        return NextResponse.json({ error: `Select no more than ${bankLimit} supported banks per listing.` }, { status: 400 });
      }
    }
    if (!acceptedCommissionPolicy) {
      return NextResponse.json({ error: "You must confirm Alpha Traders commission policy (1% buyer + 1% seller = 2% total) before publishing this listing." }, { status: 400 });
    }
    if (!minimumTrade) {
      return NextResponse.json({ error: "Minimum trade must be a valid non-negative USDT amount with no more than six decimal places." }, { status: 400 });
    }
    if ((minimumTrade !== undefined && Number(minimumTrade) < MINIMUM_LISTING_USDT)
      || (availableAmount !== undefined && Number(availableAmount) < MINIMUM_LISTING_USDT)
      || (maximumTrade !== undefined && Number(maximumTrade) < MINIMUM_LISTING_USDT)) {
      return NextResponse.json({ error: `Listing amounts and trade limits must be at least ${MINIMUM_LISTING_USDT} USDT.` }, { status: 400 });
    }
    if (!maximumTrade || toNumber(maximumTrade) > toNumber(availableAmount)) {
      return NextResponse.json({ error: "Maximum trade must be greater than zero and less than or equal to available amount." }, { status: 400 });
    }
    if (toNumber(maximumTrade) < toNumber(minimumTrade)) {
      return NextResponse.json({ error: "Maximum trade must be greater than or equal to minimum trade." }, { status: 400 });
    }
    if (expiresAt) {
      const expiresMs = new Date(expiresAt).getTime();
      if (!expiresMs || Number.isNaN(expiresMs)) {
        return NextResponse.json({ error: "Invalid expiry date." }, { status: 400 });
      }
    }
    const validationMs = Date.now() - validationStartedAt;

    const businessStartedAt = Date.now();
    const { listing, created } = await createMarketplaceListingWithOutcome({
      clientOperationId,
      sellerId: user.id,
      sellerDisplayName: user.fullName,
      photos,
      availableAmount,
      price,
      currency,
      network,
      paymentMethods,
      bankAccountId,
      bankTransferProvider,
      wiseAccountId,
      bankName: bankTransferProvider !== "wise" && requiresIsraeliBankSelection(paymentMethods) ? (serializeIsraeliBankSelection(bankSelection) || undefined) : undefined,
      minimumTrade,
      maximumTrade,
      expiresAt: expiresAt || undefined,
      expirationHours,
      notes,
      sellerDescription,
      responseTime,
      acceptedCommissionPolicy,
      actorUserId: user.id,
    });
    if (created) scheduleListingPublicationEmails(listing);
    const businessMs = Date.now() - businessStartedAt;
    logProfile("createMarketplaceListing");
    const routeMs = Date.now() - routeStartedAt;
    return NextResponse.json(
      { listing, clientOperationId, destination: sellerListingWorkspaceDestination(listing) },
      {
        status: created ? 201 : 200,
        headers: {
          "X-Trade-Route-Ms": String(routeMs),
          "X-Trade-Validation-Ms": String(validationMs),
          "X-Trade-Logic-Ms": String(businessMs),
          "Server-Timing": `route;dur=${routeMs}, validate;dur=${validationMs}, logic;dur=${businessMs}`,
        },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === "ListingPublicationConflictError") return NextResponse.json({ error: error.message, code: "IDEMPOTENCY_CONFLICT" }, { status: 409 });
    if (error instanceof FxReferenceUnavailableError) return NextResponse.json({ error: error.message, code: "MARKET_REFERENCE_UNAVAILABLE" }, { status: 503, headers: { "Retry-After": "5" } });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to create listing." }, { status: 400 });
  }
}
