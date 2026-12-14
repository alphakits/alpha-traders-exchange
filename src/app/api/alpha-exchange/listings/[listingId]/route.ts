import { MINIMUM_LISTING_USDT } from "@alpha-traders/contracts";
import { FxReferenceUnavailableError } from "@/lib/fx-reference-policy";
import { NextRequest, NextResponse } from "next/server";
import { canPublishListings, deleteMarketplaceListingForSeller, getMarketplaceListingById, renewMarketplaceListing, updateMarketplaceListingForSeller } from "@/lib/alpha-exchange-store";
import { requireApiUser, requireMarketplaceVerificationForTrading } from "@/lib/api-auth";
import { getListingBankSelectionLimit, parseIsraeliBankSelection, serializeIsraeliBankSelection } from "@/lib/israeli-banks";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { fetchUsdIlsMarketRate, getListingPriceValidationError } from "@/lib/listing-price-validation";
import { MAX_LISTING_PAYMENT_METHODS, requiresIsraeliBankSelection, resolveListingPaymentMethods } from "@/lib/marketplace-payment-methods";
import { listingEditRequiresReason, validateListingChangeReason } from "@/lib/listing-change-reasons";
import type { SupportedNetwork } from "@/types/alpha-exchange";
import { sellerListingWorkspaceDestination } from "@/lib/action-destinations";
import { normalizeListingPrice } from "@/lib/price-offer";
import { canonicalizeNonNegativeTradeAmount, canonicalizeTradeAmount } from "@/lib/trade-amount";
import { listingMaximumAfterAmountEdit, listingMaximumForAvailableAmount } from "@/lib/listing-trade-limits";

function toNumber(value: unknown) {
  return Number(String(value ?? "").replace(/[^\d.]/g, ""));
}

function isValidNetwork(value: unknown): value is SupportedNetwork {
  return value === "TRC20" || value === "ERC20" || value === "BEP20" || value === "SOL";
}

function isValidListingStatus(value: unknown): value is "active" | "paused" {
  return value === "active" || value === "paused";
}

type RouteContext = {
  params: Promise<{ listingId: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext) {
  const routeStartedAt = Date.now();
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const expectedUserId = request.headers.get("x-alpha-expected-user-id");
  if (expectedUserId && expectedUserId !== user.id) {
    return NextResponse.json({ error: "Account changed. Please retry." }, { status: 409, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" } });
  }
  const emailVerificationRequired = requireMarketplaceVerificationForTrading(user);
  if (emailVerificationRequired) return emailVerificationRequired;
  if (!canPublishListings(user)) {
    return NextResponse.json({ error: "You must be approved by Alpha Traders before publishing listings." }, { status: 403 });
  }
  const rate = await checkSharedRateLimit({ headers: request.headers, key: "exchange:update-listing", identifier: user.id, maxRequests: 30, windowMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many update requests. Please try again shortly." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  try {
    const { listingId } = await context.params;
    const validationStartedAt = Date.now();
    const body = await request.json();
    // Hiding a listing must not depend on market quotes or old inventory/bank
    // fields. Ownership, trade locks and seller restrictions stay in the store.
    if (body?.status === "paused" && Object.keys(body).every((key) => key === "status")) {
      const listing = await updateMarketplaceListingForSeller({
        listingId, sellerId: user.id, actorUserId: user.id, status: "paused",
      });
      return NextResponse.json({ listing, destination: sellerListingWorkspaceDestination(listing) });
    }
    const existingListing = await getMarketplaceListingById(listingId);
    const action = body.action !== undefined ? String(body.action).trim() : "";
    if (action === "renew") {
      // Validate the existing listing's price against market rate before renewing.
      // A listing that was valid when created may violate the cap if market rate dropped.
      const marketRateForRenew = (existingListing?.currency ?? "ILS").trim().toUpperCase() === "ILS" ? await fetchUsdIlsMarketRate() : undefined;
      if (existingListing) {
        const renewPriceError = getListingPriceValidationError({
          price: existingListing.price,
          currency: existingListing.currency ?? "ILS",
          marketRate: marketRateForRenew,
        });
        if (renewPriceError) {
          return NextResponse.json(
            { error: `Cannot renew: ${renewPriceError}` },
            { status: 400 },
          );
        }
      }
      const validationMs = Date.now() - validationStartedAt;
      const logicStartedAt = Date.now();
      const listing = await renewMarketplaceListing({
        listingId,
        actorUserId: user.id,
        sellerId: user.id,
        expirationHours: body.expirationHours,
      });
      const logicMs = Date.now() - logicStartedAt;
      const routeMs = Date.now() - routeStartedAt;
      return NextResponse.json({ listing }, {
        headers: {
          "X-Trade-Route-Ms": String(routeMs),
          "X-Trade-Validation-Ms": String(validationMs),
          "X-Trade-Logic-Ms": String(logicMs),
          "Server-Timing": `route;dur=${routeMs}, validate;dur=${validationMs}, logic;dur=${logicMs}`,
        },
      });
    }
    const rawAvailableAmount = body.availableAmount !== undefined ? String(body.availableAmount).trim() : undefined;
    const availableAmount = rawAvailableAmount !== undefined ? (canonicalizeTradeAmount(rawAvailableAmount) ?? "") : undefined;
    const rawPrice = body.price !== undefined ? String(body.price).trim() : undefined;
    const price = rawPrice !== undefined ? (normalizeListingPrice(rawPrice) ?? "") : undefined;
    const responseTime = body.responseTime !== undefined ? String(body.responseTime).trim() : undefined;
    const currency = body.currency !== undefined ? String(body.currency).trim() : undefined;
    const resolvedPaymentMethods = body.paymentMethods !== undefined || body.paymentMethod !== undefined
      ? resolveListingPaymentMethods(body.paymentMethods, body.paymentMethod)
      : undefined;
    const paymentMethods = resolvedPaymentMethods?.slice(0, MAX_LISTING_PAYMENT_METHODS);
    const paymentMethod = paymentMethods?.[0];
    const bankAccountId = body.bankAccountId !== undefined ? String(body.bankAccountId).trim() : undefined;
    const bankTransferProvider = body.bankTransferProvider;
    if (bankTransferProvider !== undefined && bankTransferProvider !== "wise" && bankTransferProvider !== "israeli_bank") throw new Error("Invalid bank transfer provider.");
    const wiseAccountId = body.wiseAccountId !== undefined ? String(body.wiseAccountId).trim() : undefined;
    const effectiveProvider = bankTransferProvider ?? existingListing?.bankTransferProvider;
    const bankSelection = body.bankName !== undefined ? parseIsraeliBankSelection(String(body.bankName ?? "")) : undefined;
    const rawMinimumTrade = body.minimumTrade !== undefined ? String(body.minimumTrade).trim() : undefined;
    const rawMaximumTrade = body.maximumTrade !== undefined ? String(body.maximumTrade).trim() : undefined;
    const minimumTrade = rawMinimumTrade !== undefined ? (canonicalizeNonNegativeTradeAmount(rawMinimumTrade) ?? "") : undefined;
    const maximumTrade = rawMaximumTrade !== undefined ? (canonicalizeTradeAmount(rawMaximumTrade) ?? "") : undefined;
    const expiresAt = body.expiresAt !== undefined ? String(body.expiresAt).trim() : undefined;
    const expirationHours = body.expirationHours !== undefined ? Number(body.expirationHours) : undefined;
    const notes = body.notes !== undefined ? String(body.notes).trim() : undefined;
    const sellerDescription = body.sellerDescription !== undefined ? String(body.sellerDescription).trim() : undefined;
    const photos = Array.isArray(body.photos) ? body.photos.map((photo: unknown) => String(photo).trim()).filter(Boolean).slice(0, 6) : undefined;
    const network = body.network;
    const status = body.status;
    const effectiveAvailableAmount = availableAmount ?? existingListing?.availableAmount;
    const effectiveMinimumTrade = minimumTrade ?? existingListing?.minimumTrade ?? "0";
    const effectiveMaximumTrade = maximumTrade ?? listingMaximumForAvailableAmount({
      availableAmount: effectiveAvailableAmount,
      maximumTrade: listingMaximumAfterAmountEdit({
        ...existingListing, maximumTrade: listingMaximumForAvailableAmount(existingListing ?? {}),
      }, effectiveAvailableAmount ?? ""),
    });

    if (availableAmount !== undefined && !availableAmount) {
      return NextResponse.json({ error: "Available amount must be a valid positive USDT amount with no more than six decimal places." }, { status: 400 });
    }
    if (rawPrice !== undefined && (!rawPrice || !price)) {
      return NextResponse.json({ error: "Price must be greater than zero." }, { status: 400 });
    }
    const effectiveCurrency = (currency ?? existingListing?.currency ?? "ILS").trim().toUpperCase();
    const shouldValidateStoredPrice = status === "active" || currency !== undefined;
    const effectivePrice = price ?? (shouldValidateStoredPrice ? existingListing?.price : undefined) ?? "";
    const marketRate = effectivePrice && effectiveCurrency === "ILS" ? await fetchUsdIlsMarketRate() : undefined;
    const priceValidationError = getListingPriceValidationError({ price: effectivePrice, currency: effectiveCurrency, marketRate });
    if (priceValidationError) {
      return NextResponse.json({ error: priceValidationError }, { status: 400 });
    }
    if (network !== undefined && !isValidNetwork(network)) {
      return NextResponse.json({ error: "Invalid network." }, { status: 400 });
    }
    if (status !== undefined && !isValidListingStatus(status)) {
      return NextResponse.json({ error: "Invalid listing status." }, { status: 400 });
    }
    if (paymentMethods && !paymentMethods.length) {
      return NextResponse.json({ error: "A valid payment method is required (Bank Transfer, Face-to-Face, or Cardless ATM Withdrawal)." }, { status: 400 });
    }
    if (resolvedPaymentMethods && resolvedPaymentMethods.length > MAX_LISTING_PAYMENT_METHODS) {
      return NextResponse.json({ error: `Select no more than ${MAX_LISTING_PAYMENT_METHODS} payment methods per listing.` }, { status: 400 });
    }
    const effectivePaymentMethod = paymentMethod ?? existingListing?.paymentMethod;
    const effectivePaymentMethods = paymentMethods?.length
      ? paymentMethods
      : resolveListingPaymentMethods(existingListing?.paymentMethods, effectivePaymentMethod);
    if (effectiveProvider !== "wise" && requiresIsraeliBankSelection(effectivePaymentMethods, effectivePaymentMethod)) {
      const effectiveBanks = bankSelection ?? parseIsraeliBankSelection(existingListing?.bankName);
      const bankLimit = getListingBankSelectionLimit(effectivePaymentMethods);
      if (!effectiveBanks.length) {
        return NextResponse.json({ error: "Please choose at least one supported bank before saving the listing." }, { status: 400 });
      }
      if (effectiveBanks.length > bankLimit) {
        return NextResponse.json({ error: `Select no more than ${bankLimit} supported banks per listing.` }, { status: 400 });
      }
    }
    if (minimumTrade !== undefined && !minimumTrade) {
      return NextResponse.json({ error: "Minimum trade must be a valid non-negative USDT amount with no more than six decimal places." }, { status: 400 });
    }
    if ((minimumTrade !== undefined && Number(minimumTrade) < MINIMUM_LISTING_USDT)
      || (availableAmount !== undefined && Number(availableAmount) < MINIMUM_LISTING_USDT)
      || (maximumTrade !== undefined && Number(maximumTrade) < MINIMUM_LISTING_USDT)) {
      return NextResponse.json({ error: `Listing amounts and trade limits must be at least ${MINIMUM_LISTING_USDT} USDT.` }, { status: 400 });
    }
    if (maximumTrade !== undefined && !maximumTrade) {
      return NextResponse.json({ error: "Maximum trade must be greater than zero." }, { status: 400 });
    }
    if (effectiveMaximumTrade !== undefined && toNumber(effectiveMaximumTrade) < toNumber(effectiveMinimumTrade)) {
      return NextResponse.json({ error: "Maximum trade must be greater than or equal to minimum trade." }, { status: 400 });
    }
    if (effectiveMaximumTrade !== undefined && effectiveAvailableAmount !== undefined && toNumber(effectiveMaximumTrade) > toNumber(effectiveAvailableAmount)) {
      return NextResponse.json({ error: "Maximum trade must be less than or equal to available amount." }, { status: 400 });
    }
    if (expiresAt !== undefined && expiresAt) {
      const expiresMs = new Date(expiresAt).getTime();
      if (!expiresMs || Number.isNaN(expiresMs)) {
        return NextResponse.json({ error: "Invalid expiry date." }, { status: 400 });
      }
    }

    // Accountable listing changes: any post-creation edit to amount / price /
    // availability requires a structured reason + explanation for the audit log.
    const isStatusOnlyChange = status !== undefined
      && availableAmount === undefined && price === undefined
      && minimumTrade === undefined && maximumTrade === undefined;
    const reasonRequired = !isStatusOnlyChange && existingListing
      ? listingEditRequiresReason({ ...existingListing, maximumTrade: listingMaximumForAvailableAmount(existingListing) }, { availableAmount, price, minimumTrade, maximumTrade })
      : false;
    let changeReason: string | undefined;
    let changeExplanation: string | undefined;
    if (reasonRequired) {
      const reasonResult = validateListingChangeReason({ reason: body.changeReason, explanation: body.changeExplanation });
      if (!reasonResult.ok) {
        return NextResponse.json({ error: reasonResult.error }, { status: 400 });
      }
      changeReason = reasonResult.reason;
      changeExplanation = reasonResult.explanation;
    }
    const validationMs = Date.now() - validationStartedAt;

    const logicStartedAt = Date.now();
    const listing = await updateMarketplaceListingForSeller({
      listingId,
      sellerId: user.id,
      actorUserId: user.id,
      photos,
      availableAmount,
      price,
      currency,
      network,
      paymentMethod,
      paymentMethods,
      bankAccountId,
      bankTransferProvider,
      wiseAccountId,
      bankName: effectiveProvider !== "wise" && requiresIsraeliBankSelection(effectivePaymentMethods, effectivePaymentMethod)
        ? serializeIsraeliBankSelection(bankSelection ?? parseIsraeliBankSelection(existingListing?.bankName)) || undefined
        : undefined,
      minimumTrade,
      maximumTrade,
      expiresAt,
      expirationHours,
      notes,
      sellerDescription,
      responseTime,
      status,
      changeReason,
      changeExplanation,
    });
    const logicMs = Date.now() - logicStartedAt;
    const routeMs = Date.now() - routeStartedAt;
    return NextResponse.json({ listing, destination: sellerListingWorkspaceDestination(listing) }, {
      headers: {
        "X-Trade-Route-Ms": String(routeMs),
        "X-Trade-Validation-Ms": String(validationMs),
        "X-Trade-Logic-Ms": String(logicMs),
        "Server-Timing": `route;dur=${routeMs}, validate;dur=${validationMs}, logic;dur=${logicMs}`,
      },
    });
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return NextResponse.json({ error: error.message, code: "MARKET_REFERENCE_UNAVAILABLE" }, { status: 503, headers: { "Retry-After": "5" } });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to update listing." }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const routeStartedAt = Date.now();
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const expectedUserId = request.headers.get("x-alpha-expected-user-id");
  if (expectedUserId && expectedUserId !== user.id) {
    return NextResponse.json({ error: "Account changed. Please retry." }, { status: 409, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" } });
  }
  const emailVerificationRequired = requireMarketplaceVerificationForTrading(user);
  if (emailVerificationRequired) return emailVerificationRequired;
  if (!canPublishListings(user)) {
    return NextResponse.json({ error: "You must be approved by Alpha Traders before publishing listings." }, { status: 403 });
  }

  try {
    const { listingId } = await context.params;
    let changeReason: string | undefined;
    let changeExplanation: string | undefined;
    try {
      const body = await request.json();
      const reasonResult = validateListingChangeReason({ reason: body?.changeReason, explanation: body?.changeExplanation });
      if (!reasonResult.ok) {
        return NextResponse.json({ error: reasonResult.error }, { status: 400 });
      }
      changeReason = reasonResult.reason;
      changeExplanation = reasonResult.explanation;
    } catch {
      return NextResponse.json({ error: "Please choose a reason for removing this listing." }, { status: 400 });
    }
    const logicStartedAt = Date.now();
    await deleteMarketplaceListingForSeller({
      listingId,
      sellerId: user.id,
      actorUserId: user.id,
      changeReason,
      changeExplanation,
    });
    const logicMs = Date.now() - logicStartedAt;
    const routeMs = Date.now() - routeStartedAt;
    return NextResponse.json({ success: true }, {
      headers: {
        "X-Trade-Route-Ms": String(routeMs),
        "X-Trade-Logic-Ms": String(logicMs),
        "Server-Timing": `route;dur=${routeMs}, logic;dur=${logicMs}`,
      },
    });
  } catch (error) {
    if (error instanceof FxReferenceUnavailableError) return NextResponse.json({ error: error.message, code: "MARKET_REFERENCE_UNAVAILABLE" }, { status: 503, headers: { "Retry-After": "5" } });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to delete listing." }, { status: 400 });
  }
}
